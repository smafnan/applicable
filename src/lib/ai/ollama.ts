/**
 * The "local" engine: a model that runs on this computer through Ollama.
 * No account, no key, nothing leaves the machine.
 *
 * Ollama keeps the answer to the JSON shape it is given (`format`). Two of its
 * defaults would quietly spoil a long CV: a prompt longer than the context
 * window is cut without any notice, and the window is small unless asked for.
 * So every call asks Ollama to refuse rather than cut (`truncate: false`),
 * and sizes the window to the prompt, growing it once when Ollama says the
 * prompt did not fit.
 */
import { z } from "zod";
import { AiError, CUT_OFF, TOO_SLOW, tryParse, UNREADABLE, WRONG_SHAPE, type Llm, type LlmRequest } from "./llm";

export const OLLAMA_DEFAULT_URL = "http://127.0.0.1:11434";

const NOT_RUNNING = "Ollama is not running on this computer. Start Ollama, then try again.";
const TOO_LONG_LOCAL =
  "This is too long for the local model to read in one go. Shorten the job description or your profile, or switch to Claude in Settings.";

/** Context window sizes asked for, smallest first: few sizes, so the model is rarely reloaded. */
const WINDOWS = [8192, 16384, 32768, 65536, 131072];

/** Longest answer asked of a local model (tokens): a full tailored CV fits well inside. */
const MAX_ANSWER_TOKENS = 8192;

/**
 * A small model can keep adding to a list without end (the same keyword, again
 * and again) until the answer is cut off. Ollama holds the answer to the
 * shape it is given, so a cap on every list makes it stop and close the list.
 */
const MAX_LIST_ITEMS = 40;

export function capLists(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(capLists);
  if (!node || typeof node !== "object") return node;
  const out: Record<string, unknown> = Object.fromEntries(Object.entries(node).map(([key, value]) => [key, capLists(value)]));
  if (out.type === "array" && out.maxItems === undefined) out.maxItems = MAX_LIST_ITEMS;
  return out;
}

/**
 * The largest window used so far per model. Ollama reloads a model when the
 * window changes, which takes many seconds, so later calls keep the size.
 */
const windowInUse = new Map<string, number>();

/** For tests. */
export function forgetWindows(): void {
  windowInUse.clear();
}

function windowFor(tokens: number, cap: number): number | null {
  const fit = WINDOWS.find((w) => w >= tokens && w <= cap);
  if (fit) return fit;
  return tokens <= cap ? cap : null;
}

export interface OllamaOptions {
  model: string;
  /** The model reads images. */
  vision: boolean;
  /** The model can think before answering; switched off, as the answer shape does the work. */
  thinking?: boolean;
  baseUrl?: string;
  /** The model's own context length, when known. */
  contextLength?: number;
  /** Largest window to ask for, to stay within the computer's memory. */
  maxWindow?: number;
  fetch?: typeof fetch;
}

interface ChatLine {
  message?: { content?: string };
  done?: boolean;
  done_reason?: string;
  prompt_eval_count?: number;
  eval_count?: number;
  error?: string;
}

/** "request (9037 tokens) exceeds the available context size (2048 tokens)" → 9037. */
function tokensOver(message: string): number | null {
  const m = /\((\d+)\s+tokens?\)\s+exceeds/i.exec(message);
  return m ? Number(m[1]) : /exceeds the available context|context (size|length|window)/i.test(message) ? 0 : null;
}

