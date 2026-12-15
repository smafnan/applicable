import { EventEmitter } from "node:events";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { claudeCliArgs, claudeCliEnv, cliFailure, createClaudeCliLlm, lastPlanUsage, lockedDown, readPlanUsage, type CliChild, type Env, type SpawnCli } from "./claude-cli";

const schema = z.object({ answer: z.string(), score: z.number() });
const GOOD = { answer: "yes", score: 3 };
const INIT = { type: "system", subtype: "init", tools: ["StructuredOutput"], mcp_servers: [], apiKeySource: "none" };
const RESULT = { type: "result", subtype: "success", is_error: false, result: "", structured_output: GOOD, stop_reason: "tool_use" };

const workRoot = mkdtempSync(join(tmpdir(), "applicable-cli-test-"));
afterAll(() => rmSync(workRoot, { recursive: true, force: true }));

interface Seen {
  bin: string;
  args: string[];
  cwd: string;
  env: Env;
  stdin: string;
  system: string;
  killed: boolean;
}

/** A stand-in for the program: prints the given lines once it has its input, then exits. */
function fakeCli(lines: unknown[], o: { exit?: number; stderr?: string; hang?: boolean; fail?: NodeJS.ErrnoException } = {}) {
  const seen: Seen = { bin: "", args: [], cwd: "", env: {}, stdin: "", system: "", killed: false };
  const spawn: SpawnCli = (bin, args, options) => {
    Object.assign(seen, { bin, args, cwd: options.cwd, env: options.env });
    const child = new EventEmitter() as EventEmitter & CliChild;
    const stdout = new EventEmitter();
    const stderr = new EventEmitter();
    child.stdout = stdout as CliChild["stdout"];
    child.stderr = stderr as CliChild["stderr"];
    child.kill = () => {
      seen.killed = true;
      queueMicrotask(() => child.emit("close", null));
    };
    child.stdin = {
      on: () => undefined,
      end: (data: string) => {
        seen.stdin = data;
        seen.system = readFileSync(args[args.indexOf("--system-prompt-file") + 1], "utf8");
        queueMicrotask(() => {
          if (o.fail) return void child.emit("error", o.fail);
          if (o.stderr) stderr.emit("data", o.stderr);
          // In two pieces, split mid-line, as a pipe may deliver it.
          const text = lines.map((l) => JSON.stringify(l) + "\n").join("");
          stdout.emit("data", Buffer.from(text.slice(0, 25)));
          stdout.emit("data", Buffer.from(text.slice(25)));
          if (!o.hang) child.emit("close", o.exit ?? 0);
        });
      },
    };
    return child;
  };
  return { spawn, seen };
}

function llmWith(fake: ReturnType<typeof fakeCli>, env: Env = {}) {
  return createClaudeCliLlm({ model: "claude-opus-5-5", spawn: fake.spawn, env, workRoot });
}
const ask = (llm: ReturnType<typeof llmWith>, extra: Partial<Parameters<typeof llm.generate>[0]> = {}) =>
  llm.generate({ step: "t", system: "You are careful.", user: [{ type: "text", text: "POSTING TEXT" }], schema, ...extra });

