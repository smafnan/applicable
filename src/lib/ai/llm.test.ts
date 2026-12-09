import { describe, expect, it } from "vitest";
import { z } from "zod";
import { AiError, createAnthropicLlm, readStructuredMessage, toErrorBody } from "./llm";

const schema = z.object({ answer: z.string(), score: z.number() });
const GOOD = JSON.stringify({ answer: "yes", score: 3 });

type Block = { type: "text"; text: string } | { type: "fallback" };

/** A Messages API stream as server-sent events. */
function sse(blocks: Block[], stopReason: string): string {
  const events: Array<[string, unknown]> = [
    [
      "message_start",
      {
        type: "message_start",
        message: { id: "msg_1", type: "message", role: "assistant", model: "claude-opus-5-5", content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 1 } },
      },
    ],
  ];
  blocks.forEach((b, index) => {
    if (b.type === "fallback") {
      events.push([
        "content_block_start",
        { type: "content_block_start", index, content_block: { type: "fallback", from: { model: "claude-opus-5-5" }, to: { model: "claude-opus-4-8" }, trigger: { type: "refusal" } } },
      ]);
    } else {
      events.push(["content_block_start", { type: "content_block_start", index, content_block: { type: "text", text: "" } }]);
      for (let i = 0; i < b.text.length; i += 7) {
        events.push(["content_block_delta", { type: "content_block_delta", index, delta: { type: "text_delta", text: b.text.slice(i, i + 7) } }]);
      }
    }
    events.push(["content_block_stop", { type: "content_block_stop", index }]);
  });
  events.push(["message_delta", { type: "message_delta", delta: { stop_reason: stopReason, stop_sequence: null }, usage: { output_tokens: 20 } }]);
  events.push(["message_stop", { type: "message_stop" }]);
  return events.map(([e, d]) => `event: ${e}\ndata: ${JSON.stringify(d)}\n\n`).join("");
}

function fakeFetch(body: string, sent: unknown[]) {
  return (async (_url: string | URL | Request, init?: RequestInit) => {
    sent.push(JSON.parse(String(init?.body)));
    return new Response(body, { status: 200, headers: { "content-type": "text/event-stream", "request-id": "req_1" } });
  }) as typeof fetch;
}

async function run(blocks: Block[], stopReason: string) {
  const sent: unknown[] = [];
  const llm = createAnthropicLlm({ apiKey: "sk-ant-test-key-0000000000", model: "claude-opus-5-5", fetch: fakeFetch(sse(blocks, stopReason), sent) });
  const call = llm.generate({ step: "t", system: "s", user: [{ type: "text", text: "u" }], schema });
  return { call, sent };
}

describe("createAnthropicLlm", () => {
  it("reads a normal structured answer and sends the schema without a parser", async () => {
    const { call, sent } = await run([{ type: "text", text: GOOD }], "end_turn");
    await expect(call).resolves.toEqual({ answer: "yes", score: 3 });
    const body = sent[0] as { output_config: { format: { type: string; schema: { type: string } } }; thinking: unknown; fallbacks: unknown; max_tokens: number; stream: boolean };
    expect(body.output_config.format.type).toBe("json_schema");
    expect(body.output_config.format.schema.type).toBe("object");
    expect(body.thinking).toEqual({ type: "adaptive" });
    expect(body.fallbacks).toBe("default");
    expect(body.stream).toBe(true);
    expect(body.max_tokens).toBeGreaterThanOrEqual(32000);
  });

  it("reports a cut-off answer as truncated, not as unreadable", async () => {
    const { call } = await run([{ type: "text", text: GOOD.slice(0, 12) }], "max_tokens");
    await expect(call).rejects.toMatchObject({ code: "truncated" });
  });

  it("reports a refusal with partial text as refused", async () => {
    const { call } = await run([{ type: "text", text: "I can't help with" }], "refusal");
    await expect(call).rejects.toMatchObject({ code: "refused" });
  });

  it("keeps an answer that a fallback model continued mid-stream", async () => {
    const { call } = await run([{ type: "text", text: GOOD.slice(0, 10) }, { type: "fallback" }, { type: "text", text: GOOD.slice(10) }], "end_turn");
    await expect(call).resolves.toEqual({ answer: "yes", score: 3 });
  });

  it("keeps an answer that a fallback model restarted", async () => {
    const { call } = await run([{ type: "text", text: '{"answer": "ye' }, { type: "fallback" }, { type: "text", text: GOOD }], "end_turn");
    await expect(call).resolves.toEqual({ answer: "yes", score: 3 });
  });
});

