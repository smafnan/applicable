import { describe, expect, it } from "vitest";
import { MB, readBodyLimited, readFormBody, readJsonBody, RequestError } from "./body";

const URL_ = "http://localhost:3000/api/x";

/** A body stream that yields `chunks` chunks of `size` bytes and counts how many were pulled. */
function counted(chunks: number, size: number) {
  const state = { pulled: 0, cancelled: false };
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (state.pulled >= chunks) return controller.close();
      state.pulled++;
      controller.enqueue(new Uint8Array(size).fill(0x20));
    },
    cancel() {
      state.cancelled = true;
    },
  });
  return { stream, state };
}

function post(body: BodyInit | null, headers: Record<string, string> = {}): Request {
  return new Request(URL_, { method: "POST", body, headers, duplex: "half" } as RequestInit);
}

/**
 * A multipart request whose body is already in memory, as it is when it comes
 * in over the network. A request built straight from FormData streams the
 * form lazily, and when the size limit cancels that stream part-way, Node's
 * own fetch code throws an unhandled ERR_INVALID_STATE (seen on Node 24).
 */
async function multipart(form: FormData): Promise<Request> {
  const encoded = new Response(form);
  const body = new Uint8Array(await encoded.arrayBuffer());
  return post(body, { "content-type": encoded.headers.get("content-type") ?? "" });
}

async function refusal(promise: Promise<unknown>): Promise<RequestError> {
  const err = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(RequestError);
  return err as RequestError;
}

describe("readBodyLimited", () => {
  it("returns a body within the limit", async () => {
    const bytes = await readBodyLimited(post("hello"), 10);
    expect(new TextDecoder().decode(bytes)).toBe("hello");
  });

  it("refuses an announced Content-Length over the limit without reading the body", async () => {
    const { stream, state } = counted(1000, 1024);
    const err = await refusal(readBodyLimited(post(stream, { "content-length": String(1000 * 1024) }), 64 * 1024, "Too big."));
    expect(err.body).toEqual({ code: "too_large", message: "Too big." });
    expect(state.pulled).toBeLessThanOrEqual(1);
  });

  it("stops reading a chunked body as soon as it passes the limit", async () => {
    // 1 GB announced by nobody: the reader must give up after about 64 KB.
    const { stream, state } = counted(1_000_000, 1024);
    const err = await refusal(readBodyLimited(post(stream), 64 * 1024));
    expect(err.body.code).toBe("too_large");
    expect(state.pulled).toBeLessThan(80);
    expect(state.cancelled).toBe(true);
  });
});

describe("readJsonBody", () => {
  it("parses JSON sent as application/json", async () => {
    const body = await readJsonBody(post(JSON.stringify({ text: "héllo" }), { "content-type": "application/json; charset=utf-8" }), MB);
    expect(body).toEqual({ text: "héllo" });
  });

  it("refuses other content types, as a cross-site form or no-cors fetch would send", async () => {
    for (const type of ["text/plain;charset=UTF-8", "application/x-www-form-urlencoded", ""]) {
      const err = await refusal(readJsonBody(post('{"text":"x"}', type ? { "content-type": type } : {}), MB));
      expect(err.body.code).toBe("bad_request");
    }
  });

  it("refuses malformed JSON and oversized JSON", async () => {
    expect((await refusal(readJsonBody(post("{oops", { "content-type": "application/json" }), MB))).body.code).toBe("bad_request");
    const big = JSON.stringify({ text: "x".repeat(2 * MB) });
    expect((await refusal(readJsonBody(post(big, { "content-type": "application/json" }), MB))).body.code).toBe("too_large");
  });
});

describe("readFormBody", () => {
  it("parses a multipart upload within the limit", async () => {
    const form = new FormData();
    form.append("file", new File([new Uint8Array(1000).fill(65)], "cv.txt", { type: "text/plain" }));
    const req = new Request(URL_, { method: "POST", body: form });
    const file = (await readFormBody(req, MB)).get("file");
    expect(file).toBeInstanceOf(File);
    expect((file as File).name).toBe("cv.txt");
    expect((file as File).size).toBe(1000);
  });

  it("refuses an upload over the limit and a body that is not multipart", async () => {
    const form = new FormData();
    form.append("file", new File([new Uint8Array(3 * MB)], "cv.pdf"));
    expect((await refusal(readFormBody(await multipart(form), 2 * MB))).body.code).toBe("too_large");
    expect((await refusal(readFormBody(post("x", { "content-type": "text/plain" }), MB))).body.code).toBe("bad_request");
  });
});