export function createOllamaLlm(opts: OllamaOptions): Llm {
  const doFetch = opts.fetch ?? fetch;
  const base = (opts.baseUrl ?? OLLAMA_DEFAULT_URL).replace(/\/+$/, "");
  const cap = Math.max(WINDOWS[0], Math.min(opts.contextLength ?? 32768, opts.maxWindow ?? 32768));

  return {
    model: opts.model,
    engine: "local",
    reads: { pdf: false, image: opts.vision },
    // A model on a laptop writes a few words a second: a full application takes minutes.
    timeBudgetSec: 3600,
    async generate<T>(req: LlmRequest<T>): Promise<T> {
      if (req.user.some((b) => b.type === "pdf")) {
        throw new AiError("unsupported_file", "The local model cannot read PDF pages as images. Upload a PDF with selectable text or a Word file, or switch to Claude in Settings.");
      }
      const images = req.user.flatMap((b) => (b.type === "image" ? [b.base64] : []));
      if (images.length && !opts.vision) {
        throw new AiError("unsupported_file", "This local model cannot read images. Pick a model that can in Settings, or switch to Claude.");
      }
      const text = req.user.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("\n\n");
      const { $schema: _draft, ...format } = capLists(z.toJSONSchema(req.schema)) as Record<string, unknown>;

      const limit = req.timeoutMs ? AbortSignal.timeout(req.timeoutMs) : undefined;
      const signal = limit && req.signal ? AbortSignal.any([req.signal, limit]) : (limit ?? req.signal);

      const answer = Math.min(req.maxTokens ?? MAX_ANSWER_TOKENS, MAX_ANSWER_TOKENS);
      // A rough first size (about three characters a token); Ollama's own count corrects it below.
      const estimate = Math.ceil((req.system.length + text.length + JSON.stringify(format).length) / 3) + images.length * 1600 + 256;
      let window = Math.max(windowFor(estimate + answer, cap) ?? cap, windowInUse.get(opts.model) ?? 0);

      const call = async (numCtx: number): Promise<{ content: string; last: ChatLine } | { over: number }> => {
        let res: Response;
        try {
          res = await doFetch(`${base}/api/chat`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            signal,
            body: JSON.stringify({
              model: opts.model,
              stream: true,
              format,
              truncate: false,
              keep_alive: "5m",
              ...(opts.thinking ? { think: false } : {}),
              messages: [
                { role: "system", content: req.system },
                { role: "user", content: text, ...(images.length ? { images } : {}) },
              ],
              options: { temperature: 0.2, num_ctx: numCtx, num_predict: Math.min(answer, Math.max(1024, numCtx - 1024)) },
            }),
          });
        } catch (err) {
          if (signal?.aborted) throw err;
          throw new AiError("engine_unavailable", NOT_RUNNING, { cause: err });
        }
        if (!res.ok) {
          const detail = await res.text().catch(() => "");
          let message = detail;
          try {
            message = (JSON.parse(detail) as { error?: string }).error ?? detail;
          } catch {
            /* plain text */
          }
          const over = tokensOver(message);
          if (over !== null) return { over };
          if (res.status === 404 || /not found/i.test(message)) {
            throw new AiError("engine_unavailable", `The local model “${opts.model}” is not installed in Ollama. Pick another model in Settings.`, { cause: new Error(message) });
          }
          if (/memory|vram|allocat/i.test(message)) {
            throw new AiError("engine_unavailable", `This computer does not have enough free memory to run “${opts.model}”. Close other programs or pick a smaller model in Settings.`, { cause: new Error(message) });
          }
          throw new AiError("internal", "The local model failed to answer. Please try again.", { cause: new Error(`${res.status} ${message}`.slice(0, 2000)) });
        }
        if (!res.body) throw new AiError("internal", UNREADABLE);
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        let content = "";
        let last: ChatLine = {};
        const take = (line: string) => {
          if (!line.trim()) return;
          let part: ChatLine;
          try {
            part = JSON.parse(line) as ChatLine;
          } catch {
            return;
          }
          if (part.error) throw new AiError("internal", "The local model stopped before finishing its answer. Please try again.", { cause: new Error(part.error) });
          content += part.message?.content ?? "";
          if (part.done) last = part;
        };
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          let nl: number;
          while ((nl = buffer.indexOf("\n")) >= 0) {
            take(buffer.slice(0, nl));
            buffer = buffer.slice(nl + 1);
          }
        }
        take(buffer + decoder.decode());
        return { content, last };
      };

      try {
        let result = await call(window);
        if ("over" in result) {
          // Ollama counted the prompt: ask for the window that holds it and the answer.
          const needed = result.over ? result.over + answer : window * 2;
          const bigger = windowFor(needed, cap) ?? (result.over && result.over + 2048 <= cap ? cap : null);
          if (!bigger || bigger <= window) throw new AiError("too_large", TOO_LONG_LOCAL);
          window = bigger;
          result = await call(window);
          if ("over" in result) throw new AiError("too_large", TOO_LONG_LOCAL);
        }
        windowInUse.set(opts.model, Math.max(window, windowInUse.get(opts.model) ?? 0));
        const { content, last } = result;
        // An older Ollama ignores `truncate: false`: a prompt that fills the window was cut.
        if ((last.prompt_eval_count ?? 0) >= window - 8) throw new AiError("too_large", TOO_LONG_LOCAL);
        if (last.done_reason === "length") throw new AiError("truncated", CUT_OFF);
        if (!last.done) throw new AiError("overloaded", "The local model stopped before finishing its answer. Please try again.");
        const parsed = tryParse(content, req.schema);
        if (parsed.ok) return parsed.value;
        const unreadable = parsed.error instanceof SyntaxError || (parsed.error instanceof Error && parsed.error.message === "empty answer");
        throw new AiError("internal", unreadable ? UNREADABLE : WRONG_SHAPE, { cause: parsed.error });
      } catch (err) {
        if (limit?.aborted && !req.signal?.aborted) throw new AiError("timeout", TOO_SLOW, { cause: err });
        throw err;
      }
    },
  };
}
