import { EventEmitter } from "node:events";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { z } from "zod";
import type { Env } from "./claude-cli";
import { allowedEvent, CODEX_DISABLED_FEATURES, codexCliArgs, codexCliEnv, codexFailure, createCodexCliLlm, type CodexChild, type SpawnCodex } from "./codex-cli";

const schema = z.object({ answer: z.string(), score: z.number() });
const GOOD = { answer: "yes", score: 3 };
const START = [
  { type: "thread.started", thread_id: "t1" },
  // A start-up warning, before the turn: allowed.
  { type: "item.completed", item: { id: "i0", type: "error", message: "Code Mode is unavailable because code-mode host is disabled" } },
  { type: "turn.started" },
];
const message = (text: string) => ({ type: "item.completed", item: { id: "m", type: "agent_message", text } });
const DONE = { type: "turn.completed", usage: { input_tokens: 10, output_tokens: 5 } };

const workRoot = mkdtempSync(join(tmpdir(), "applicable-codex-test-"));
afterAll(() => rmSync(workRoot, { recursive: true, force: true }));

interface Seen {
  bin: string;
  args: string[];
  cwd: string;
  env: Env;
  stdin: string;
  instructions: string;
  schema: string;
  images: string[];
  killed: boolean;
}

/** A stand-in for Codex: prints the given lines once it has its input, then exits. */
function fakeCodex(lines: unknown[], o: { exit?: number; stderr?: string; hang?: boolean; fail?: NodeJS.ErrnoException; onInput?: () => void } = {}) {
  const seen: Seen = { bin: "", args: [], cwd: "", env: {}, stdin: "", instructions: "", schema: "", images: [], killed: false };
  const spawn: SpawnCodex = (bin, args, options) => {
    Object.assign(seen, { bin, args, cwd: options.cwd, env: options.env });
    const child = new EventEmitter() as EventEmitter & CodexChild;
    const stdout = new EventEmitter();
    const stderr = new EventEmitter();
    child.stdout = stdout as CodexChild["stdout"];
    child.stderr = stderr as CodexChild["stderr"];
    child.kill = () => undefined;
    child.stdin = {
      on: () => undefined,
      end: (data: string) => {
        seen.stdin = data;
        const file = args.find((a) => a.startsWith("model_instructions_file="))!.slice('model_instructions_file="'.length, -1);
        seen.instructions = readFileSync(file, "utf8");
        seen.schema = readFileSync(args[args.indexOf("--output-schema") + 1], "utf8");
        seen.images = args.filter((a) => a.startsWith("--image=")).map((a) => a.slice("--image=".length));
        queueMicrotask(() => {
          if (o.fail) return void child.emit("error", o.fail);
          if (o.stderr) stderr.emit("data", o.stderr);
          // In two pieces, split mid-line, as a pipe may deliver it.
          const text = lines.map((l) => JSON.stringify(l) + "\n").join("");
          stdout.emit("data", Buffer.from(text.slice(0, 25)));
          stdout.emit("data", Buffer.from(text.slice(25)));
          if (!o.hang) child.emit("close", o.exit ?? 0);
          o.onInput?.();
        });
      },
    };
    return child;
  };
  const kill = () => {
    seen.killed = true;
  };
  return { spawn, kill, seen };
}

function llmWith(fake: ReturnType<typeof fakeCodex>, env: Env = {}, model: string | null = null) {
  return createCodexCliLlm({ model, bin: "codex.exe", spawn: fake.spawn, kill: fake.kill, env, workRoot });
}
const ask = (llm: ReturnType<typeof llmWith>, extra: Partial<Parameters<typeof llm.generate>[0]> = {}) =>
  llm.generate({ step: "t", system: "You are careful.", user: [{ type: "text", text: "POSTING TEXT" }], schema, ...extra });

