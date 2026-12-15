/**
 * The "Claude plan" engine: answers come from the user's Claude subscription,
 * through the Claude Code program signed in on this computer. No API key.
 *
 * Each call starts `claude -p` once, with every tool, connector, skill and
 * customisation switched off, so the model can only read the prompt and write
 * one structured answer. A job posting is text from a stranger, and the
 * signed-in account may have connectors (mail, files) attached: the call
 * checks from the program's own start-up report that nothing but the answer
 * tool is on, and stops if anything else is.
 *
 * The posting and the profile go in on standard input, never on the command
 * line. This module never reads the stored login: it only runs the program.
 */
import { spawn as nodeSpawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import type { PlanUsage } from "@/lib/api-types";
import { AiError, CUT_OFF, REFUSED, TOO_SLOW, tryParse, UNREADABLE, WRONG_SHAPE, type Effort, type Llm, type LlmRequest, type UserBlock } from "./llm";

/** The parts of a child process this module uses, so tests can stand in for it. */
export interface CliChild {
  stdin: { on(event: "error", listener: (err: Error) => void): unknown; end(data: string): unknown };
  stdout: { on(event: "data", listener: (chunk: Buffer | string) => void): unknown };
  stderr: { on(event: "data", listener: (chunk: Buffer | string) => void): unknown };
  on(event: "error", listener: (err: Error) => void): unknown;
  on(event: "close", listener: (code: number | null) => void): unknown;
  kill(): unknown;
}

/** Environment variables, as plain names and values. */
export type Env = Record<string, string | undefined>;

export type SpawnCli = (bin: string, args: string[], options: { cwd: string; env: Env }) => CliChild;

const spawnCli: SpawnCli = (bin, args, options) =>
  // No shell: the arguments reach the program exactly as given.
  nodeSpawn(bin, args, { cwd: options.cwd, env: options.env as NodeJS.ProcessEnv, shell: false, windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });

/** The only tool the program may have: the one it writes the structured answer with. */
const ANSWER_TOOL = "StructuredOutput";

/** The arguments of one call. Everything that could act on the computer or the account is off. */
export function claudeCliArgs(o: { model: string; systemFile: string; schema: string; effort: Effort }): string[] {
  return [
    "-p",
    "--input-format", "stream-json",
    "--output-format", "stream-json",
    "--verbose",
    "--model", o.model,
    "--effort", o.effort,
    // No built-in tools, no connectors (MCP), no skills or commands, no CLAUDE.md, hooks or plugins.
    "--tools", "",
    "--disallowedTools", "mcp__*",
    "--strict-mcp-config",
    "--safe-mode",
    "--disable-slash-commands",
    "--permission-prompts", "none",
    // Nothing about the call is kept on disk.
    "--no-session-persistence",
    "--system-prompt-file", o.systemFile,
    "--json-schema", o.schema,
  ];
}

/**
 * The environment of the program. An API key or token in the server's
 * environment would make it bill that key instead of the plan, and a custom
 * API address would send the login somewhere else: none of them is passed on.
 */
export function claudeCliEnv(env: Env, maxOutputTokens?: number): Env {
  const out: Env = { ...env };
  for (const name of ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_BASE_URL"]) delete out[name];
  if (maxOutputTokens) out.CLAUDE_CODE_MAX_OUTPUT_TOKENS = String(maxOutputTokens);
  return out;
}

function toContent(blocks: UserBlock[]) {
  // Documents and images go before text, as with the API.
  const order = { pdf: 0, image: 0, text: 1 } as const;
  return [...blocks]
    .sort((a, b) => order[a.type] - order[b.type])
    .map((b) => {
      if (b.type === "text") return { type: "text", text: b.text };
      if (b.type === "pdf") return { type: "document", source: { type: "base64", media_type: "application/pdf", data: b.base64 } };
      return { type: "image", source: { type: "base64", media_type: b.mediaType, data: b.base64 } };
    });
}

const SIGNED_OUT =
  "Claude Code on this computer is signed out. Open a terminal, run “claude”, sign in with your Claude account, then try again.";
const NOT_INSTALLED =
  "Claude Code was not found on this computer. Install it from claude.com/claude-code, sign in with your Claude account, then try again.";
const TOOLS_ON =
  "Claude Code started with tools or connectors that Applicable does not allow, so nothing was sent. Update Claude Code and try again, or pick another engine in Settings.";

/** What a failure reported by the program means, in words for the user. */
export function cliFailure(text: string, o: { status?: number; subtype?: string } = {}): AiError {
  const t = text.toLowerCase();
  const cause = { cause: new Error(text.slice(0, 2000) || o.subtype || "no detail") };
  if (o.status === 401 || /not logged in|\/login|authentication_error|invalid api key|token (has )?expired|oauth/.test(t)) {
    return new AiError("engine_unavailable", SIGNED_OUT, cause);
  }
  if (o.status === 429 || /hit your [\w\s-]{0,20}limit|usage limit|limit reached|rate limit/.test(t)) {
    const resets = /resets?\s+(?:at\s+)?([^.·|\n]{1,40})/i.exec(text)?.[1]?.trim();
    return new AiError(
      "rate_limited",
      `Your Claude plan’s usage limit is reached${resets ? ` (it resets ${resets})` : ""}. Wait for it to reset, or switch to the local model in Settings.`,
      cause,
    );
  }
  if (o.status === 404 || /issue with the selected model|model[^.]{0,60}(not exist|not found|not available|access)/.test(t)) {
    return new AiError("bad_request", "Your Claude plan cannot use the selected model. Pick another model in Settings.", cause);
  }
  if (o.status === 413 || /prompt is too long|too large|exceeds? the (context|maximum)/.test(t)) {
    return new AiError("too_large", "The input is too long for the AI model. Shorten the job description or your profile and try again.", cause);
  }
  if ((o.status !== undefined && o.status >= 500) || /overloaded|\b529\b|internal server error/.test(t)) {
    return new AiError("overloaded", "Claude is busy right now. Please try again in a moment.", cause);
  }
  if (o.subtype === "error_max_structured_output_retries") return new AiError("internal", WRONG_SHAPE, cause);
  return new AiError("internal", "The AI request failed. Please try again.", cause);
}

let lastUsage: PlanUsage | null = null;

/** The plan's allowance as the most recent call reported it; null before the first call. */
export function lastPlanUsage(): PlanUsage | null {
  return lastUsage;
}

const share = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : null);

/** Reads the allowance from the program's rate-limit report. */
export function readPlanUsage(info: unknown): PlanUsage | null {
  if (!info || typeof info !== "object") return null;
  const windows = (info as { unifiedWindows?: Record<string, { utilization?: unknown; resetsAt?: unknown } | undefined> }).unifiedWindows;
  if (!windows || typeof windows !== "object") return null;
  const resetsAt = windows.five_hour?.resetsAt;
  // Reported in seconds.
  const sessionResetsAt = typeof resetsAt === "number" && Number.isFinite(resetsAt) ? (resetsAt < 1e11 ? resetsAt * 1000 : resetsAt) : null;
  return { session: share(windows.five_hour?.utilization), week: share(windows.seven_day?.utilization), sessionResetsAt };
}

interface CliEvent {
  type?: string;
  subtype?: string;
  tools?: unknown;
  mcp_servers?: unknown;
  rate_limit_info?: unknown;
  is_error?: boolean;
  result?: unknown;
  structured_output?: unknown;
  stop_reason?: string | null;
  api_error_status?: number | null;
}

/** Whether the program's start-up report shows the answer tool and nothing else. */
export function lockedDown(init: Pick<CliEvent, "tools" | "mcp_servers">): boolean {
  if (!Array.isArray(init.tools) || !init.tools.every((tool) => tool === ANSWER_TOOL)) return false;
  return init.mcp_servers === undefined || (Array.isArray(init.mcp_servers) && init.mcp_servers.length === 0);
}

function readResult<T>(event: CliEvent, schema: z.ZodType<T>): T {
  const text = typeof event.result === "string" ? event.result : "";
  if (event.stop_reason === "refusal") throw new AiError("refused", REFUSED);
  if (event.structured_output !== undefined && event.structured_output !== null && !event.is_error) {
    const checked = schema.safeParse(event.structured_output);
    if (checked.success) return checked.data;
    throw new AiError("internal", WRONG_SHAPE, { cause: checked.error });
  }
  if (event.is_error || (event.subtype && event.subtype !== "success")) {
    throw cliFailure(text, { status: event.api_error_status ?? undefined, subtype: event.subtype });
  }
  if (event.stop_reason === "max_tokens") throw new AiError("truncated", CUT_OFF);
  // No structured answer: the text may still be the JSON itself.
  const parsed = tryParse(text, schema);
  if (parsed.ok) return parsed.value;
  throw new AiError("internal", UNREADABLE, { cause: parsed.error });
}

export interface ClaudeCliOptions {
  model: string;
  /** The program to run; "claude" on the PATH by default. */
  bin?: string;
  spawn?: SpawnCli;
  env?: Env;
  /** Folder for the empty working directory and the system prompt files. */
  workRoot?: string;
}

/** Longest a signed-in call may run when the caller sets no limit (ms). */
const DEFAULT_TIMEOUT_MS = 15 * 60_000;

export function createClaudeCliLlm(opts: ClaudeCliOptions): Llm {
  const spawn = opts.spawn ?? spawnCli;
  const bin = opts.bin ?? "claude";
  const root = opts.workRoot ?? join(tmpdir(), "applicable-claude");

  return {
    model: opts.model,
    engine: "claude-plan",
    reads: { pdf: true, image: true },
    timeBudgetSec: 900,
    async generate<T>(req: LlmRequest<T>): Promise<T> {
      if (req.signal?.aborted) throw new DOMException("The request was cancelled.", "AbortError");
      // An empty working directory: there is no project for the program to pick anything up from.
      const cwd = join(root, "empty");
      const prompts = join(root, "prompts");
      await mkdir(cwd, { recursive: true });
      await mkdir(prompts, { recursive: true });
      const systemFile = join(prompts, `${randomUUID()}.txt`);
      await writeFile(systemFile, req.system, "utf8");

      const { $schema: _draft, ...schema } = z.toJSONSchema(req.schema) as Record<string, unknown>;
      const args = claudeCliArgs({ model: opts.model, systemFile, schema: JSON.stringify(schema), effort: req.effort ?? "medium" });
      const input = JSON.stringify({ type: "user", message: { role: "user", content: toContent(req.user) }, parent_tool_use_id: null }) + "\n";

      try {
        // Cancelled while the files above were being written: the listener below would never hear of it.
        if (req.signal?.aborted) throw new DOMException("The request was cancelled.", "AbortError");
        return await new Promise<T>((resolve, reject) => {
          let child: CliChild;
          try {
            child = spawn(bin, args, { cwd, env: claudeCliEnv(opts.env ?? process.env, req.maxTokens) });
          } catch (err) {
            reject(new AiError("engine_unavailable", NOT_INSTALLED, { cause: err }));
            return;
          }
          let settled = false;
          let buffer = "";
          let stderr = "";
          let lastText = "";

          const timer = setTimeout(() => finish(() => reject(new AiError("timeout", TOO_SLOW)), true), req.timeoutMs ?? DEFAULT_TIMEOUT_MS);
          const onAbort = () => finish(() => reject(new DOMException("The request was cancelled.", "AbortError")), true);
          req.signal?.addEventListener("abort", onAbort, { once: true });

          function finish(settle: () => void, kill: boolean) {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            req.signal?.removeEventListener("abort", onAbort);
            if (kill) {
              try {
                child.kill();
              } catch {
                /* already gone */
              }
            }
            settle();
          }

          const handle = (line: string) => {
            const text = line.trim();
            if (!text || settled) return;
            let event: CliEvent;
            try {
              event = JSON.parse(text) as CliEvent;
            } catch {
              return; // not an event line
            }
            if (event.type === "system" && event.subtype === "init") {
              if (!lockedDown(event)) {
                const cause = new Error(`tools: ${JSON.stringify(event.tools)?.slice(0, 500)}, mcp: ${JSON.stringify(event.mcp_servers)?.slice(0, 500)}`);
                finish(() => reject(new AiError("engine_unavailable", TOOLS_ON, { cause })), true);
              }
            } else if (event.type === "rate_limit_event") {
              lastUsage = readPlanUsage(event.rate_limit_info) ?? lastUsage;
            } else if (event.type === "result") {
              if (typeof event.result === "string") lastText = event.result;
              try {
                const value = readResult(event, req.schema);
                finish(() => resolve(value), false);
              } catch (err) {
                finish(() => reject(err), true);
              }
            }
          };

          child.stdout.on("data", (chunk) => {
            buffer += chunk.toString();
            let nl: number;
            while ((nl = buffer.indexOf("\n")) >= 0) {
              handle(buffer.slice(0, nl));
              buffer = buffer.slice(nl + 1);
            }
          });
          child.stderr.on("data", (chunk) => {
            if (stderr.length < 8000) stderr += chunk.toString();
          });
          // The program may exit before reading everything; its exit is what gets reported.
          child.stdin.on("error", () => {});
          child.on("error", (err) => {
            const missing = (err as NodeJS.ErrnoException).code === "ENOENT";
            finish(() => reject(missing ? new AiError("engine_unavailable", NOT_INSTALLED, { cause: err }) : cliFailure(String(err.message ?? err))), true);
          });
          child.on("close", (code) => {
            handle(buffer);
            buffer = "";
            // Ended without a result line: say why from what it printed.
            finish(() => reject(cliFailure(stderr || lastText || `Claude Code ended with code ${code}`)), false);
          });
          child.stdin.end(input);
        });
      } finally {
        await rm(systemFile, { force: true }).catch(() => {});
      }
    },
  };
}
