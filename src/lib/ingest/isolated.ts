/**
 * Runs the file parsers (PDF.js, mammoth) and the job-page HTML parser in a
 * worker thread with a hard time limit and a memory limit, so a hostile or
 * broken file or page cannot block the event loop or exhaust the server's
 * memory. A worker that overruns is terminated; the server process and every
 * other request carry on.
 *
 * The memory limit is enforced twice. V8 stops the worker at its
 * `resourceLimits` heap size, but a process-wide --max-old-space-size (often
 * set in NODE_OPTIONS) overrides that for every thread. So a watchdog also
 * polls the worker's heap and buffer memory and terminates it past the limit.
 *
 * Each task gets a fresh worker (no state survives between files); at most
 * two parse at once and eight more may queue, each for at most 20 s
 * (QUEUE_WAIT_MS) before it is turned away as busy.
 *
 * The worker works in `next dev` and in `next build` + `next start` because
 * Turbopack bundles `new Worker(new URL("./file.ts", import.meta.url), {…})`
 * as a worker-thread entry, with its imports, and file tracing includes it.
 * It only recognises that exact shape: the options must be an object literal
 * written in the call, not a variable.
 */
import { Worker } from "node:worker_threads";
import type { ApiErrorBody } from "../api-types";
import { IngestError } from "./errors";
import type { ExtractedFile } from "./files";
import { looksLikePdf, looksLikeZip, MAX_FILE_BYTES } from "./limits";
import type { ExtractedJob } from "./html";
import type { PdfLayoutHints } from "./pdf";

/* ------------------------------------------------------------------ */
/* generic runner                                                      */
/* ------------------------------------------------------------------ */

export interface WorkerLimits {
  timeoutMs: number;
  /** The worker's JavaScript heap plus its buffers (ArrayBuffers, Node Buffers). */
  maxHeapMb: number;
}

/** How often the watchdog reads the worker's memory. */
const WATCH_INTERVAL_MS = 50;

export type WorkerFailureReason = "timeout" | "memory" | "crashed" | "busy" | "aborted";

export class WorkerFailure extends Error {
  readonly reason: WorkerFailureReason;
  constructor(reason: WorkerFailureReason, options?: { cause?: unknown }) {
    super(`worker ${reason}`, options);
    this.name = "WorkerFailure";
    this.reason = reason;
  }
}

/**
 * Limits how many workers run at once. Callers past the queue limit, and
 * callers that wait longer than the wait limit, are turned away ("busy").
 */
export interface WorkerGate {
  /** Resolves with a release function once a slot is free. */
  acquire(signal?: AbortSignal): Promise<() => void>;
  readonly running: number;
  readonly waiting: number;
}

export function createWorkerGate(maxRunning: number, maxWaiting: number, maxWaitMs = Infinity): WorkerGate {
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
        const leave = (reason: WorkerFailureReason) => {
          const at = queue.indexOf(take);
          if (at >= 0) queue.splice(at, 1);
          clearTimeout(timer);
          signal?.removeEventListener("abort", onAbort);
          reject(new WorkerFailure(reason));
        };
        const onAbort = () => leave("aborted");
        const timer = Number.isFinite(maxWaitMs) ? setTimeout(() => leave("busy"), maxWaitMs) : undefined;
        const take = () => {
          clearTimeout(timer);
          signal?.removeEventListener("abort", onAbort);
          resolve(grant());
        };
        signal?.addEventListener("abort", onAbort, { once: true });
        queue.push(take);
      });
    },
  };
}

/** Starts a worker with the given limits; `runInWorker` posts the task to it. */
export type SpawnWorker = (limits: WorkerLimits) => Worker;

export interface RunOptions {
  gate?: WorkerGate;
  signal?: AbortSignal;
  /** Buffers moved (not copied) to the worker with the task. */
  transfer?: ArrayBuffer[];
}

/**
 * How long a file or page may wait for a free slot before the request is
 * turned away as busy (the "overloaded" error). Sized so every route that
 * parses in a worker ends inside its maxDuration even after the longest wait:
 * job/fetch (60 s) fetches for at most 20 s, waits at most 20 s and parses
 * for at most 15 s; profile/parse and design/analyze (300 s) plan the model's
 * time from what is left after the wait and the parse.
 */
export const QUEUE_WAIT_MS = 20_000;

const defaultGate = createWorkerGate(2, 8, QUEUE_WAIT_MS);

