import { describe, expect, it, vi } from "vitest";
import { IngestError } from "./errors";
import { fetchJobPosting, type FetchJobOptions } from "./fetch-job";
import type { ExtractedFile } from "./files";
import { extractJobFromHtml } from "./html";
import { WorkerFailure, type WorkerFailureReason } from "./isolated";
import type { SafeFetchResult } from "./safe-fetch";

const DESCRIPTION = "We are looking for a data analyst to join our growing team and own reporting for the commercial teams. ".repeat(6);

function fetcher(result: Partial<SafeFetchResult> & { body: Uint8Array }): NonNullable<FetchJobOptions["fetcher"]> {
  return async (url) => ({ status: 200, finalUrl: url, contentType: "", ...result });
}

const bytes = (text: string) => new TextEncoder().encode(text);

/** The HTML reader run in-process, as the worker runs it. */
const inProcessHtml = vi.fn(async (html: string, url: string) => extractJobFromHtml(html, url));

function pdfExtractor() {
  return vi.fn(async (): Promise<ExtractedFile> => ({ text: DESCRIPTION, kind: "pdf", pageCount: 1, hasTextLayer: true, warnings: [] }));
}

describe("fetchJobPosting and PDF links", () => {
  it("hands a real PDF to the isolated parser with the posting page cap", async () => {
    const extractFile = pdfExtractor();
    const job = await fetchJobPosting("https://example.com/job", {
      fetcher: fetcher({ body: bytes("%PDF-1.7\n..."), contentType: "application/octet-stream" }),
      extractFile,
    });
    expect(job.text).toBe(DESCRIPTION.trim());
    expect(extractFile).toHaveBeenCalledOnce();
    expect(extractFile.mock.calls[0]).toMatchObject([expect.any(Uint8Array), "posting.pdf", "application/pdf", { maxPdfPages: 10 }]);
  });

  it("never gives a Word file behind a 'PDF' link to the file parser", async () => {
    const extractFile = pdfExtractor();
    const docx = new Uint8Array([0x50, 0x4b, 0x03, 0x04, ...bytes("word/document.xml")]);
    for (const res of [
      { body: docx, contentType: "application/pdf" },
      { body: docx, contentType: "", finalUrl: "https://example.com/cv.pdf" },
    ]) {
      const err = await fetchJobPosting(res.finalUrl ?? "https://example.com/job.pdf", { fetcher: fetcher(res), extractFile }).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(IngestError);
      expect((err as IngestError).code).toBe("fetch_failed");
    }
    expect(extractFile).not.toHaveBeenCalled();
  });

  it("reads an HTML page served at a .pdf address as a page", async () => {
    const extractFile = pdfExtractor();
    const html = `<!doctype html><html><head><title>Data Analyst</title></head><body><main><h1>Data Analyst</h1><p>${DESCRIPTION}</p></main></body></html>`;
    const job = await fetchJobPosting("https://example.com/posting.pdf", {
      fetcher: fetcher({ body: bytes(html), contentType: "text/html; charset=utf-8" }),
      extractFile,
      extractHtml: inProcessHtml,
    });
    expect(job.title).toBe("Data Analyst");
    expect(job.text).toContain("own reporting for the commercial teams");
    expect(extractFile).not.toHaveBeenCalled();
    expect(inProcessHtml).toHaveBeenCalledWith(expect.stringContaining("<h1>Data Analyst</h1>"), "https://example.com/posting.pdf", undefined);
  });
});

describe("fetchJobPosting and HTML pages", () => {
  const page = bytes(`<html><body><p>${DESCRIPTION}</p></body></html>`);

  it("reads the page through the isolated reader and passes the request's signal", async () => {
    const signal = new AbortController().signal;
    const extractHtml = vi.fn(async (html: string, url: string) => extractJobFromHtml(html, url));
    const job = await fetchJobPosting("https://example.com/job", {
      fetcher: fetcher({ body: page, contentType: "text/html" }),
      extractHtml,
      signal,
    });
    expect(job.text).toContain("own reporting for the commercial teams");
    expect(extractHtml).toHaveBeenCalledWith(expect.any(String), "https://example.com/job", signal);
  });

  it.each<[WorkerFailureReason, string, RegExp]>([
    ["timeout", "fetch_failed", /too large or complex to read automatically\. Open the posting in your browser/],
    ["memory", "fetch_failed", /too large or complex to read automatically/],
    ["busy", "overloaded", /busy/],
    ["aborted", "bad_request", /cancelled/],
    ["crashed", "fetch_failed", /could not be read\. Open the posting in your browser/],
  ])("turns a reader that fails with %s into a %s error", async (reason, code, message) => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const err = await fetchJobPosting("https://example.com/job", {
      fetcher: fetcher({ body: page, contentType: "text/html" }),
      extractHtml: async () => {
        throw new WorkerFailure(reason);
      },
    }).catch((e: unknown) => e);
    spy.mockRestore();
    expect(err).toBeInstanceOf(IngestError);
    expect((err as IngestError).code).toBe(code);
    expect((err as IngestError).message).toMatch(message);
  });
});
