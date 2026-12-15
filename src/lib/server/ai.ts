/** Server-side request plumbing shared by the AI routes. */
import type { z } from "zod";
import { HEADER_API_KEY, HEADER_ENGINE, HEADER_GPT_MODEL, HEADER_LOCAL_MODEL, HEADER_MODEL, type ApiErrorBody, type StatusResponse, type StreamEvent } from "@/lib/api-types";
import { createClaudeCliLlm } from "@/lib/ai/claude-cli";
import { createCodexCliLlm } from "@/lib/ai/codex-cli";
import { createGeminiCliLlm } from "@/lib/ai/gemini-cli";
import { createAnthropicLlm, toErrorBody, type Llm } from "@/lib/ai/llm";
import { createOllamaLlm } from "@/lib/ai/ollama";
import type { StepContext } from "@/lib/ai/pipeline";
import { AI_MODELS, DEFAULT_AI_MODEL, ENGINE_CHOICES, type EngineChoice } from "@/lib/types";
import { accessCodeRequired, checkAccess, jsonError } from "./access";
import { MB, readJsonBody, RequestError } from "./body";
import { chatgptPlanState, claudePlanState, defaultLocalModel, geminiPlanState, localEnginesAllowed, localEnginesStatus, ollamaState } from "./local-engines";

const isModel = (id: string | null | undefined): id is string => !!id && AI_MODELS.some((m) => m.id === id);

export function defaultModel(): string {
  const env = process.env.APPLICABLE_MODEL?.trim();
  return isModel(env) ? env : DEFAULT_AI_MODEL;
}

const NOT_THIS_COMPUTER: ApiErrorBody = {
  code: "engine_unavailable",
  message: "Your Claude or ChatGPT plan, your Google account and local models can only be used when Applicable runs on your own computer. Here, add a Claude API key in Settings.",
};

function claudeModel(req: Request): string {
  const asked = req.headers.get(HEADER_MODEL)?.trim();
  return isModel(asked) ? asked : defaultModel();
}

/** The Claude API with the user's own key (sent per request, never stored) or else the server's. */
function apiLlm(req: Request): Llm | ApiErrorBody {
  const own = req.headers.get(HEADER_API_KEY)?.trim();
  const apiKey = own || process.env.ANTHROPIC_API_KEY?.trim();
  if (!apiKey) {
    return { code: "no_api_key", message: "No Claude API key is set. Add your key in Settings to start generating." };
  }
  if (/\s/.test(apiKey) || apiKey.length < 20) {
    return { code: "invalid_api_key", message: "That does not look like a Claude API key. Check it in Settings." };
  }
  return createAnthropicLlm({ apiKey, model: claudeModel(req), keySource: own ? "user" : "server" });
}

/** The user's Claude plan, through Claude Code on this computer. */
async function planLlm(req: Request): Promise<Llm | ApiErrorBody> {
  const claude = await claudePlanState();
  if (!claude.installed || !claude.bin) {
    return { code: "engine_unavailable", message: "Claude Code was not found on this computer. Install it from claude.com/claude-code and sign in with your Claude account, or pick another engine in Settings." };
  }
  if (!claude.signedIn) {
    return { code: "engine_unavailable", message: "Claude Code on this computer is signed out. Open a terminal, run “claude”, sign in with your Claude account, then try again." };
  }
  return createClaudeCliLlm({ model: claudeModel(req), bin: claude.bin });
}

/** The user's ChatGPT plan, through Codex on this computer. Only a model from Codex's own list is ever asked for. */
async function gptLlm(req: Request): Promise<Llm | ApiErrorBody> {
  const codex = await chatgptPlanState();
  if (!codex.installed || !codex.bin) {
    return { code: "engine_unavailable", message: "Codex was not found on this computer. Install it with “npm install -g @openai/codex” and sign in with your ChatGPT account, or pick another engine in Settings." };
  }
  if (!codex.signedIn) {
    return { code: "engine_unavailable", message: "Codex on this computer is not signed in with ChatGPT. In Settings, choose Sign in with ChatGPT, then try again." };
  }
  const asked = req.headers.get(HEADER_GPT_MODEL)?.trim();
  if (asked && !codex.models.some((m) => m.id === asked)) {
    return { code: "engine_unavailable", message: `Your ChatGPT plan does not offer the model “${asked.slice(0, 80)}”. Pick another model in Settings.` };
  }
  return createCodexCliLlm({ model: asked || null, bin: codex.bin });
}

