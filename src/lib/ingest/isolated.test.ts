import { Worker } from "node:worker_threads";
import { describe, expect, it } from "vitest";
import { createWorkerGate, parserFailureError, runInWorker, WorkerFailure, type SpawnWorker, type WorkerGate, type WorkerLimits } from "./isolated";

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
