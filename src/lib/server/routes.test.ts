import { afterEach, describe, expect, it, vi } from "vitest";
import { POST as analyzeDesign } from "@/app/api/design/analyze/route";
import { POST as analyzeJob } from "@/app/api/job/analyze/route";
import { POST as fetchJob } from "@/app/api/job/fetch/route";
import { POST as parseProfile } from "@/app/api/profile/parse/route";
import { POST as tailor } from "@/app/api/tailor/route";
import { MB } from "./body";

const KEY = { "x-anthropic-key": "sk-ant-fake-0000000000000000000000000000000000" };

function post(path: string, body: BodyInit | null, headers: Record<string, string> = {}): Request {
  return new Request(`http://localhost:3000${path}`, { method: "POST", body, headers: { host: "localhost:3000", ...headers }, duplex: "half" } as RequestInit);
}

/** A body of `total` bytes sent in 64 KB chunks with no Content-Length; counts the chunks read. */
function chunked(total: number) {
  const state = { pulled: 0 };
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (state.pulled * 65536 >= total) return controller.close();
      state.pulled++;
      controller.enqueue(new Uint8Array(65536).fill(0x20));
    },
  });
  return { stream, state };
}

async function error(res: Response): Promise<{ status: number; code: string; message: string }> {
  const body = (await res.json()) as { code: string; message: string };
  return { status: res.status, ...body };
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("API routes refuse cross-site requests", () => {
  it("on the AI routes, before any model call", async () => {
    const res = await analyzeJob(post("/api/job/analyze", JSON.stringify({ text: "x" }), { ...KEY, "content-type": "application/json", "sec-fetch-site": "cross-site" }));
    expect(await error(res)).toMatchObject({ status: 403, code: "access_denied" });
  });

  it("on the job fetcher and the upload routes", async () => {
    const headers = { origin: "https://evil.example", "content-type": "multipart/form-data; boundary=x" };
    expect((await fetchJob(post("/api/job/fetch", "{}", { ...headers, "content-type": "application/json" }))).status).toBe(403);
    expect((await parseProfile(post("/api/profile/parse", "--x--", { ...KEY, ...headers }))).status).toBe(403);
    expect((await analyzeDesign(post("/api/design/analyze", "--x--", { ...KEY, ...headers }))).status).toBe(403);
  });

  it("refuses a body a cross-site form or no-cors fetch could send (text/plain)", async () => {
    const body = JSON.stringify({ text: "Senior analyst wanted" });
    const res = await analyzeJob(post("/api/job/analyze", body, { ...KEY, "content-type": "text/plain;charset=UTF-8" }));
    expect(await error(res)).toMatchObject({ status: 400, code: "bad_request" });
    expect((await fetchJob(post("/api/job/fetch", JSON.stringify({ url: "https://example.com" }), { "content-type": "text/plain" }))).status).toBe(400);
    expect((await parseProfile(post("/api/profile/parse", body, { ...KEY, "content-type": "text/plain" }))).status).toBe(400);
  });

  it("still serves a server-to-server caller that presents the access code", async () => {
    vi.stubEnv("APP_ACCESS_CODE", "open-sesame");
    const body = JSON.stringify({ url: "x" });
    expect((await fetchJob(post("/api/job/fetch", body, { "content-type": "application/json" }))).status).toBe(403);
    // Past the guards: the 4-character minimum of the URL is what refuses it.
    const res = await fetchJob(post("/api/job/fetch", body, { "content-type": "application/json", "x-access-code": "open-sesame" }));
    expect(await error(res)).toMatchObject({ status: 400, message: "Enter the web address of the job posting." });
  });
});

describe("API routes limit body size before parsing", () => {
  it("refuses a large announced body on the job fetcher without reading it", async () => {
    const { stream, state } = chunked(64 * MB);
    const res = await fetchJob(post("/api/job/fetch", stream, { "content-type": "application/json", "content-length": String(64 * MB) }));
    expect(await error(res)).toMatchObject({ status: 413, code: "too_large" });
    expect(state.pulled).toBeLessThanOrEqual(1);
  });

  it("stops reading an unannounced JSON body past the route's limit", async () => {
    const { stream, state } = chunked(200 * MB);
    const res = await tailor(post("/api/tailor", stream, { ...KEY, "content-type": "application/json" }));
    expect(await error(res)).toMatchObject({ status: 413, code: "too_large" });
    expect(state.pulled * 65536).toBeLessThan(9 * MB);
  });

  it("stops reading an upload past 11 MB", async () => {
    const { stream, state } = chunked(200 * MB);
    const res = await parseProfile(post("/api/profile/parse", stream, { ...KEY, "content-type": "multipart/form-data; boundary=x" }));
    expect(await error(res)).toMatchObject({ status: 413, code: "too_large", message: "That file is larger than 10 MB. Upload a smaller version." });
    expect(state.pulled * 65536).toBeLessThan(12 * MB);
    const design = chunked(200 * MB);
    expect((await analyzeDesign(post("/api/design/analyze", design.stream, { ...KEY, "content-type": "multipart/form-data; boundary=x" }))).status).toBe(413);
    expect(design.state.pulled * 65536).toBeLessThan(12 * MB);
  });
});