/** The start of a streamed answer: message_start and a few characters of text. */
const STREAM_START = sse([{ type: "text", text: GOOD.slice(0, 10) }], "end_turn").split("event: content_block_stop")[0];

function call(fetchImpl: typeof fetch, extra: { keySource?: "user" | "server"; minRetryMs?: number } = {}, timeoutMs?: number, signal?: AbortSignal) {
  const llm = createAnthropicLlm({ apiKey: "sk-ant-test-key-0000000000", model: "claude-opus-5-5", fetch: fetchImpl, ...extra });
  return llm.generate({ step: "t", system: "s", user: [{ type: "text", text: "u" }], schema, timeoutMs, signal });
}

const SSE_HEADERS = { "content-type": "text/event-stream", "request-id": "req_1" };

/**
 * An answer whose connection drops `afterMs` after the response headers and the
 * start of the text, the way Node's fetch reports a closed socket (TypeError
 * "terminated"). The hooks run just before and just after the drop.
 */
function dropped(afterMs = 0, hooks: { before?: () => void; after?: () => void } = {}): () => Response {
  return () => {
    let pulls = 0;
    const body = new ReadableStream<Uint8Array>({
      async pull(controller) {
        if (pulls++ === 0) return controller.enqueue(new TextEncoder().encode(STREAM_START));
        await new Promise((resolve) => setTimeout(resolve, afterMs));
        hooks.before?.();
        controller.error(new TypeError("terminated"));
        hooks.after?.();
      },
    });
    return new Response(body, { status: 200, headers: SSE_HEADERS });
  };
}

/** An answer that sends its start and then nothing more until the request is aborted. */
const stallAfterStart = (init?: RequestInit) => {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(STREAM_START));
      init?.signal?.addEventListener("abort", () => controller.error(new DOMException("The operation was aborted.", "AbortError")));
    },
  });
  return new Response(body, { status: 200, headers: SSE_HEADERS });
};

/** Answers each request with the next entry (the last one repeats) and counts the requests. */
function answers(...replies: Array<string | ((init?: RequestInit) => Response)>) {
  const sent: unknown[] = [];
  const fetchImpl = (async (_url: string | URL | Request, init?: RequestInit) => {
    sent.push(JSON.parse(String(init?.body)));
    const reply = replies[Math.min(sent.length - 1, replies.length - 1)];
    return typeof reply === "function" ? reply(init) : new Response(reply, { status: 200, headers: SSE_HEADERS });
  }) as typeof fetch;
  return { fetchImpl, sent };
}

const COMPLETE = sse([{ type: "text", text: GOOD }], "end_turn");
const OVERLOADED_EVENT = STREAM_START + `event: error\ndata: ${JSON.stringify({ type: "error", error: { type: "overloaded_error", message: "Overloaded" } })}\n\n`;
const LOST = "The connection to the Claude API was lost while the answer was being written. Please try again.";

async function failure(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (err) {
    return err;
  }
  throw new Error("expected the call to fail");
}