describe("the ChatGPT plan engine", () => {
  it("returns the last answer the model wrote, checked against the schema, and says which engine it is", async () => {
    const fake = fakeCodex([...START, { type: "item.completed", item: { type: "reasoning", text: "…" } }, message("Working on it."), message(JSON.stringify(GOOD)), DONE]);
    const llm = llmWith(fake);
    await expect(ask(llm)).resolves.toEqual(GOOD);
    expect(llm).toMatchObject({ engine: "chatgpt-plan", model: "codex-default", reads: { pdf: false, image: true } });
    // The prompt goes in on standard input; the step's instructions replace Codex's own, after the no-tools rule.
    expect(fake.seen.stdin).toBe("POSTING TEXT");
    expect(fake.seen.instructions).toMatch(/^You have no tools for this task\..*\n\nYou are careful\.$/s);
    expect(JSON.parse(fake.seen.schema)).toMatchObject({ type: "object", required: ["answer", "score"], additionalProperties: false });
    expect(JSON.parse(fake.seen.schema)).not.toHaveProperty("$schema");
    expect(fake.seen.args).not.toContain("POSTING TEXT");
  });

  it("switches off Codex's own settings and every feature that adds a tool, and works in an empty folder", () => {
    const args = codexCliArgs({ model: "gpt-6.2-sol", instructionsFile: "C:\\tmp\\i.txt", schemaFile: "s.json", cwd: "C:\\tmp\\empty", effort: "low" });
    for (const flag of ["--json", "--ephemeral", "--ignore-user-config", "--ignore-rules", "--skip-git-repo-check"]) expect(args).toContain(flag);
    const value = (flag: string) => args[args.indexOf(flag) + 1];
    expect(value("--sandbox")).toBe("read-only");
    expect(value("-C")).toBe("C:\\tmp\\empty");
    expect(value("-m")).toBe("gpt-6.2-sol");
    const config = args.filter((_, i) => args[i - 1] === "-c");
    expect(config).toEqual(['model_instructions_file="C:/tmp/i.txt"', 'web_search="disabled"', "mcp_servers={}", 'approval_policy="never"', 'model_reasoning_effort="low"']);
    const disabled = args.filter((_, i) => args[i - 1] === "--disable");
    expect(disabled).toEqual([...CODEX_DISABLED_FEATURES]);
    for (const feature of ["incremental_tools", "shell_tool", "unified_exec", "code_mode_host", "multi_agent_v2", "apps", "plugins", "memories"]) expect(disabled).toContain(feature);
    // The prompt comes last, on standard input; without a model Codex picks its default.
    expect(args.at(-1)).toBe("-");
    expect(codexCliArgs({ model: null, instructionsFile: "i", schemaFile: "s", cwd: "c", effort: "medium" })).not.toContain("-m");
    expect(args).not.toContain("--dangerously-bypass-approvals-and-sandbox");
  });

  it("never passes on an API key or another address, so the plan is what answers", () => {
    const env = codexCliEnv({ PATH: "/bin", OPENAI_API_KEY: "sk-x", OPENAI_BASE_URL: "http://x", CODEX_API_KEY: "k", AZURE_OPENAI_API_KEY: "a", CODEX_HOME: "/h" });
    expect(env).toEqual({ PATH: "/bin", CODEX_HOME: "/h" });
  });

  it("sends images as files and refuses PDF pages", async () => {
    const fake = fakeCodex([...START, message(JSON.stringify(GOOD)), DONE]);
    const png = Buffer.from("png-bytes").toString("base64");
    await expect(ask(llmWith(fake), { user: [{ type: "image", mediaType: "image/png", base64: png }, { type: "text", text: "Copy this design." }] })).resolves.toEqual(GOOD);
    expect(fake.seen.images).toHaveLength(1);
    expect(fake.seen.images[0]).toMatch(/image-0\.png$/);
    // The images come before the other options, so the list ends there.
    expect(fake.seen.args[1]).toBe(`--image=${fake.seen.images[0]}`);
    // The call's files are removed afterwards.
    expect(existsSync(fake.seen.images[0])).toBe(false);
    await expect(ask(llmWith(fakeCodex([])), { user: [{ type: "pdf", base64: "JVBERi0=" }] })).rejects.toMatchObject({ code: "unsupported_file" });
  });

  it("stops at once and keeps nothing when the model does anything but think and answer", async () => {
    const steps = [
      { type: "item.started", item: { type: "command_execution", command: "dir" } },
      { type: "item.completed", item: { type: "mcp_tool_call" } },
      { type: "item.started", item: { type: "web_search" } },
      { type: "item.started", item: { type: "collab_tool_call" } },
      { type: "item.completed", item: { type: "file_change" } },
      // An error item after the turn has begun is not a start-up warning.
      { type: "item.completed", item: { type: "error", message: "tool failed" } },
      // An event this version does not know.
      { type: "tool.called" },
    ];
    for (const step of steps) {
      const fake = fakeCodex([...START, step, message(JSON.stringify(GOOD)), DONE]);
      await expect(ask(llmWith(fake)), JSON.stringify(step)).rejects.toMatchObject({ code: "engine_unavailable", message: expect.stringContaining("stopped it and kept nothing") });
      expect(fake.seen.killed).toBe(true);
    }
  });

  it("stops when the program logs a tool call the event stream does not show", async () => {
    const fake = fakeCodex([...START, message(JSON.stringify(GOOD)), DONE], {
      stderr: "2026-12-15T14:44:02Z ERROR codex_core::tools::router: error=code-mode host is disabled\n",
    });
    await expect(ask(llmWith(fake))).rejects.toMatchObject({ code: "engine_unavailable" });
    expect(fake.seen.killed).toBe(true);
  });

  it("also notices a tool call whose log line arrives in two pieces", async () => {
    const fake = fakeCodex([...START, message(JSON.stringify(GOOD)), DONE]);
    const spawn: SpawnCodex = (bin, args, options) => {
      const child = fake.spawn(bin, args, options);
      const end = child.stdin.end.bind(child.stdin);
      child.stdin.end = (data: string) => {
        const err = child.stderr as unknown as EventEmitter;
        err.emit("data", "2026-12-15T14:44:02Z ERROR codex_co");
        err.emit("data", "re::tools::router: error=collab spawn failed\n");
        return end(data);
      };
      return child;
    };
    await expect(createCodexCliLlm({ model: null, bin: "codex.exe", spawn, kill: fake.kill, env: {}, workRoot }).generate({ step: "t", system: "s", user: [{ type: "text", text: "x" }], schema })).rejects.toMatchObject({ code: "engine_unavailable" });
    expect(fake.seen.killed).toBe(true);
  });

  it("allows only thinking and the answer, and start-up warnings before the turn", () => {
    expect(allowedEvent({ type: "item.completed", item: { type: "agent_message" } }, true)).toBe(true);
    expect(allowedEvent({ type: "item.updated", item: { type: "reasoning" } }, true)).toBe(true);
    expect(allowedEvent({ type: "item.completed", item: { type: "error" } }, false)).toBe(true);
    expect(allowedEvent({ type: "item.completed", item: { type: "error" } }, true)).toBe(false);
    expect(allowedEvent({ type: "item.started", item: {} }, true)).toBe(false);
    expect(allowedEvent({}, false)).toBe(false);
  });

  it("explains a failed turn in words for the user", async () => {
    const failed = (text: string) => fakeCodex([...START, { type: "turn.failed", error: { message: text } }]);
    await expect(ask(llmWith(failed("You've hit your usage limit. Try again in 2 hours.")))).rejects.toMatchObject({ code: "rate_limited", message: expect.stringContaining("ChatGPT plan’s usage limit") });
    await expect(ask(llmWith(failed("401 Unauthorized: please run codex login")))).rejects.toMatchObject({ code: "engine_unavailable", message: expect.stringContaining("Sign in with ChatGPT") });
    await expect(ask(llmWith(failed("The 'gpt-9' model is not supported when using Codex with a ChatGPT account.")))).rejects.toMatchObject({ code: "bad_request" });
    expect(codexFailure("stream disconnected before completion")).toMatchObject({ code: "overloaded" });
    expect(codexFailure("something odd")).toMatchObject({ code: "internal" });
  });

  it("reports an unreadable answer, a missing program, an early exit and a slow call", async () => {
    await expect(ask(llmWith(fakeCodex([...START, message("Sure! Here you go."), DONE])))).rejects.toMatchObject({ code: "internal" });
    await expect(ask(llmWith(fakeCodex([...START, message('{"answer":"ye'), DONE])))).rejects.toMatchObject({ code: "internal", message: expect.stringContaining("cut off") });
    await expect(ask(llmWith(fakeCodex([...START, DONE])))).rejects.toMatchObject({ code: "internal" });
    const missing = Object.assign(new Error("spawn codex.exe ENOENT"), { code: "ENOENT" });
    await expect(ask(llmWith(fakeCodex([], { fail: missing })))).rejects.toMatchObject({ code: "engine_unavailable", message: expect.stringContaining("not found") });
    await expect(ask(llmWith(fakeCodex([START[0], { type: "error", message: "Not logged in" }], { exit: 1 })))).rejects.toMatchObject({ code: "engine_unavailable" });
    const slow = fakeCodex(START, { hang: true });
    await expect(ask(llmWith(slow), { timeoutMs: 30 })).rejects.toMatchObject({ code: "timeout" });
    expect(slow.seen.killed).toBe(true);
  });

  it("stops the program when the request is cancelled", async () => {
    // Cancelled once the program is running and has its input, however slow the machine is.
    const abort = new AbortController();
    const fake = fakeCodex(START, { hang: true, onInput: () => abort.abort() });
    await expect(ask(llmWith(fake), { signal: abort.signal })).rejects.toMatchObject({ name: "AbortError" });
    expect(fake.seen.killed).toBe(true);
  });

  it("does not start the program for a request that is already cancelled", async () => {
    const abort = new AbortController();
    abort.abort();
    const fake = fakeCodex(START);
    await expect(ask(llmWith(fake), { signal: abort.signal })).rejects.toMatchObject({ name: "AbortError" });
    expect(fake.seen.bin).toBe("");
    expect(fake.seen.killed).toBe(false);
  });
});
