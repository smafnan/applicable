/**
 * Worker-thread entry for the file and page parsers (see ./isolated.ts). It receives
 * one task, posts one reply, and is then terminated by its parent.
 */
import { parentPort } from "node:worker_threads";
import { IngestError } from "./errors";
import { extractTextFromFile } from "./files";
import { extractJobFromHtml } from "./html";
import type { ParserReply, ParserTask } from "./isolated";
import { pdfLayoutHints } from "./pdf";

async function run(task: ParserTask): Promise<ParserReply> {
  try {
    if (task.kind === "layout") return { ok: true, value: await pdfLayoutHints(task.data) };
    if (task.kind === "job-html") return { ok: true, value: extractJobFromHtml(task.html, task.url) };
    const value = await extractTextFromFile(task.data, task.filename, task.mimeType, { maxPdfPages: task.maxPdfPages });
    return { ok: true, value };
  } catch (err) {
    if (err instanceof IngestError) return { ok: false, error: err.body };
    return { ok: false, error: null, detail: err instanceof Error ? (err.stack ?? err.message) : String(err) };
  }
}

parentPort?.once("message", (task: ParserTask) => {
  void run(task).then((reply) => parentPort?.postMessage(reply));
});