describe("createAnthropicLlm failures", () => {
  it("reports an overloaded error sent inside the stream as busy", async () => {
    const body = STREAM_START + `event: error\ndata: ${JSON.stringify({ type: "error", error: { type: "overloaded_error", message: "Overloaded" } })}\n\n`;
    const err = await failure(call(fakeFetch(body, [])));
    expect(toErrorBody(err)).toEqual({ code: "overloaded", message: "The Claude API is busy right now. Please try again in a moment." });
    const limited = STREAM_START + `event: error\ndata: ${JSON.stringify({ type: "error", error: { type: "rate_limit_error", message: "Rate limited" } })}\n\n`;
    expect(toErrorBody(await failure(call(fakeFetch(limited, []))))).toMatchObject({ code: "rate_limited" });
  });

  it("reports a stream that ends before the answer is finished in plain words", async () => {
    const err = await failure(call(fakeFetch(STREAM_START, [])));
    const body = toErrorBody(err);
    expect(body.code).toBe("overloaded");
    expect(body.message).toBe("The Claude API stopped before finishing its answer. Please try again.");
  });

  it("ends a stream that stops sending at the call's time limit", async () => {
    const stalled = (async (_url: string | URL | Request, init?: RequestInit) => {
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode(STREAM_START));
          init?.signal?.addEventListener("abort", () => controller.error(new DOMException("The operation was aborted.", "AbortError")));
        },
      });
      return new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } });
    }) as typeof fetch;
    const started = Date.now();
    const err = await failure(call(stalled, {}, 300));
    expect(Date.now() - started).toBeLessThan(3_000);
    expect(toErrorBody(err)).toEqual({ code: "timeout", message: "The AI took too long to answer. Please try again." });
  });

  it("says when the app's own key was rejected, not the user's", async () => {
    const rejected = (async () =>
      new Response(JSON.stringify({ type: "error", error: { type: "authentication_error", message: "invalid x-api-key" } }), {
        status: 401,
        headers: { "content-type": "application/json" },
      })) as typeof fetch;
    expect(toErrorBody(await failure(call(rejected)))).toEqual({ code: "invalid_api_key", message: "The Claude API key was rejected. Check the key in Settings." });
    expect(toErrorBody(await failure(call(rejected, { keySource: "server" })))).toEqual({
      code: "invalid_api_key",
      message: "This app’s own Claude API key was rejected. Add your own key in Settings, or ask whoever runs this app to check its key.",
    });
  });
});

