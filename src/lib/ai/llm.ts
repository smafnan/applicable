/**
 * The one place that talks to the Claude API. Everything else depends on the
 * small `Llm` interface, so the pipeline can be tested with a fake.
 */
import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import type { z } from "zod";
import type { ApiErrorBody, ApiErrorCode } from "@/lib/api-types";

export type Effort = "low" | "medium" | "high" | "xhigh" | "max";

export type UserBlock =
  | { type: "text"; text: string }
  | { type: "pdf"; base64: string }
  | { type: "image"; mediaType: "image/png" | "image/jpeg" | "image/webp"; base64: string };

export interface LlmRequest<T> {
  /** Pipeline step name: used by test doubles and logs. */
  step: string;
  system: string;
  user: UserBlock[];
  schema: z.ZodType<T>;
  maxTokens?: number;
  effort?: Effort;
  signal?: AbortSignal;
  /** Upper bound for this call, retries included (ms). */
  timeoutMs?: number;
}

export interface Llm {
  readonly model: string;
  generate<T>(req: LlmRequest<T>): Promise<T>;
}

/** A failure with a message that is safe to show to the user. */
export class AiError extends Error {
  readonly code: ApiErrorCode;
  constructor(code: ApiErrorCode, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "AiError";
    this.code = code;
  }
  get body(): ApiErrorBody {
    return { code: this.code, message: this.message };
  }
}

const FALLBACK_BETA = "server-side-fallback-2026-07-01";

function toContent(blocks: UserBlock[]) {
  // Documents and images go before text, as the API recommends.
  const order = { pdf: 0, image: 0, text: 1 } as const;
  return [...blocks]
    .sort((a, b) => order[a.type] - order[b.type])
    .map((b) => {
      if (b.type === "text") return { type: "text" as const, text: b.text };
      if (b.type === "pdf") {
        return { type: "document" as const, source: { type: "base64" as const, media_type: "application/pdf" as const, data: b.base64 } };
      }
      return { type: "image" as const, source: { type: "base64" as const, media_type: b.mediaType, data: b.base64 } };
    });
}

/** The parts of a finished message this module reads. */
export interface FinishedMessage {
  stop_reason: string | null;
  content: Array<{ type: string; text?: string }>;
}

function tryParse<T>(text: string, schema: z.ZodType<T>): { ok: true; value: T } | { ok: false; error: unknown } {
  const trimmed = text.trim();
  if (!trimmed) return { ok: false, error: new Error("empty answer") };
  let value: unknown;
  try {
    value = JSON.parse(trimmed);
  } catch (error) {
    return { ok: false, error };
  }
  const checked = schema.safeParse(value);
  return checked.success ? { ok: true, value: checked.data } : { ok: false, error: checked.error };
}

/**
 * Reads a structured answer from a finished message. The stop reason is
 * checked first: a refusal or a cut-off answer is reported as such, never as
 * unreadable output. After a server-side fallback the text before the last
 * `fallback` block is either continued or restarted by the fallback model, so
 * both readings are tried.
 */
export function readStructuredMessage<T>(message: FinishedMessage, schema: z.ZodType<T>): T {
  if (message.stop_reason === "refusal") {
    throw new AiError("refused", "The AI declined this request. Check the pasted text for anything unusual and try again.");
  }
  if (message.stop_reason === "max_tokens" || message.stop_reason === "model_context_window_exceeded") {
    throw new AiError("truncated", "The response was cut off because the input is very long. Shorten the job description or your profile and try again.");
  }
  const texts = (blocks: FinishedMessage["content"]) => blocks.filter((b) => b.type === "text").map((b) => b.text ?? "").join("");
  const lastFallback = message.content.map((b) => b.type).lastIndexOf("fallback");
  const candidates = [texts(message.content)];
  if (lastFallback >= 0) candidates.push(texts(message.content.slice(lastFallback + 1)));
  let firstError: unknown;
  for (const text of candidates) {
    const result = tryParse(text, schema);
    if (result.ok) return result.value;
    firstError ??= result.error;
  }
  const shape = firstError instanceof SyntaxError || (firstError instanceof Error && firstError.message === "empty answer");
  throw new AiError(
    "internal",
    shape ? "The AI returned an answer that could not be read. Please try again." : "The AI returned an answer in an unexpected shape. Please try again.",
    { cause: firstError },
  );
}

const TOO_SLOW = "The AI took too long to answer. Please try again.";

