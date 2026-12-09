import { describe, expect, it } from "vitest";
import { z } from "zod";
import { AiError, createAnthropicLlm, readStructuredMessage } from "./llm";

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

describe("readStructuredMessage", () => {
  it("rejects an answer of the wrong shape with a readable error", () => {
    expect(() => readStructuredMessage({ stop_reason: "end_turn", content: [{ type: "text", text: '{"answer": 1}' }] }, schema)).toThrow(AiError);
  });
  it("rejects an empty answer", () => {
    expect(() => readStructuredMessage({ stop_reason: "end_turn", content: [] }, schema)).toThrow(/could not be read/);
  });
});
