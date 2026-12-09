/** Fetches a job posting from a public URL and extracts its description. */
import type { JobFetchResponse } from "../api-types";
import { IngestError } from "./errors";
import { type ExtractedJob, MIN_JOB_TEXT_LENGTH } from "./html";
import { extractJobInWorker, extractTextInWorker, WorkerFailure } from "./isolated";
import { startsWithPdfHeader } from "./limits";
import { safeFetch, SafeFetchError } from "./safe-fetch";
import { UrlSafetyError } from "./url-safety";

const PASTE = "Open the posting in your browser, copy the job description and paste it here instead.";

function decode(body: Uint8Array, contentType: string): string {
  const charset = /charset=["']?([\w-]+)/i.exec(contentType)?.[1];
  try {
    return new TextDecoder(charset || "utf-8").decode(body);
  } catch {
    return new TextDecoder("utf-8").decode(body);
  }
}

/** A posting's text is cut to 40,000 characters before analysis, which 10 pages always exceed. */
const MAX_POSTING_PDF_PAGES = 10;

export interface FetchJobOptions {
  fetcher?: typeof safeFetch;
  /** Reads a PDF posting; defaults to the isolated worker. */
  extractFile?: typeof extractTextInWorker;
  /** Reads an HTML posting; defaults to the isolated worker. */
  extractHtml?: typeof extractJobInWorker;
  /** Aborts reading when the client goes away. */
  signal?: AbortSignal;
}

/** Reads the page in a worker, so a huge or pathological page cannot stall the server. */
async function readPage(extractHtml: typeof extractJobInWorker, html: string, url: string, signal?: AbortSignal): Promise<ExtractedJob> {
  try {
    return await extractHtml(html, url, signal);
  } catch (err) {
    if (!(err instanceof WorkerFailure)) throw err;
    switch (err.reason) {
      case "timeout":
      case "memory":
        throw new IngestError("fetch_failed", `This page is too large or complex to read automatically. ${PASTE}`, { cause: err });
      case "busy":
        throw new IngestError("overloaded", "The server is busy reading other pages and files. Try again in a minute.", { cause: err });
      case "aborted":
        throw new IngestError("bad_request", "The request was cancelled.", { cause: err });
      default:
        console.error("[ingest] job page parsing failed:", err.cause ?? err);
        throw new IngestError("fetch_failed", `This page could not be read. ${PASTE}`, { cause: err });
    }
  }
}

export async function fetchJobPosting(rawUrl: string, options: FetchJobOptions = {}): Promise<JobFetchResponse> {
  const { fetcher = safeFetch, extractFile = extractTextInWorker, extractHtml = extractJobInWorker, signal } = options;
  let url = rawUrl.trim();
  if (url && !/^[a-z][a-z0-9+.-]*:\/\//i.test(url)) url = `https://${url}`;
  let res;
  try {
    res = await fetcher(url, {
      timeoutMs: 20_000,
      maxBytes: 5 * 1024 * 1024,
      headers: { Accept: "text/html,application/xhtml+xml,application/pdf;q=0.9,*/*;q=0.5", "Accept-Language": "en-US,en;q=0.9" },
    });
  } catch (err) {
    if (err instanceof UrlSafetyError) {
      throw new IngestError("bad_request", "That is not a public web address. Check the link, or paste the job description instead.", { cause: err });
    }
    if (err instanceof SafeFetchError) {
      const why =
        err.kind === "timeout"
          ? "The site took too long to answer."
          : err.kind === "too_large"
            ? "The page is too large to read."
            : err.kind === "dns"
              ? "The site's address could not be found."
              : "The site could not be reached.";
      throw new IngestError("fetch_failed", `${why} ${PASTE}`, { cause: err });
    }
    throw err;
  }
  if (res.status === 401 || res.status === 403 || res.status === 429 || res.status === 999) {
    throw new IngestError("fetch_failed", `This site does not allow postings to be read automatically. ${PASTE}`);
  }
  if (res.status === 404 || res.status === 410) {
    throw new IngestError("fetch_failed", "The posting was not found at this link. It may have been closed or moved.");
  }
  if (res.status >= 400) {
    throw new IngestError("fetch_failed", `The site answered with an error (${res.status}). ${PASTE}`);
  }

  const type = res.contentType.toLowerCase();
  // Only a body that really is a PDF reaches the file parser, whatever the link or Content-Type claim:
  // a "PDF" link must not be able to deliver a Word file or anything else the parser accepts.
  if (startsWithPdfHeader(res.body)) {
    const file = await extractFile(res.body, "posting.pdf", "application/pdf", { maxPdfPages: MAX_POSTING_PDF_PAGES, timeoutMs: 15_000, signal });
    if (file.text.trim().length < 200) throw new IngestError("fetch_failed", `The PDF at this link has no readable text. ${PASTE}`);
    return { text: file.text.trim(), title: "", company: "", location: "", source: "text", finalUrl: res.finalUrl, warnings: file.warnings };
  }
  if (type.includes("pdf")) {
    throw new IngestError("fetch_failed", `The file at this link is not a readable PDF. ${PASTE}`);
  }
  if (type && !/html|xml|text\/plain/.test(type)) {
    throw new IngestError("fetch_failed", `This link does not lead to a web page with a job description. ${PASTE}`);
  }

  const job = await readPage(extractHtml, decode(res.body, res.contentType), res.finalUrl, signal);
  if (job.text.trim().length < 200) {
    throw new IngestError(
      "fetch_failed",
      `The job description could not be read from this page. It may need a login or load its content only in a browser. ${PASTE}`,
    );
  }
  const warnings = [...job.warnings];
  if (job.text.length < MIN_JOB_TEXT_LENGTH && warnings.length === 0) {
    warnings.push("Only a short text was found on the page. Check that it is the whole description.");
  }
  return { text: job.text, title: job.title, company: job.company, location: job.location, source: job.source, finalUrl: res.finalUrl, warnings };
}
