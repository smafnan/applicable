/**
 * Runs the file parsers (PDF.js, mammoth) in a worker thread with a hard time
 * limit and a heap limit, so a hostile or broken file cannot block the event
 * loop or exhaust the server's memory. A worker that overruns is terminated;
 * the server process and every other request carry on.
 *
 * Each task gets a fresh worker (no state survives between files), and at
 * most MAX_RUNNING parse at once; MAX_WAITING more may queue.
 */
import { Worker, type WorkerOptions } from "worker_threads";
import type { ApiErrorBody } from "../api-types";
import { IngestError } from "./errors";
import type { ExtractedFile } from "./files";
import { looksLikePdf, looksLikeZip, MAX_FILE_BYTES } from "./limits";
import type { PdfLayoutHints } from "./pdf";

/* ------------------------------------------------------------------ */
/* generic runner                                                      */
/* ------------------------------------------------------------------ */

export interface WorkerLimits {
  timeoutMs: number;
  /** V8 old-generation heap of the worker. Buffers outside the heap are bounded by the parsers' own pre-checks. */
  maxHeapMb: number;
}

export type WorkerFailureReason = "timeout" | "memory" | "crashed" | "busy" | "aborted";

export class WorkerFailure extends Error {
  readonly reason: WorkerFailureReason;
  constructor(reason: WorkerFailureReason, options?: { cause?: unknown }) {
    super(`worker ${reason}`, options);
    this.name = "WorkerFailure";
    this.reason = reason;
  }
}

/** Limits how many workers run at once; callers past the queue limit are turned away. */
export interface WorkerGate {
  /** Resolves with a release function once a slot is free. */
  acquire(signal?: AbortSignal): Promise<() => void>;
  readonly running: number;
  readonly waiting: number;
}

export function createWorkerGate(maxRunning: number, maxWaiting: number): WorkerGate {
  let running = 0;
  const queue: Array<() => void> = [];
  const grant = (): (() => void) => {
    running++;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      running--;
      queue.shift()?.();
    };
  };
  return {
    get running() {
      return running;
    },
    get waiting() {
      return queue.length;
    },
    acquire(signal) {
      if (signal?.aborted) return Promise.reject(new WorkerFailure("aborted"));
      if (running < maxRunning) return Promise.resolve(grant());
      if (queue.length >= maxWaiting) return Promise.reject(new WorkerFailure("busy"));
      return new Promise((resolve, reject) => {
        const onAbort = () => {
          const at = queue.indexOf(take);
          if (at >= 0) queue.splice(at, 1);
          reject(new WorkerFailure("aborted"));
        };
        const take = () => {
          signal?.removeEventListener("abort", onAbort);
          resolve(grant());
        };
        signal?.addEventListener("abort", onAbort, { once: true });
        queue.push(take);
      });
    },
  };
}

export interface RunOptions {
  gate?: WorkerGate;
  signal?: AbortSignal;
  /** Buffers moved (not copied) to the worker with the task. */
  transfer?: ArrayBuffer[];
}

const defaultGate = createWorkerGate(2, 8);

/**
 * Starts a worker with `spawn`, posts `task` to it and resolves with the
 * first message it sends back. Rejects with `WorkerFailure` when the worker
 * overruns its time limit, runs out of heap, exits without replying, the
 * queue is full, or `signal` aborts. The worker is always terminated.
 */
export async function runInWorker<R>(
  spawn: (options: WorkerOptions) => Worker,
  task: unknown,
  limits: WorkerLimits,
  options: RunOptions = {},
): Promise<R> {
  const { gate = defaultGate, signal, transfer = [] } = options;
  const release = await gate.acquire(signal);
  let worker: Worker;
  try {
    worker = spawn({
      resourceLimits: { maxOldGenerationSizeMb: limits.maxHeapMb, maxYoungGenerationSizeMb: 32, stackSizeMb: 4 },
      stdout: false,
      stderr: false,
    });
  } catch (err) {
    release();
    throw new WorkerFailure("crashed", { cause: err });
  }

  return new Promise<R>((resolve, reject) => {
    let settled = false;
    const finish = (settle: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      settle();
      // The slot is freed only once the thread has really stopped.
      worker.terminate().then(release, release);
    };
    const timer = setTimeout(() => finish(() => reject(new WorkerFailure("timeout"))), limits.timeoutMs);
    const onAbort = () => finish(() => reject(new WorkerFailure("aborted")));
    signal?.addEventListener("abort", onAbort, { once: true });

    worker.once("message", (reply: R) => finish(() => resolve(reply)));
    worker.once("messageerror", (err) => finish(() => reject(new WorkerFailure("crashed", { cause: err }))));
    worker.once("error", (err: Error & { code?: string }) =>
      finish(() => reject(new WorkerFailure(err.code === "ERR_WORKER_OUT_OF_MEMORY" ? "memory" : "crashed", { cause: err }))),
    );
    worker.once("exit", (code) => finish(() => reject(new WorkerFailure("crashed", { cause: new Error(`exit code ${code}`) }))));
    try {
      worker.postMessage(task, transfer);
    } catch (err) {
      finish(() => reject(new WorkerFailure("crashed", { cause: err })));
    }
  });
}

