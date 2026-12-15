import { beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { capLists, createOllamaLlm, forgetWindows } from "./ollama";

const schema = z.object({ answer: z.string(), score: z.number() });
const GOOD = JSON.stringify({ answer: "yes", score: 3 });

interface Sent {
  url: string;
  body: {
    model: string;
    stream: boolean;
    truncate: boolean;
    think?: boolean;
    format: { type: string; required: string[] };
    messages: Array<{ role: string; content: string; images?: string[] }>;
    options: { num_ctx: number; num_predict: number; temperature: number };
  };
}

type Reply = { status?: number; error?: string; content?: string; done?: Record<string, unknown> | false } | "refused";

/** A stand-in for Ollama's chat endpoint, answering each request in turn with the given replies. */
function ollama(replies: Reply[]) {
  const sent: Sent[] = [];
  const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
    sent.push({ url: String(url), body: JSON.parse(String(init?.body)) as Sent["body"] });
    const reply = replies[Math.min(sent.length - 1, replies.length - 1)];
    if (reply === "refused") throw new TypeError("fetch failed");
    if (reply.error) return new Response(JSON.stringify({ error: reply.error }), { status: reply.status ?? 400 });
    const text = reply.content ?? GOOD;
    const lines = [
      { message: { role: "assistant", content: text.slice(0, 9) }, done: false },
      { message: { role: "assistant", content: text.slice(9) }, done: false },
      ...(reply.done === false ? [] : [{ message: { role: "assistant", content: "" }, done: true, done_reason: "stop", prompt_eval_count: 900, eval_count: 20, ...reply.done }]),
    ];
    return new Response(lines.map((l) => JSON.stringify(l) + "\n").join(""), { status: 200 });
  }) as typeof fetch;
  return { fetchImpl, sent };
}

const make = (fake: ReturnType<typeof ollama>, extra: Partial<Parameters<typeof createOllamaLlm>[0]> = {}) =>
  createOllamaLlm({ model: "qwen3:14b", vision: false, fetch: fake.fetchImpl, ...extra });
const ask = (llm: ReturnType<typeof make>, extra: Partial<Parameters<typeof llm.generate>[0]> = {}) =>
  llm.generate({ step: "t", system: "You are careful.", user: [{ type: "text", text: "POSTING" }], schema, ...extra });

beforeEach(() => forgetWindows());

