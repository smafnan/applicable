import { Worker } from "node:worker_threads";
import { describe, expect, it, vi } from "vitest";
import {
  createWorkerGate,
  parserFailureError,
  QUEUE_WAIT_MS,
  runInWorker,
  WorkerFailure,
  type SpawnWorker,
  type WorkerGate,
  type WorkerLimits,
} from "./isolated";

/** A worker from inline CommonJS source; `body` runs on the first message `task`. */
function inline(body: string): SpawnWorker {
  const source = `const { parentPort } = require("node:worker_threads");
parentPort.once("message", async (task) => { ${body} });`;
  return (limits: WorkerLimits) =>
    new Worker(source, { eval: true, resourceLimits: { maxOldGenerationSizeMb: limits.maxHeapMb, maxYoungGenerationSizeMb: 8 } });
}

const LIMITS: WorkerLimits = { timeoutMs: 5000, maxHeapMb: 64 };

async function failure(promise: Promise<unknown>): Promise<WorkerFailure> {
  const err = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(WorkerFailure);
  return err as WorkerFailure;
}

async function settled(gate: WorkerGate): Promise<void> {
  for (let i = 0; i < 200 && gate.running > 0; i++) await new Promise((r) => setTimeout(r, 10));
}

describe("runInWorker", () => {
  it("returns the worker's reply, with transferred bytes", async () => {
    const gate = createWorkerGate(2, 2);
    const data = new Uint8Array([1, 2, 3]);
    const reply = await runInWorker<{ sum: number }>(
      inline("parentPort.postMessage({ sum: task.data.reduce((a, b) => a + b, 0) });"),
      { data },
      LIMITS,
      { gate, transfer: [data.buffer] },
    );
    expect(reply).toEqual({ sum: 6 });
    await settled(gate);
    expect(gate.running).toBe(0);
  });

  it("terminates a worker stuck in a loop while the server keeps answering", async () => {
    const gate = createWorkerGate(2, 2);
    let ticks = 0;
    const interval = setInterval(() => ticks++, 10);
    const started = Date.now();
    const err = await failure(runInWorker(inline("for (;;) {}"), {}, { ...LIMITS, timeoutMs: 400 }, { gate }));
    clearInterval(interval);
    expect(err.reason).toBe("timeout");
    expect(Date.now() - started).toBeLessThan(2000);
    // The event loop kept running: a blocked loop would have ticked about once.
    expect(ticks).toBeGreaterThan(15);
    await settled(gate);
    expect(gate.running).toBe(0);
  });

  it("stops a worker that runs out of heap without harming this process", async () => {
    const err = await failure(
      runInWorker(inline("const keep = []; for (;;) keep.push(new Array(10000).fill({ a: 1 }));"), {}, { timeoutMs: 20_000, maxHeapMb: 32 }),
    );
    expect(err.reason).toBe("memory");
    // This process is fine and can start the next worker.
    expect(await runInWorker(inline("parentPort.postMessage('ok');"), {}, LIMITS)).toBe("ok");
  });

  it("counts buffers outside the heap against the limit", async () => {
    const err = await failure(
      runInWorker(inline("const keep = []; for (;;) { keep.push(new Uint8Array(1 << 20).fill(1)); }"), {}, { timeoutMs: 20_000, maxHeapMb: 64 }),
    );
    expect(err.reason).toBe("memory");
  });

  it("reports a worker that throws or exits without replying", async () => {
    expect((await failure(runInWorker(inline("throw new Error('boom');"), {}, LIMITS))).reason).toBe("crashed");
    expect((await failure(runInWorker(inline("process.exit(3);"), {}, LIMITS))).reason).toBe("crashed");
    const throwingSpawn: SpawnWorker = () => {
      throw new ReferenceError("__dirname is not defined");
    };
    const gate = createWorkerGate(1, 0);
    expect((await failure(runInWorker(throwingSpawn, {}, LIMITS, { gate }))).reason).toBe("crashed");
    expect(gate.running).toBe(0);
  });

  it("runs at most the gate's number of workers and turns away callers past the queue", async () => {
    const gate = createWorkerGate(1, 1);
    const slow = inline("setTimeout(() => parentPort.postMessage(task.n), 150);");
    let peak = 0;
    const watch = setInterval(() => (peak = Math.max(peak, gate.running)), 5);
    const first = runInWorker(slow, { n: 1 }, LIMITS, { gate });
    const second = runInWorker(slow, { n: 2 }, LIMITS, { gate });
    const third = failure(runInWorker(slow, { n: 3 }, LIMITS, { gate }));
    expect((await third).reason).toBe("busy");
    expect(await first).toBe(1);
    expect(await second).toBe(2);
    clearInterval(watch);
    expect(peak).toBe(1);
  });

  it("stops when the request is aborted, queued or running", async () => {
    const gate = createWorkerGate(1, 1);
    const controller = new AbortController();
    const running = failure(runInWorker(inline("for (;;) {}"), {}, LIMITS, { gate, signal: controller.signal }));
    const queued = failure(runInWorker(inline("parentPort.postMessage(1);"), {}, LIMITS, { gate, signal: controller.signal }));
    setTimeout(() => controller.abort(), 100);
    expect((await running).reason).toBe("aborted");
    expect((await queued).reason).toBe("aborted");
    await settled(gate);
    expect(gate.running).toBe(0);
    expect(gate.waiting).toBe(0);
  });
});