/** The user's Google account, through Gemini on this computer. The model is Gemini's own default unless the server names one. */
async function geminiLlm(): Promise<Llm | ApiErrorBody> {
  const gemini = await geminiPlanState();
  if (!gemini.installed || !gemini.bin) {
    return { code: "engine_unavailable", message: "Gemini was not found on this computer. Install it with “npm install -g @google/gemini-cli” and sign in with your Google account, or pick another engine in Settings." };
  }
  if (!gemini.signedIn) {
    return { code: "engine_unavailable", message: "Gemini on this computer is not signed in with Google. In Settings, choose Sign in with Google, then try again." };
  }
  const named = process.env.APPLICABLE_GEMINI_MODEL?.trim();
  return createGeminiCliLlm({ model: named && /^[\w.:-]{1,80}$/.test(named) ? named : null, bin: gemini.bin });
}

/** A model on this computer, through Ollama. Only an installed model is ever asked for. */
async function localLlm(req: Request): Promise<Llm | ApiErrorBody> {
  const ollama = await ollamaState();
  if (!ollama.running) {
    return { code: "engine_unavailable", message: "Ollama is not running on this computer. Start Ollama, then try again, or pick another engine in Settings." };
  }
  const asked = req.headers.get(HEADER_LOCAL_MODEL)?.trim();
  const model = (asked ? ollama.models.find((m) => m.name === asked) : undefined) ?? (asked ? null : defaultLocalModel(ollama.models));
  if (!model) {
    return {
      code: "engine_unavailable",
      message: asked
        ? `The local model “${asked.slice(0, 80)}” is not installed in Ollama. Pick an installed model in Settings.`
        : "Ollama has no model installed yet. Settings shows how to add one.",
    };
  }
  const maxWindow = Number(process.env.APPLICABLE_LOCAL_MAX_CONTEXT);
  return createOllamaLlm({
    model: model.name,
    vision: model.vision,
    thinking: model.thinking,
    baseUrl: ollama.baseUrl,
    contextLength: model.contextLength ?? undefined,
    maxWindow: Number.isFinite(maxWindow) && maxWindow >= 8192 ? maxWindow : undefined,
  });
}

/**
 * The engine for this request. Settings names one, or "auto": the Claude plan
 * of this computer, else its ChatGPT plan, else its Google account (Gemini),
 * else an API key (the user's, then the server's), else a local model. Away
 * from the user's own computer only the API key exists.
 */
export async function resolveLlm(req: Request): Promise<Llm | ApiErrorBody> {
  const asked = req.headers.get(HEADER_ENGINE)?.trim().toLowerCase();
  const choice: EngineChoice = ENGINE_CHOICES.find((c) => c === asked) ?? "auto";
  const hasKey = !!(req.headers.get(HEADER_API_KEY)?.trim() || process.env.ANTHROPIC_API_KEY?.trim());
  if (choice === "api") return apiLlm(req);
  if (!localEnginesAllowed(req)) return choice === "auto" ? apiLlm(req) : NOT_THIS_COMPUTER;
  if (choice === "claude-plan") return planLlm(req);
  if (choice === "chatgpt-plan") return gptLlm(req);
  if (choice === "gemini-plan") return geminiLlm();
  if (choice === "local") return localLlm(req);
  if ((await claudePlanState()).signedIn) return planLlm(req);
  if ((await chatgptPlanState()).signedIn) return gptLlm(req);
  if ((await geminiPlanState()).signedIn) return geminiLlm();
  if (hasKey) return apiLlm(req);
  const ollama = await ollamaState();
  if (ollama.running && ollama.models.length) return localLlm(req);
  return { code: "no_api_key", message: "No AI engine is ready yet. Open Settings to use your Claude or ChatGPT plan, your Google account, an API key or a local model." };
}

/** What the browser is told about how this server can reach a model. */
export async function statusFor(req: Request): Promise<StatusResponse> {
  const body: StatusResponse = {
    serverKey: !!process.env.ANTHROPIC_API_KEY?.trim(),
    accessCodeRequired: accessCodeRequired(),
    defaultModel: defaultModel(),
  };
  // What this computer has installed is told only to this computer's own page
  // (and, where an access code is set, only with the code).
  if (localEnginesAllowed(req) && !checkAccess(req)) body.local = localEnginesStatus(...(await Promise.all([claudePlanState(), ollamaState(), chatgptPlanState(), geminiPlanState()])));
  return body;
}

/** The route's own limit, or the engine's when it needs longer (still capped by the host, see below). */
export function engineSeconds(llm: Pick<Llm, "timeBudgetSec">, routeSeconds: number): number {
  return Math.max(routeSeconds, llm.timeBudgetSec ?? 0);
}

/**
 * Messages that replace the general ones for a route whose input they do not
 * fit, by error code. For example, a cut-off answer generally says to shorten
 * the job description or the profile, which is no help when importing a CV.
 */
export type ErrorWording = Partial<Record<ApiErrorBody["code"], string>>;