describe("the local engine", () => {
  it("asks Ollama for the answer in the given shape and reads the streamed pieces", async () => {
    const fake = ollama([{}]);
    const llm = make(fake);
    await expect(ask(llm)).resolves.toEqual({ answer: "yes", score: 3 });
    expect(llm).toMatchObject({ engine: "local", model: "qwen3:14b", reads: { pdf: false, image: false }, timeBudgetSec: 3600 });
    const { url, body } = fake.sent[0];
    expect(url).toBe("http://127.0.0.1:11434/api/chat");
    expect(body).toMatchObject({ model: "qwen3:14b", stream: true, truncate: false });
    expect(body.format).toMatchObject({ type: "object", required: ["answer", "score"] });
    expect(body.messages.map((m) => m.role)).toEqual(["system", "user"]);
    expect(body.messages[1].content).toBe("POSTING");
    expect(body.options.num_ctx).toBe(16384);
    expect(body.think).toBeUndefined();
  });

  it("never lets Ollama cut a long prompt: it grows the window once, then says the text is too long", async () => {
    const grows = ollama([{ status: 400, error: "request (20000 tokens) exceeds the available context size (16384 tokens), try increasing it" }, {}]);
    await expect(ask(make(grows))).resolves.toEqual({ answer: "yes", score: 3 });
    expect(grows.sent.map((s) => s.body.options.num_ctx)).toEqual([16384, 32768]);
    // The larger window is kept for the next call, so the model is not reloaded.
    await ask(make(grows));
    expect(grows.sent[2].body.options.num_ctx).toBe(32768);

    forgetWindows();
    const tooLong = ollama([{ status: 400, error: "request (90000 tokens) exceeds the available context size (16384 tokens), try increasing it" }]);
    await expect(ask(make(tooLong))).rejects.toMatchObject({ code: "too_large", message: expect.stringContaining("too long for the local model") });
    expect(tooLong.sent).toHaveLength(1);
  });

  it("treats a prompt that filled the whole window as cut, for an Ollama that cuts anyway", async () => {
    const fake = ollama([{ done: { prompt_eval_count: 16384 } }]);
    await expect(ask(make(fake))).rejects.toMatchObject({ code: "too_large" });
  });

  it("sizes the window to a long prompt up front, within the model's own limit", async () => {
    const long = "word ".repeat(12_000); // about 20,000 tokens by the rough count
    const fake = ollama([{}]);
    await ask(make(fake), { user: [{ type: "text", text: long }] });
    expect(fake.sent[0].body.options.num_ctx).toBe(32768);
    forgetWindows();
    const small = ollama([{}]);
    await ask(make(small, { contextLength: 8192 }), { user: [{ type: "text", text: long }] });
    expect(small.sent[0].body.options.num_ctx).toBe(8192);
  });

  it("reports a cut-off answer, an unreadable one and one in the wrong shape", async () => {
    await expect(ask(make(ollama([{ content: GOOD.slice(0, 12), done: { done_reason: "length" } }])))).rejects.toMatchObject({ code: "truncated" });
    await expect(ask(make(ollama([{ content: "not json" }])))).rejects.toMatchObject({ code: "internal", message: "The AI returned an answer that could not be read. Please try again." });
    await expect(ask(make(ollama([{ content: '{"answer":1}' }])))).rejects.toMatchObject({ code: "internal", message: "The AI returned an answer in an unexpected shape. Please try again." });
    await expect(ask(make(ollama([{ done: false }])))).rejects.toMatchObject({ code: "overloaded" });
  });

  it("says so when Ollama is not running, the model is missing or memory runs out", async () => {
    await expect(ask(make(ollama(["refused"])))).rejects.toMatchObject({ code: "engine_unavailable", message: "Ollama is not running on this computer. Start Ollama, then try again." });
    await expect(ask(make(ollama([{ status: 404, error: "model 'qwen3:14b' not found" }])))).rejects.toMatchObject({ code: "engine_unavailable", message: expect.stringContaining("is not installed") });
    await expect(ask(make(ollama([{ status: 500, error: "model requires more system memory (9.8 GiB) than is available (4.1 GiB)" }])))).rejects.toMatchObject({
      code: "engine_unavailable",
      message: expect.stringContaining("enough free memory"),
    });
  });

  it("sends an image only to a model that can see, and never a PDF", async () => {
    const image = { type: "image" as const, mediaType: "image/png" as const, base64: "UE5H" };
    await expect(ask(make(ollama([{}])), { user: [image] })).rejects.toMatchObject({ code: "unsupported_file" });
    const seeing = ollama([{}]);
    await ask(make(seeing, { vision: true, thinking: true }), { user: [image, { type: "text", text: "Describe" }] });
    expect(seeing.sent[0].body.messages[1]).toMatchObject({ content: "Describe", images: ["UE5H"] });
    expect(seeing.sent[0].body.think).toBe(false);
    const none = ollama([{}]);
    await expect(ask(make(none, { vision: true }), { user: [{ type: "pdf", base64: "UERG" }] })).rejects.toMatchObject({ code: "unsupported_file" });
    expect(none.sent).toHaveLength(0);
  });

  it("caps every list in the answer shape, so a model cannot write one without end", async () => {
    const nested = z.object({ keywords: z.array(z.object({ term: z.string(), variants: z.array(z.string()) })) });
    const fake = ollama([{ content: '{"keywords":[]}' }]);
    await make(fake).generate({ step: "t", system: "s", user: [{ type: "text", text: "u" }], schema: nested });
    const format = fake.sent[0].body.format as unknown as { properties: { keywords: { maxItems: number; items: { properties: { variants: { maxItems: number } } } } } };
    expect(format.properties.keywords.maxItems).toBe(40);
    expect(format.properties.keywords.items.properties.variants.maxItems).toBe(40);
    // A cap that is already there is kept.
    expect(capLists({ type: "array", maxItems: 3, items: { type: "string" } })).toEqual({ type: "array", maxItems: 3, items: { type: "string" } });
  });

  it("stops at the time limit", async () => {
    const never = (async (_url: string | URL | Request, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError"))))) as typeof fetch;
    const llm = createOllamaLlm({ model: "qwen3:14b", vision: false, fetch: never });
    await expect(ask(llm, { timeoutMs: 20 })).rejects.toMatchObject({ code: "timeout" });
  });
});