describe("the queue-wait limit", () => {
  it("turns away a caller that waits longer than the limit, and gives it no slot later", async () => {
    vi.useFakeTimers();
    try {
      const gate = createWorkerGate(1, 2, 1000);
      const release = await gate.acquire();
      const waiting = gate.acquire().then(
        () => "granted",
        (e: unknown) => e,
      );
      expect(gate.waiting).toBe(1);
      await vi.advanceTimersByTimeAsync(999);
      expect(gate.waiting).toBe(1);
      await vi.advanceTimersByTimeAsync(1);
      const err = await waiting;
      expect(err).toBeInstanceOf(WorkerFailure);
      expect((err as WorkerFailure).reason).toBe("busy");
      expect(gate.waiting).toBe(0);
      release();
      expect(gate.running).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not turn away a caller that got its slot in time", async () => {
    vi.useFakeTimers();
    try {
      const gate = createWorkerGate(1, 2, 1000);
      const release = await gate.acquire();
      const waiting = gate.acquire();
      await vi.advanceTimersByTimeAsync(500);
      release();
      const releaseSecond = await waiting;
      expect(gate.running).toBe(1);
      // Its timer is gone: well past the limit, it still holds the slot.
      await vi.advanceTimersByTimeAsync(5000);
      expect(gate.running).toBe(1);
      releaseSecond();
      expect(gate.running).toBe(0);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("stops waiting when the request is aborted, and clears its timer", async () => {
    vi.useFakeTimers();
    try {
      const gate = createWorkerGate(1, 1, 1000);
      const release = await gate.acquire();
      const controller = new AbortController();
      const waiting = gate.acquire(controller.signal).catch((e: unknown) => e);
      controller.abort();
      expect(((await waiting) as WorkerFailure).reason).toBe("aborted");
      expect(gate.waiting).toBe(0);
      expect(vi.getTimerCount()).toBe(0);
      release();
    } finally {
      vi.useRealTimers();
    }
  });

  it("answers busy for a queued worker task while the running one finishes normally", async () => {
    const gate = createWorkerGate(1, 1, 200);
    const slow = inline("setTimeout(() => parentPort.postMessage(task.n), 1200);");
    const started = Date.now();
    const first = runInWorker(slow, { n: 1 }, LIMITS, { gate });
    const second = await failure(runInWorker(slow, { n: 2 }, LIMITS, { gate }));
    expect(second.reason).toBe("busy");
    expect(Date.now() - started).toBeLessThan(1000);
    expect(await first).toBe(1);
  });

  it("is short enough for the job fetcher: 20 s fetch, the wait and a 15 s parse fit in its 60 s", async () => {
    const { maxDuration } = await import("@/app/api/job/fetch/route");
    expect(QUEUE_WAIT_MS).toBeGreaterThanOrEqual(10_000);
    expect(20_000 + QUEUE_WAIT_MS + 15_000).toBeLessThanOrEqual(maxDuration * 1000 - 5_000);
  });

  it("does not push a CV upload past its time limit: the model's time is planned from when the request arrived", async () => {
    // The file waits for a slot and parses for 40 s in all; the model must get only what is left.
    const start = Date.now();
    let now = start;
    const clock = vi.spyOn(Date, "now").mockImplementation(() => now);
    let deadline: number | undefined;
    vi.resetModules();
    vi.doMock("@/lib/ingest/isolated", () => ({
      extractTextInWorker: async () => {
        now += 40_000;
        return { text: "Maya Okafor, Senior Data Analyst. ".repeat(20), kind: "docx", warnings: [] };
      },
    }));
    vi.doMock("@/lib/ai/pipeline", () => ({
      parseProfile: async (ctx: { deadline?: number }) => {
        deadline = ctx.deadline;
        return { ok: true };
      },
    }));
    try {
      const { POST, maxDuration } = await import("@/app/api/profile/parse/route");
      const form = new FormData();
      form.append("file", new File([new Uint8Array([0x50, 0x4b, 0x03, 0x04])], "cv.docx"));
      const res = await POST(
        new Request("http://localhost:3000/api/profile/parse", {
          method: "POST",
          body: form,
          headers: { host: "localhost:3000", "x-anthropic-key": "sk-ant-fake-0000000000000000000000000000000000" },
        }),
      );
      expect(await res.text()).toContain('"type":"result"');
      expect(deadline).toBeDefined();
      // ndjsonStream keeps 20 s of a 300 s route for the host and the reply.
      expect(deadline! - start).toBeLessThanOrEqual(maxDuration * 1000 - 20_000);
      expect(deadline! - start).toBeGreaterThan(maxDuration * 1000 - 40_000);
    } finally {
      vi.doUnmock("@/lib/ingest/isolated");
      vi.doUnmock("@/lib/ai/pipeline");
      vi.resetModules();
      clock.mockRestore();
    }
  });
});

describe("parserFailureError", () => {
  const pdf = new TextEncoder().encode("%PDF-1.7\n");
  const docx = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0, 0]);

  it("words each failure for the user", () => {
    expect(parserFailureError(new WorkerFailure("timeout"), pdf).body).toEqual({
      code: "unsupported_file",
      message: "This PDF took too long to read. It may be damaged or unusually complex; export it again, or paste the text instead.",
    });
    expect(parserFailureError(new WorkerFailure("memory"), docx).body.code).toBe("too_large");
    expect(parserFailureError(new WorkerFailure("memory"), docx).body.message).toMatch(/^This Word document needs more memory/);
    expect(parserFailureError(new WorkerFailure("busy"), pdf).body.code).toBe("overloaded");
  });
});