/**
 * Starts a worker with `spawn`, posts `task` to it and resolves with the
 * first message it sends back. Rejects with `WorkerFailure` when the worker
 * overruns its time limit or memory limit, exits without replying, the
 * queue is full or no slot frees up in time ("busy"), or `signal` aborts.
 * The worker is always terminated.
 */
export async function runInWorker<R>(spawn: SpawnWorker, task: unknown, limits: WorkerLimits, options: RunOptions = {}): Promise<R> {
  const { gate = defaultGate, signal, transfer = [] } = options;
  const release = await gate.acquire(signal);
  let worker: Worker;
  try {
    worker = spawn(limits);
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
      clearInterval(watchdog);
      signal?.removeEventListener("abort", onAbort);
      settle();
      // The slot is freed only once the thread has really stopped.
      worker.terminate().then(release, release);
    };
    const timer = setTimeout(() => finish(() => reject(new WorkerFailure("timeout"))), limits.timeoutMs);
    const onAbort = () => finish(() => reject(new WorkerFailure("aborted")));
    signal?.addEventListener("abort", onAbort, { once: true });
    // Worker heap statistics exist from Node 22.16; on older versions only resourceLimits apply.
    const maxBytes = limits.maxHeapMb * 1024 * 1024;
    const watchdog = setInterval(() => {
      if (typeof worker.getHeapStatistics !== "function") return clearInterval(watchdog);
      worker.getHeapStatistics().then(
        (heap) => {
          if (heap.used_heap_size + (heap.external_memory ?? 0) > maxBytes) finish(() => reject(new WorkerFailure("memory")));
        },
        () => {}, // the worker has already stopped
      );
    }, WATCH_INTERVAL_MS);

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
  | { kind: "layout"; data: Uint8Array }
  | { kind: "job-html"; html: string; url: string };

export type ParserReply =
  | { ok: true; value: ExtractedFile | PdfLayoutHints | ExtractedJob }
  /** `error` is null for an unexpected failure; `detail` then says what went wrong, for the server log only. */
  | { ok: false; error: ApiErrorBody | null; detail?: string };

/**
 * A normal CV parses in well under a second with under 100 MB, even a 7 MB
 * PDF full of photos; these leave a wide margin.
 */
const PARSE_LIMITS: WorkerLimits = { timeoutMs: 20_000, maxHeapMb: 256 };
const LAYOUT_LIMITS: WorkerLimits = { timeoutMs: 15_000, maxHeapMb: 256 };
/** A job page of up to 5 MB of HTML; normal pages take well under a second and 100 MB. */
const JOB_HTML_LIMITS: WorkerLimits = { timeoutMs: 15_000, maxHeapMb: 384 };

function spawnParser(limits: WorkerLimits): Worker {
  // Keep this exact shape (see the note at the top of the file).
  return new Worker(new URL("./extract-worker.ts", import.meta.url), {
    resourceLimits: { maxOldGenerationSizeMb: limits.maxHeapMb, maxYoungGenerationSizeMb: 32, stackSizeMb: 4 },
  });
}

function noun(data: Uint8Array): string {
  if (looksLikePdf(data)) return "This PDF";
  if (looksLikeZip(data)) return "This Word document";
  return "This file";
}

/** The user-facing error for a parser worker that failed on `data`. */
export function parserFailureError(failure: WorkerFailure, data: Uint8Array): IngestError {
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
      console.error("[ingest] parser worker failed:", failure.cause ?? failure);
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
 * it runs out of memory, and "overloaded" when too many files are queued
 * or no slot frees up within QUEUE_WAIT_MS.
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
    throw err instanceof WorkerFailure ? parserFailureError(err, data) : err;
  }
  if (reply.ok) return reply.value as ExtractedFile;
  if (reply.error) throw new IngestError(reply.error.code, reply.error.message);
  console.error("[ingest] file parsing failed:", reply.detail);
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

/**
 * `extractJobFromHtml` in a worker. Errors are left to the caller to word:
 * a WorkerFailure when the page overruns its limits, the queue is full or
 * no slot frees up in time ("busy"), or the request was cancelled; "crashed" also covers an unexpected parser
 * error, whose details go to the server log.
 */
export async function extractJobInWorker(html: string, url: string, signal?: AbortSignal): Promise<ExtractedJob> {
  const reply = await runInWorker<ParserReply>(spawnParser, { kind: "job-html", html, url } satisfies ParserTask, JOB_HTML_LIMITS, { signal });
  if (reply.ok) return reply.value as ExtractedJob;
  if (reply.error) throw new IngestError(reply.error.code, reply.error.message);
  throw new WorkerFailure("crashed", { cause: new Error(reply.detail ?? "unknown parser error") });
}
