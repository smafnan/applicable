/** Server-side request plumbing shared by the AI routes. */
import type { z } from "zod";
import { HEADER_API_KEY, HEADER_MODEL, type ApiErrorBody, type StreamEvent } from "@/lib/api-types";
import { createAnthropicLlm, toErrorBody, type Llm } from "@/lib/ai/llm";
import type { StepContext } from "@/lib/ai/pipeline";
import { AI_MODELS, DEFAULT_AI_MODEL } from "@/lib/types";
import { checkAccess, jsonError } from "./access";
import { MB, readJsonBody, RequestError } from "./body";

const isModel = (id: string | null | undefined): id is string => !!id && AI_MODELS.some((m) => m.id === id);

export function defaultModel(): string {
  const env = process.env.APPLICABLE_MODEL?.trim();
  return isModel(env) ? env : DEFAULT_AI_MODEL;
}

/** The user's own key (sent per request, never stored) wins over the server's. */
export function resolveLlm(req: Request): Llm | ApiErrorBody {
  const own = req.headers.get(HEADER_API_KEY)?.trim();
  const apiKey = own || process.env.ANTHROPIC_API_KEY?.trim();
  if (!apiKey) {
    return { code: "no_api_key", message: "No Claude API key is set. Add your key in Settings to start generating." };
  }
  if (/\s/.test(apiKey) || apiKey.length < 20) {
    return { code: "invalid_api_key", message: "That does not look like a Claude API key. Check it in Settings." };
  }
  const asked = req.headers.get(HEADER_MODEL)?.trim();
  return createAnthropicLlm({ apiKey, model: isModel(asked) ? asked : defaultModel(), keySource: own ? "user" : "server" });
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
    const llm = resolveLlm(req);
    if ("code" in llm) return jsonError(llm);
    let body: unknown;
    try {
      body = await readJsonBody(req, maxBodyBytes, BODY_TOO_LARGE);
    } catch (err) {
      return jsonError(err instanceof RequestError ? err.body : BAD_REQUEST);
    }
    const parsed = schema.safeParse(body);
    if (!parsed.success) return jsonError(BAD_REQUEST);
    return ndjsonStream(req, (s) => run({ llm, ...s }, parsed.data), maxDurationSec, wording);
  };
}