describe("the Claude plan engine", () => {
  it("returns the structured answer and says which engine it is", async () => {
    const fake = fakeCli([INIT, RESULT]);
    const llm = llmWith(fake);
    await expect(ask(llm)).resolves.toEqual(GOOD);
    expect(llm).toMatchObject({ engine: "claude-plan", model: "claude-opus-5-5", reads: { pdf: true, image: true } });
    expect(fake.seen.killed).toBe(false);
  });

  it("switches every tool, connector and customisation off", () => {
    const args = claudeCliArgs({ model: "claude-opus-5-5", systemFile: "s.txt", schema: "{}", effort: "medium" });
    const value = (flag: string) => args[args.indexOf(flag) + 1];
    expect(value("--tools")).toBe("");
    expect(value("--disallowedTools")).toBe("mcp__*");
    expect(value("--permission-prompts")).toBe("none");
    for (const flag of ["-p", "--strict-mcp-config", "--safe-mode", "--disable-slash-commands", "--no-session-persistence"]) expect(args).toContain(flag);
    // The login is the program's own business: minimal mode would skip it, and nothing here names a key.
    expect(args).not.toContain("--bare");
    expect(args.join(" ")).not.toMatch(/dangerously|bypass/i);
  });

  it("sends the posting on standard input, never on the command line", async () => {
    const fake = fakeCli([INIT, RESULT]);
    await ask(llmWith(fake), { user: [{ type: "text", text: "POSTING TEXT" }, { type: "pdf", base64: "UERG" }, { type: "image", mediaType: "image/png", base64: "UE5H" }] });
    expect(fake.seen.args.join("\n")).not.toContain("POSTING TEXT");
    expect(fake.seen.args.join("\n")).not.toContain("You are careful.");
    expect(fake.seen.system).toBe("You are careful.");
    const sent = JSON.parse(fake.seen.stdin) as { type: string; message: { role: string; content: Array<{ type: string; text?: string; source?: { media_type: string; data: string } }> } };
    expect(sent.type).toBe("user");
    // Files first, then the text.
    expect(sent.message.content.map((b) => b.type)).toEqual(["document", "image", "text"]);
    expect(sent.message.content[0].source).toMatchObject({ media_type: "application/pdf", data: "UERG" });
    expect(sent.message.content[2].text).toBe("POSTING TEXT");
    const shape = JSON.parse(fake.seen.args[fake.seen.args.indexOf("--json-schema") + 1]) as { type: string; required: string[] };
    expect(shape).toMatchObject({ type: "object", required: ["answer", "score"] });
    // The system prompt file is gone afterwards, and the working directory holds nothing.
    expect(existsSync(fake.seen.args[fake.seen.args.indexOf("--system-prompt-file") + 1])).toBe(false);
    expect(fake.seen.cwd.endsWith("empty")).toBe(true);
  });

  it("does not pass an API key, token or custom API address to the program", async () => {
    const fake = fakeCli([INIT, RESULT]);
    await ask(llmWith(fake, { PATH: "/bin", ANTHROPIC_API_KEY: "sk-ant-x", ANTHROPIC_AUTH_TOKEN: "t", ANTHROPIC_BASE_URL: "https://proxy.example" }), { maxTokens: 20000 });
    expect(fake.seen.env).toEqual({ PATH: "/bin", CLAUDE_CODE_MAX_OUTPUT_TOKENS: "20000" });
    expect(claudeCliEnv({ ANTHROPIC_API_KEY: "k", HOME: "/h" })).toEqual({ HOME: "/h" });
  });

  it("stops before anything is answered when the program starts with other tools or a connector", async () => {
    for (const init of [
      { ...INIT, tools: ["StructuredOutput", "Bash"] },
      { ...INIT, mcp_servers: [{ name: "gmail", status: "connected" }] },
      { ...INIT, tools: undefined },
    ]) {
      const fake = fakeCli([init, RESULT], { hang: true });
      await expect(ask(llmWith(fake))).rejects.toMatchObject({ code: "engine_unavailable", message: expect.stringContaining("does not allow") });
      expect(fake.seen.killed).toBe(true);
    }
    expect(lockedDown({ tools: ["StructuredOutput"], mcp_servers: [] })).toBe(true);
    expect(lockedDown({ tools: [] })).toBe(true);
    expect(lockedDown({ tools: ["StructuredOutput", "Read"] })).toBe(false);
  });

  it("refuses an answer in the wrong shape", async () => {
    const fake = fakeCli([INIT, { ...RESULT, structured_output: { answer: 1 } }]);
    await expect(ask(llmWith(fake))).rejects.toMatchObject({ code: "internal", message: "The AI returned an answer in an unexpected shape. Please try again." });
  });

  it("reads the JSON from the text when there is no structured answer", async () => {
    const fake = fakeCli([INIT, { ...RESULT, structured_output: undefined, result: JSON.stringify(GOOD) }]);
    await expect(ask(llmWith(fake))).resolves.toEqual(GOOD);
  });

  it("explains a signed-out program, a used-up plan, a wrong model and a refusal", async () => {
    const failing = (result: Record<string, unknown>, exit = 1) => ask(llmWith(fakeCli([INIT, { type: "result", subtype: "success", is_error: true, ...result }], { exit })));
    await expect(failing({ result: "Not logged in · Please run /login" })).rejects.toMatchObject({ code: "engine_unavailable", message: expect.stringContaining("signed out") });
    await expect(failing({ result: "You've hit your session limit · resets 3:45pm" })).rejects.toMatchObject({
      code: "rate_limited",
      message: "Your Claude plan’s usage limit is reached (it resets 3:45pm). Wait for it to reset, or switch to the local model in Settings.",
    });
    await expect(failing({ result: "There's an issue with the selected model (nope).", api_error_status: 404 })).rejects.toMatchObject({ code: "bad_request" });
    await expect(failing({ result: "API Error: Repeated 529 Overloaded errors" })).rejects.toMatchObject({ code: "overloaded" });
    await expect(failing({ result: "", subtype: "error_max_structured_output_retries" })).rejects.toMatchObject({ code: "internal" });
    await expect(failing({ result: "", is_error: false, stop_reason: "refusal" }, 0)).rejects.toMatchObject({ code: "refused" });
    expect(cliFailure("something odd").code).toBe("internal");
  });

  it("says so when Claude Code is not installed, or ends without an answer", async () => {
    const missing = Object.assign(new Error("spawn claude ENOENT"), { code: "ENOENT" });
    await expect(ask(llmWith(fakeCli([], { fail: missing })))).rejects.toMatchObject({ code: "engine_unavailable", message: expect.stringContaining("was not found") });
    await expect(ask(llmWith(fakeCli([INIT], { exit: 1, stderr: "Not logged in" })))).rejects.toMatchObject({ code: "engine_unavailable" });
    await expect(ask(llmWith(fakeCli([INIT], { exit: 1 })))).rejects.toMatchObject({ code: "internal" });
  });

  it("stops the program at the time limit and when the request is cancelled", async () => {
    const slow = fakeCli([INIT], { hang: true });
    await expect(ask(llmWith(slow), { timeoutMs: 20 })).rejects.toMatchObject({ code: "timeout" });
    expect(slow.seen.killed).toBe(true);

    // Cancelled once the program is running (not after a fixed delay, which a busy machine can outrun).
    const cancelled = fakeCli([INIT], { hang: true });
    const abort = new AbortController();
    const running = { ...cancelled, spawn: ((bin, args, options) => {
      const child = cancelled.spawn(bin, args, options);
      setTimeout(() => abort.abort(), 0);
      return child;
    }) satisfies SpawnCli };
    const call = ask(llmWith(running), { signal: abort.signal });
    await expect(call).rejects.toMatchObject({ name: "AbortError" });
    expect(cancelled.seen.killed).toBe(true);
  });

  it("notices a cancellation that arrives before the program has started", async () => {
    const never = fakeCli([INIT], { hang: true });
    const abort = new AbortController();
    const call = ask(llmWith(never), { signal: abort.signal });
    // Synchronously after the call: the engine is still writing its prompt file.
    abort.abort();
    await expect(call).rejects.toMatchObject({ name: "AbortError" });
    expect(never.seen.bin).toBe("");
  });

  it("keeps the plan's allowance from the program's report", async () => {
    const info = { status: "allowed", unifiedWindows: { five_hour: { utilization: 0.11, resetsAt: 1_797_300_000 }, seven_day: { utilization: 0.42 } } };
    await ask(llmWith(fakeCli([INIT, { type: "rate_limit_event", rate_limit_info: info }, RESULT])));
    expect(lastPlanUsage()).toEqual({ session: 0.11, week: 0.42, sessionResetsAt: 1_797_300_000_000 });
    expect(readPlanUsage({})).toBeNull();
    expect(readPlanUsage({ unifiedWindows: { five_hour: { utilization: 7 } } })).toEqual({ session: 1, week: null, sessionResetsAt: null });
  });
});
