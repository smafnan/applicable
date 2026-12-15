/**
 * The "ChatGPT plan" engine: answers come from the user's ChatGPT
 * subscription, through the Codex program signed in on this computer. No API key.
 *
 * Each call starts `codex exec` once: ephemeral, in an empty folder, with a
 * read-only sandbox, the user's own Codex settings, rules, connectors and web
 * search left out, and every optional feature that adds a tool switched off.
 *
 * Codex cannot run with no tools at all. Its current models keep a code tool,
 * which fails closed because the program that runs the code is switched off,
 * and a tool that starts a helper agent with the same limits, which can only
 * write text. So the call also watches what the program does: any step other
 * than reasoning and the answer, and any tool call the program reports, stops
 * the call and discards its output.
 *
 * The posting and the profile go in on standard input, never on the command
 * line. This module never reads the stored login: it only runs the program.
 */
import { execFile, spawn as nodeSpawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import type { CliChild, Env } from "./claude-cli";
import { AiError, CUT_OFF, REFUSED, TOO_SLOW, tryParse, UNREADABLE, type Effort, type Llm, type LlmRequest, type UserBlock } from "./llm";

/** A started program, with its process id so the whole process tree can be stopped. */
export interface CodexChild extends CliChild {
  pid?: number;
}

export type SpawnCodex = (bin: string, args: string[], options: { cwd: string; env: Env }) => CodexChild;

const spawnCodex: SpawnCodex = (bin, args, options) =>
  // No shell: the arguments reach the program exactly as given.
  nodeSpawn(bin, args, { cwd: options.cwd, env: options.env as NodeJS.ProcessEnv, shell: false, windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });

/** Stops the program and anything it started. On Windows that needs taskkill: killing the child alone leaves its own children. */
export function killTree(child: CodexChild, platform: string = process.platform): void {
  if (platform === "win32" && child.pid) {
    execFile("taskkill", ["/pid", String(child.pid), "/T", "/F"], { windowsHide: true }, () => {});
    return;
  }
  try {
    child.kill();
  } catch {
    /* already gone */
  }
}

/**
 * Features of Codex that add a tool, a connector or a way to act. Passed on
 * every call whatever the installed version reports, so an older or newer
 * version with other defaults is switched off the same way.
 */
export const CODEX_DISABLED_FEATURES = [
  "incremental_tools", "deferred_tool_world_state", "shell_tool", "unified_exec", "code_mode", "code_mode_host", "multi_agent",
  "multi_agent_v2", "sleep_tool", "computer_use", "apps", "plugins", "remote_plugin", "browser_use", "browser_use_external",
  "image_generation", "hooks", "goals", "tool_suggest", "skill_search", "in_app_browser", "view_image", "memories",
] as const;

/** Forward slashes: Codex reads `-c` values as TOML, where a backslash starts an escape. */
const tomlPath = (path: string) => path.replace(/\\/g, "/");

/** The arguments of one call. Everything that could act on the computer or the account is off. */
export function codexCliArgs(o: { model: string | null; instructionsFile: string; schemaFile: string; cwd: string; effort: Effort; images?: string[] }): string[] {
  return [
    "exec",
    // Images first: "--image" takes several values, and the next option ends the list.
    ...(o.images ?? []).map((file) => `--image=${file}`),
    "--json",
    // Nothing about the call is kept, and nothing of the user's own Codex set-up is used.
    "--ephemeral",
    "--ignore-user-config",
    "--ignore-rules",
    "--skip-git-repo-check",
    "--sandbox", "read-only",
    "-C", o.cwd,
    "--output-schema", o.schemaFile,
    ...(o.model ? ["-m", o.model] : []),
    "-c", `model_instructions_file="${tomlPath(o.instructionsFile)}"`,
    "-c", 'web_search="disabled"',
    "-c", "mcp_servers={}",
    "-c", 'approval_policy="never"',
    "-c", `model_reasoning_effort="${o.effort}"`,
    ...CODEX_DISABLED_FEATURES.flatMap((feature) => ["--disable", feature]),
    // The prompt comes on standard input.
    "-",
  ];
}

/**
 * The environment of the program. An API key in the server's environment would
 * make it bill that key instead of the plan, and a custom address would send
 * the login somewhere else: none of them is passed on.
 */
export function codexCliEnv(env: Env): Env {
  const out: Env = {};
  for (const [name, value] of Object.entries(env)) {
    if (/^(OPENAI_|CODEX_API_KEY$|AZURE_OPENAI)/i.test(name)) continue;
    out[name] = value;
  }
  return out;
}

/** Said to the model before the step's own instructions. */
const NO_TOOLS =
  "You have no tools for this task. Do not call any tool, start any helper or ask the user anything. Answer once, with the JSON the task asks for.\n\n";

const SIGNED_OUT =
  "Codex on this computer is not signed in with ChatGPT. In Settings, choose Sign in with ChatGPT (or run “codex login” in a terminal), then try again.";
const NOT_INSTALLED =
  "Codex was not found on this computer. Install it with “npm install -g @openai/codex”, sign in with your ChatGPT account, then try again.";
const STEPPED_OUT =
  "The ChatGPT engine tried to do something other than write the answer, so Applicable stopped it and kept nothing. Try again, or pick another engine in Settings.";

/** What a failure reported by the program means, in words for the user. */
export function codexFailure(text: string): AiError {
  const t = text.toLowerCase();
  const cause = { cause: new Error(text.slice(0, 2000) || "no detail") };
  if (/not logged in|log ?in again|codex login|unauthori[sz]ed|\b401\b|token (has )?expired|refresh token|sign in again/.test(t)) {
    return new AiError("engine_unavailable", SIGNED_OUT, cause);
  }
  if (/usage limit|hit your [\w\s-]{0,20}limit|rate limit|\b429\b|too many requests|quota/.test(t)) {
    const resets = /(?:try again|resets?)\s+(?:at|in|after)?\s*([^.·|\n]{1,40})/i.exec(text)?.[1]?.trim();
    return new AiError(
      "rate_limited",
      `Your ChatGPT plan’s usage limit is reached${resets ? ` (try again ${resets})` : ""}. Wait for it to reset, or pick another engine in Settings.`,
      cause,
    );
  }
  if (/model[^.]{0,80}(not supported|not exist|not found|not available|does not have access|unknown)|unsupported model/.test(t)) {
    return new AiError("bad_request", "Your ChatGPT plan cannot use the selected model. Pick another model in Settings.", cause);
  }
  if (/context (length|window)|too long|too large|maximum context/.test(t)) {
    return new AiError("too_large", "The input is too long for the AI model. Shorten the job description or your profile and try again.", cause);
  }
  if (/overloaded|\b5\d\d\b|internal server error|service unavailable|server error|stream disconnected|timed out/.test(t)) {
    return new AiError("overloaded", "ChatGPT is busy right now. Please try again in a moment.", cause);
  }
  if (/refus|cannot help with|can't help with/.test(t)) return new AiError("refused", REFUSED, cause);
  return new AiError("internal", "The AI request failed. Please try again.", cause);
}

interface CodexEvent {
  type?: string;
  message?: unknown;
  error?: { message?: unknown } | null;
  item?: { type?: string; text?: unknown } | null;
}

/** The event types `codex exec --json` writes. Anything else stops the call. */
const KNOWN_EVENTS = new Set(["thread.started", "turn.started", "turn.completed", "turn.failed", "item.started", "item.updated", "item.completed", "error"]);
/** The only steps a call may take: thinking and writing the answer. */
const ALLOWED_ITEMS = new Set(["agent_message", "reasoning"]);
/** A tool call, as the program logs it: "codex_core::tools::router: error=…". */
const TOOL_LOG = /codex_core::tools/;

/** Whether an event is allowed; `started` says whether the model's turn has begun. */
export function allowedEvent(event: CodexEvent, started: boolean): boolean {
  if (!event.type || !KNOWN_EVENTS.has(event.type)) return false;
  if (!event.type.startsWith("item.")) return true;
  const kind = event.item?.type ?? "";
  // Start-up warnings ("Code Mode is unavailable…") come as error items before the turn.
  return ALLOWED_ITEMS.has(kind) || (kind === "error" && !started);
}

function prompt(blocks: UserBlock[]): string {
  return blocks
    .filter((b): b is Extract<UserBlock, { type: "text" }> => b.type === "text")
    .map((b) => b.text)
    .join("\n\n");
}

const IMAGE_EXT = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" } as const;

export interface CodexCliOptions {
  /** The model's id from Codex's own list; null for Codex's default. */
  model: string | null;
  /** The program to run. */
  bin: string;
  spawn?: SpawnCodex;
  kill?: (child: CodexChild) => void;
  env?: Env;
  /** Folder for the empty working directory and the per-call files. */
  workRoot?: string;
}

/** Longest a signed-in call may run when the caller sets no limit (ms). */
const DEFAULT_TIMEOUT_MS = 15 * 60_000;

export function createCodexCliLlm(opts: CodexCliOptions): Llm {
  const spawn = opts.spawn ?? spawnCodex;
  const kill = opts.kill ?? ((child: CodexChild) => killTree(child));
  const root = opts.workRoot ?? join(tmpdir(), "applicable-codex");

  return {
    model: opts.model ?? "codex-default",
    engine: "chatgpt-plan",
    // Codex takes images, but not PDF pages.
    reads: { pdf: false, image: true },
    timeBudgetSec: 900,
    async generate<T>(req: LlmRequest<T>): Promise<T> {
      if (req.signal?.aborted) throw new DOMException("The request was cancelled.", "AbortError");
      if (req.user.some((b) => b.type === "pdf")) {
        throw new AiError("unsupported_file", "The ChatGPT engine cannot read PDF pages. Upload a PDF with selectable text, or pick a Claude engine in Settings.");
      }
      // An empty working directory: there is no project for the program to pick anything up from.
      const cwd = join(root, "empty");
      const callDir = join(root, "calls", randomUUID());
      await mkdir(cwd, { recursive: true });
      await mkdir(callDir, { recursive: true });

      try {
        const instructionsFile = join(callDir, "instructions.txt");
        const schemaFile = join(callDir, "schema.json");
        await writeFile(instructionsFile, NO_TOOLS + req.system, "utf8");
        const { $schema: _draft, ...schema } = z.toJSONSchema(req.schema) as Record<string, unknown>;
        await writeFile(schemaFile, JSON.stringify(schema), "utf8");
        const images: string[] = [];
        for (const [i, b] of req.user.entries()) {
          if (b.type !== "image") continue;
          const file = join(callDir, `image-${i}.${IMAGE_EXT[b.mediaType]}`);
          await writeFile(file, Buffer.from(b.base64, "base64"));
          images.push(file);
        }
        const args = codexCliArgs({ model: opts.model, instructionsFile, schemaFile, cwd, effort: req.effort ?? "medium", images });

        // Cancelled while the files above were being written: the listener below would never hear of it.
        if (req.signal?.aborted) throw new DOMException("The request was cancelled.", "AbortError");
        return await new Promise<T>((resolve, reject) => {
          let child: CodexChild;
          try {
            child = spawn(opts.bin, args, { cwd, env: codexCliEnv(opts.env ?? process.env) });
          } catch (err) {
            reject(new AiError("engine_unavailable", NOT_INSTALLED, { cause: err }));
            return;
          }
          let settled = false;
          let started = false;
          let buffer = "";
          let stderr = "";
          let answer: string | null = null;
          let lastError = "";

          const timer = setTimeout(() => finish(() => reject(new AiError("timeout", TOO_SLOW)), true), req.timeoutMs ?? DEFAULT_TIMEOUT_MS);
          const onAbort = () => finish(() => reject(new DOMException("The request was cancelled.", "AbortError")), true);
          req.signal?.addEventListener("abort", onAbort, { once: true });

          function finish(settle: () => void, stop: boolean) {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            req.signal?.removeEventListener("abort", onAbort);
            if (stop) kill(child);
            settle();
          }

          const stepOut = (detail: string) => finish(() => reject(new AiError("engine_unavailable", STEPPED_OUT, { cause: new Error(detail.slice(0, 1000)) })), true);

          const handle = (line: string) => {
            const text = line.trim();
            if (!text || settled) return;
            let event: CodexEvent;
            try {
              event = JSON.parse(text) as CodexEvent;
            } catch {
              return; // not an event line
            }
            if (!allowedEvent(event, started)) {
              stepOut(`event: ${text}`);
              return;
            }
            if (event.type === "turn.started") started = true;
            else if (event.type === "error") lastError = String(event.message ?? "");
            else if (event.type === "item.completed" && event.item?.type === "agent_message" && typeof event.item.text === "string") answer = event.item.text;
            else if (event.type === "turn.failed") {
              const message = String(event.error?.message ?? lastError ?? "");
              finish(() => reject(codexFailure(message || stderr)), true);
            } else if (event.type === "turn.completed") {
              if (answer === null) {
                finish(() => reject(new AiError("internal", UNREADABLE)), true);
                return;
              }
              const parsed = tryParse(answer, req.schema);
              if (parsed.ok) finish(() => resolve(parsed.value), true);
              else finish(() => reject(new AiError("internal", /^\s*[[{]/.test(answer ?? "") ? CUT_OFF : UNREADABLE, { cause: parsed.error })), true);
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
          let tail = "";
          child.stderr.on("data", (chunk) => {
            const text = chunk.toString();
            if (stderr.length < 8000) stderr += text;
            // A tool call the event stream does not show; the log line may arrive in pieces.
            tail = (tail + text).slice(-400);
            if (TOOL_LOG.test(tail)) stepOut(`stderr: ${tail}`);
          });
          // The program may exit before reading everything; its exit is what gets reported.
          child.stdin.on("error", () => {});
          child.on("error", (err) => {
            const missing = (err as NodeJS.ErrnoException).code === "ENOENT";
            finish(() => reject(missing ? new AiError("engine_unavailable", NOT_INSTALLED, { cause: err }) : codexFailure(String(err.message ?? err))), true);
          });
          child.on("close", (code) => {
            handle(buffer);
            buffer = "";
            // Ended without finishing the turn: say why from what it printed.
            finish(() => reject(codexFailure(lastError || stderr || `Codex ended with code ${code}`)), false);
          });
          child.stdin.end(prompt(req.user));
        });
      } finally {
        await rm(callDir, { recursive: true, force: true }).catch(() => {});
      }
    },
  };
}