describe("createAnthropicLlm after a failure mid-answer", () => {
  it("sends the whole call once more when the connection drops after the API answered", async () => {
    const { fetchImpl, sent } = answers(dropped(), COMPLETE);
    await expect(call(fetchImpl, {}, 120_000)).resolves.toEqual({ answer: "yes", score: 3 });
    expect(sent).toHaveLength(2);
    expect(sent[1]).toEqual(sent[0]);
  });

  it("also for a stream that ends without its last event, or reports overload halfway", async () => {
    const ended = answers(STREAM_START, COMPLETE);
    await expect(call(ended.fetchImpl, {}, 120_000)).resolves.toEqual({ answer: "yes", score: 3 });
    expect(ended.sent).toHaveLength(2);
    const busy = answers(OVERLOADED_EVENT, COMPLETE);
    await expect(call(busy.fetchImpl)).resolves.toEqual({ answer: "yes", score: 3 });
    expect(busy.sent).toHaveLength(2);
  });

  it("gives up after the second attempt with a plain message", async () => {
    const twice = answers(dropped());
    expect(toErrorBody(await failure(call(twice.fetchImpl, {}, 120_000)))).toEqual({ code: "overloaded", message: LOST });
    expect(twice.sent).toHaveLength(2);
    const ended = answers(STREAM_START);
    expect(toErrorBody(await failure(call(ended.fetchImpl, {}, 120_000)))).toEqual({ code: "overloaded", message: "The Claude API stopped before finishing its answer. Please try again." });
    expect(ended.sent).toHaveLength(2);
  });

  it("says it could not connect when the request never got an answer, and leaves that retry to the SDK", async () => {
    let tries = 0;
    const offline = (async () => {
      tries++;
      throw new TypeError("fetch failed");
    }) as typeof fetch;
    // Under two minutes the SDK makes no retries of its own.
    expect(toErrorBody(await failure(call(offline, {}, 60_000)))).toEqual({ code: "overloaded", message: "Could not reach the Claude API. Check the connection and try again." });
    expect(tries).toBe(1);
  });

  it("does not try again when the user cancelled", async () => {
    const user = new AbortController();
    const { fetchImpl, sent } = answers(dropped(0, { before: () => user.abort() }), COMPLETE);
    const err = await failure(call(fetchImpl, {}, 120_000, user.signal));
    expect(sent).toHaveLength(1);
    expect(toErrorBody(err)).toEqual({ code: "timeout", message: "The request was cancelled." });
    // Cancelled just as the connection dropped: the drop is reported and no second attempt starts.
    const racing = new AbortController();
    const race = answers(dropped(0, { after: () => racing.abort() }), COMPLETE);
    expect(toErrorBody(await failure(call(race.fetchImpl, {}, 120_000, racing.signal)))).toEqual({ code: "overloaded", message: LOST });
    expect(race.sent).toHaveLength(1);
  });

  it("does not try again when too little of the time limit is left", async () => {
    // A short limit: less than the least time a second attempt needs.
    const short = answers(dropped(), COMPLETE);
    expect(toErrorBody(await failure(call(short.fetchImpl, {}, 10_000)))).toEqual({ code: "overloaded", message: LOST });
    expect(short.sent).toHaveLength(1);
    // The first attempt used more time than is left: a second one could not finish either.
    const late = answers(dropped(300), COMPLETE);
    expect(toErrorBody(await failure(call(late.fetchImpl, { minRetryMs: 10 }, 500)))).toEqual({ code: "overloaded", message: LOST });
    expect(late.sent).toHaveLength(1);
  });

  it("keeps both attempts inside the one time limit", async () => {
    const { fetchImpl, sent } = answers(dropped(300), stallAfterStart);
    const started = Date.now();
    const err = await failure(call(fetchImpl, { minRetryMs: 10 }, 1_000));
    const took = Date.now() - started;
    expect(sent).toHaveLength(2);
    expect(toErrorBody(err)).toEqual({ code: "timeout", message: "The AI took too long to answer. Please try again." });
    // One limit for the whole call: not 300 ms plus a fresh second for the retry.
    expect(took).toBeGreaterThanOrEqual(950);
    expect(took).toBeLessThan(1_250);
  });

  it("does not repeat a complete answer that was cut off, refused or rejected", async () => {
    const cut = answers(sse([{ type: "text", text: GOOD.slice(0, 12) }], "max_tokens"), COMPLETE);
    expect(await failure(call(cut.fetchImpl, {}, 120_000))).toMatchObject({ code: "truncated" });
    expect(cut.sent).toHaveLength(1);
    const refused = answers(sse([{ type: "text", text: "I can't" }], "refusal"), COMPLETE);
    expect(await failure(call(refused.fetchImpl, {}, 120_000))).toMatchObject({ code: "refused" });
    expect(refused.sent).toHaveLength(1);
    const limited = answers(STREAM_START + `event: error\ndata: ${JSON.stringify({ type: "error", error: { type: "rate_limit_error", message: "Rate limited" } })}\n\n`, COMPLETE);
    expect(toErrorBody(await failure(call(limited.fetchImpl, {}, 120_000)))).toMatchObject({ code: "rate_limited" });
    expect(limited.sent).toHaveLength(1);
    for (const [status, type, message] of [
      [400, "invalid_request_error", "messages: bad"],
      [401, "authentication_error", "invalid x-api-key"],
    ] as const) {
      let tries = 0;
      const rejected = (async () => {
        tries++;
        return new Response(JSON.stringify({ type: "error", error: { type, message } }), { status, headers: { "content-type": "application/json" } });
      }) as typeof fetch;
      await failure(call(rejected, {}, 120_000));
      expect(tries).toBe(1);
    }
  });
});

describe("readStructuredMessage", () => {
  it("rejects an answer of the wrong shape with a readable error", () => {
    expect(() => readStructuredMessage({ stop_reason: "end_turn", content: [{ type: "text", text: '{"answer": 1}' }] }, schema)).toThrow(AiError);
  });
  it("rejects an empty answer", () => {
    expect(() => readStructuredMessage({ stop_reason: "end_turn", content: [] }, schema)).toThrow(/could not be read/);
  });
});