export function createAnthropicLlm(opts: {
  apiKey: string;
  model: string;
  fetch?: typeof fetch;
  /** Whose key this is: the user's own (from Settings) or the one the app was deployed with. */
  keySource?: "user" | "server";
}): Llm {
  const client = new Anthropic({ apiKey: opts.apiKey, maxRetries: 2, timeout: 290_000, ...(opts.fetch ? { fetch: opts.fetch } : {}) });
  // If the model declines a request for policy reasons, let the API retry on its
  // default substitute model rather than failing the step.
  const useFallbacks = process.env.APPLICABLE_DISABLE_FALLBACKS !== "1" && !opts.model.includes("haiku");

  return {
    model: opts.model,
    async generate<T>(req: LlmRequest<T>): Promise<T> {
      // Only the schema goes to the API. Without the SDK's parse function the
      // stream helper does not parse (and throw) before the stop reason is read.
      const { type, schema } = zodOutputFormat(req.schema);
      const base = {
        model: opts.model,
        max_tokens: req.maxTokens ?? 32000,
        system: req.system,
        messages: [{ role: "user" as const, content: toContent(req.user) }],
        thinking: { type: "adaptive" as const },
        output_config: { effort: req.effort ?? "medium", format: { type, schema } },
      };
      // The SDK's own timeout covers each attempt only until the response
      // headers arrive. The time limit also has to cover retries and a stream
      // that stops sending halfway, so the whole call is aborted at the limit.
      const limit = req.timeoutMs ? AbortSignal.timeout(req.timeoutMs) : undefined;
      const signal = limit && req.signal ? AbortSignal.any([req.signal, limit]) : (limit ?? req.signal);
      const options = { signal, ...(req.timeoutMs ? { timeout: req.timeoutMs, maxRetries: req.timeoutMs < 120_000 ? 0 : 1 } : {}) };
      let message: FinishedMessage;
      try {
        if (useFallbacks) {
          const stream = client.beta.messages.stream({ ...base, betas: [FALLBACK_BETA], fallbacks: "default" }, options);
          message = (await stream.finalMessage()) as unknown as FinishedMessage;
        } else {
          const stream = client.messages.stream(base, options);
          message = (await stream.finalMessage()) as unknown as FinishedMessage;
        }
      } catch (err) {
        if (limit?.aborted && !req.signal?.aborted) throw new AiError("timeout", TOO_SLOW, { cause: err });
        if (opts.keySource === "server" && err instanceof Anthropic.AuthenticationError) {
          throw new AiError("invalid_api_key", "This app’s own Claude API key was rejected. Add your own key in Settings, or ask whoever runs this app to check its key.", { cause: err });
        }
        // A plain AnthropicError (not an API error) means the stream ended
        // without a complete message, e.g. the connection closed halfway.
        if (err instanceof Error && err.constructor === Anthropic.AnthropicError) {
          throw new AiError("overloaded", "The Claude API stopped before finishing its answer. Please try again.", { cause: err });
        }
        throw err;
      }
      return readStructuredMessage(message, req.schema);
    },
  };
}

/** Maps any thrown value to an error body that is safe to send to the browser. */
export function toErrorBody(err: unknown): ApiErrorBody {
  if (err && typeof err === "object" && "body" in err && err instanceof Error) {
    const body = (err as { body?: ApiErrorBody }).body;
    if (body && typeof body.code === "string" && typeof body.message === "string") return body;
  }
  if (err instanceof Anthropic.AuthenticationError) {
    return { code: "invalid_api_key", message: "The Claude API key was rejected. Check the key in Settings." };
  }
  if (err instanceof Anthropic.PermissionDeniedError) {
    return { code: "invalid_api_key", message: "This Claude API key is not allowed to use the selected model. Pick another model in Settings or check the key's permissions." };
  }
  if (err instanceof Anthropic.NotFoundError) {
    return { code: "bad_request", message: "The selected AI model is not available for this API key. Pick another model in Settings." };
  }
  if (err instanceof Anthropic.RateLimitError) {
    return { code: "rate_limited", message: "The Claude API rate limit was reached. Wait a minute and try again." };
  }
  if (err instanceof Anthropic.APIConnectionTimeoutError) {
    return { code: "timeout", message: TOO_SLOW };
  }
  if (err instanceof Anthropic.APIUserAbortError) {
    return { code: "timeout", message: "The request was cancelled." };
  }
  if (err instanceof Anthropic.APIConnectionError) {
    return { code: "overloaded", message: "Could not reach the Claude API. Check the connection and try again." };
  }
  if (err instanceof Anthropic.APIError) {
    const status = typeof err.status === "number" ? err.status : 0;
    const text = String(err.message ?? "").toLowerCase();
    if (status === 413 || text.includes("too long") || text.includes("too large")) {
      return { code: "too_large", message: "The input is too long for the AI model. Shorten the job description or your profile and try again." };
    }
    // An error sent inside a stream has no HTTP status; its type says what happened.
    if (status >= 500 || err.type === "overloaded_error" || err.type === "api_error") {
      return { code: "overloaded", message: "The Claude API is busy right now. Please try again in a moment." };
    }
    if (err.type === "rate_limit_error") {
      return { code: "rate_limited", message: "The Claude API rate limit was reached. Wait a minute and try again." };
    }
    if (text.includes("credit balance") || text.includes("billing")) {
      return { code: "invalid_api_key", message: "The Claude API account for this key has no credit. Add credit in the Claude Console or use another key." };
    }
    return { code: "internal", message: "The AI request failed. Please try again." };
  }
  return { code: "internal", message: "Something went wrong. Please try again." };
}