/* ------------------------------------------------------------------ */
/* file parsing                                                        */
/* ------------------------------------------------------------------ */

export type ParserTask =
  | { kind: "extract"; data: Uint8Array; filename: string; mimeType?: string; maxPdfPages?: number }
  | { kind: "layout"; data: Uint8Array };

export type ParserReply = { ok: true; value: ExtractedFile | PdfLayoutHints } | { ok: false; error: ApiErrorBody | null };

/** A normal CV parses in well under a second; these leave a wide margin. */
const PARSE_LIMITS: WorkerLimits = { timeoutMs: 20_000, maxHeapMb: 384 };
const LAYOUT_LIMITS: WorkerLimits = { timeoutMs: 15_000, maxHeapMb: 384 };

function spawnParser(options: WorkerOptions): Worker {
  // Turbopack bundles the worker entry and its imports from this exact expression.
  return new Worker(new URL("./extract-worker.ts", import.meta.url), options);
}

function noun(data: Uint8Array): string {
  if (looksLikePdf(data)) return "This PDF";
  if (looksLikeZip(data)) return "This Word document";
  return "This file";
}

function failureToError(failure: WorkerFailure, data: Uint8Array): IngestError {
  const what = noun(data);
  switch (failure.reason) {
    case "timeout":
      return new IngestError(
        "unsupported_file",
        `${what} took too long to read. It may be damaged or unusually complex; export it again, or paste the text instead.`,
        { cause: failure },
      );
    case "memory":
      return new IngestError(
        "too_large",
        `${what} needs more memory to read than the server allows. Export it again, or paste the text instead.`,
        { cause: failure },
      );
    case "busy":
      return new IngestError("overloaded", "The server is busy reading other files. Try again in a minute.", { cause: failure });
    case "aborted":
      return new IngestError("bad_request", "The upload was cancelled.", { cause: failure });
    default:
      return new IngestError("unsupported_file", `${what} could not be read. It may be damaged; try exporting it again.`, {
        cause: failure,
      });
  }
}

export interface IsolatedExtractOptions {
  maxPdfPages?: number;
  signal?: AbortSignal;
  /** Overrides the default time limit (20 s). */
  timeoutMs?: number;
}

/**
 * `extractTextFromFile` in a worker: same results and errors, plus
 * "unsupported_file" when parsing overruns its time limit, "too_large" when
 * it runs out of memory, and "overloaded" when too many files are queued.
 */
export async function extractTextInWorker(
  data: Uint8Array,
  filename: string,
  mimeType?: string,
  options: IsolatedExtractOptions = {},
): Promise<ExtractedFile> {
  if (data.byteLength > MAX_FILE_BYTES) {
    throw new IngestError("too_large", "This file is larger than 10 MB. Upload a smaller file.");
  }
  const copy = data.slice();
  let reply: ParserReply;
  try {
    reply = await runInWorker<ParserReply>(
      spawnParser,
      { kind: "extract", data: copy, filename, mimeType, maxPdfPages: options.maxPdfPages } satisfies ParserTask,
      { ...PARSE_LIMITS, timeoutMs: options.timeoutMs ?? PARSE_LIMITS.timeoutMs },
      { signal: options.signal, transfer: [copy.buffer] },
    );
  } catch (err) {
    throw err instanceof WorkerFailure ? failureToError(err, data) : err;
  }
  if (reply.ok) return reply.value as ExtractedFile;
  if (reply.error) throw new IngestError(reply.error.code, reply.error.message);
  throw new IngestError("unsupported_file", `${noun(data)} could not be read. It may be damaged; try exporting it again.`);
}

/** `pdfLayoutHints` in a worker; null when the PDF cannot be measured in time. */
export async function pdfLayoutHintsInWorker(data: Uint8Array, signal?: AbortSignal): Promise<PdfLayoutHints | null> {
  const copy = data.slice();
  try {
    const reply = await runInWorker<ParserReply>(spawnParser, { kind: "layout", data: copy } satisfies ParserTask, LAYOUT_LIMITS, {
      signal,
      transfer: [copy.buffer],
    });
    return reply.ok ? (reply.value as PdfLayoutHints) : null;
  } catch {
    return null;
  }
}