const STREAM_HEADERS = {
  "Content-Type": "application/x-ndjson; charset=utf-8",
  "Cache-Control": "no-store, no-transform",
  "X-Accel-Buffering": "no",
};

/**
 * The route's time, capped by the host's own request limit when the
 * deployment sets one in APP_MAX_DURATION_SECONDS (set automatically
 * in Netlify builds, see next.config.ts). Some hosts stop every
 * request after a fixed time (Netlify Functions: 60 s) whatever the route's
 * maxDuration says; planning within that limit lets optional steps be skipped
 * and a late answer end with a clear message instead of a cut connection.
 */
export function hostLimitedSeconds(routeSeconds: number, env?: Record<string, string | undefined>): number {
  // Read as written so the build can fill in the value (next.config.ts env).
  const host = Number(env ? env.APP_MAX_DURATION_SECONDS : process.env.APP_MAX_DURATION_SECONDS);
  return Number.isFinite(host) && host > 0 ? Math.min(routeSeconds, host) : routeSeconds;
}

/**
 * Runs a long task and streams newline-delimited JSON events: progress
 * messages while it works, then one result or one error. A heartbeat keeps
 * proxies from closing a quiet connection.
 */
export function ndjsonStream<T>(
  req: Request,
  run: (ctx: Pick<StepContext, "signal" | "progress" | "deadline">) => Promise<T>,
  /** The route's maxDuration in seconds: the work is planned to finish well inside it. */
  maxDurationSec = 300,
  wording: ErrorWording = {},
): Response {
  const encoder = new TextEncoder();
  const seconds = hostLimitedSeconds(maxDurationSec);
  // Leave room for the host's own overhead and for sending the result.
  const deadline = Date.now() + seconds * 1000 - Math.min(20_000, seconds * 100);
  const abort = new AbortController();
  const onAbort = () => abort.abort();
  req.signal.addEventListener("abort", onAbort);
  let heartbeat: ReturnType<typeof setInterval> | undefined;

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let open = true;
      const send = (event: StreamEvent<T>) => {
        if (!open) return;
        try {
          controller.enqueue(encoder.encode(JSON.stringify(event) + "\n"));
        } catch {
          open = false;
        }
      };
      heartbeat = setInterval(() => send({ type: "progress", stage: "heartbeat", message: "" }), 10_000);
      try {
        const data = await run({ signal: abort.signal, deadline, progress: (stage, message) => send({ type: "progress", stage, message }) });
        send({ type: "result", data });
      } catch (err) {
        if (!abort.signal.aborted) {
          const body = toErrorBody(err);
          if (body.code === "internal") console.error("[api] step failed:", err);
          send({ type: "error", code: body.code, message: wording[body.code] ?? body.message });
        }
      } finally {
        clearInterval(heartbeat);
        req.signal.removeEventListener("abort", onAbort);
        open = false;
        try {
          controller.close();
        } catch {
          /* already closed by the client */
        }
      }
    },
    cancel() {
      clearInterval(heartbeat);
      abort.abort();
    },
  });
  return new Response(stream, { headers: STREAM_HEADERS });
}

export const BAD_REQUEST: ApiErrorBody = { code: "bad_request", message: "The request was incomplete. Reload the page and try again." };

export interface StreamRouteOptions {
  /** The route's maxDuration in seconds. */
  maxDurationSec?: number;
  /**
   * Largest JSON body accepted. The default fits a full profile and job
   * analysis with their source texts (the photo is never sent).
   */
  maxBodyBytes?: number;
  /** Messages for this route's input, in place of the general ones. */
  wording?: ErrorWording;
}

/** Refusal for a JSON body over the route's limit. */
export const BODY_TOO_LARGE = "This request is too large to send. Shorten the text and try again.";

/** A POST handler: access check, key, size-limited JSON body validation, then a streamed run. */
export function streamRoute<I, O>(
  schema: z.ZodType<I>,
  run: (ctx: StepContext, input: I) => Promise<O>,
  { maxDurationSec = 300, maxBodyBytes = 8 * MB, wording }: StreamRouteOptions = {},
) {
  return async function POST(req: Request): Promise<Response> {
    const denied = checkAccess(req);
    if (denied) return jsonError(denied);
    const llm = await resolveLlm(req);
    if ("code" in llm) return jsonError(llm);
    let body: unknown;
    try {
      body = await readJsonBody(req, maxBodyBytes, BODY_TOO_LARGE);
    } catch (err) {
      return jsonError(err instanceof RequestError ? err.body : BAD_REQUEST);
    }
    const parsed = schema.safeParse(body);
    if (!parsed.success) return jsonError(BAD_REQUEST);
    return ndjsonStream(req, (s) => run({ llm, ...s }, parsed.data), engineSeconds(llm, maxDurationSec), wording);
  };
}
