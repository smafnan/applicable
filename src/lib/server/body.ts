/**
 * Request bodies, read with a size limit before anything is parsed. Route
 * handlers get no body limit from Next.js, and req.json() / req.formData()
 * buffer the whole body first, so a client could otherwise make the server
 * hold gigabytes.
 */
import type { ApiErrorBody } from "../api-types";

export const KB = 1024;
export const MB = 1024 * KB;

/** A request the route refuses; `body` is safe to show to the user. */
export class RequestError extends Error {
  readonly body: ApiErrorBody;
  constructor(body: ApiErrorBody) {
    super(body.message);
    this.name = "RequestError";
    this.body = body;
  }
}

const INCOMPLETE: ApiErrorBody = { code: "bad_request", message: "The request was incomplete. Reload the page and try again." };

/** The media type of the body, lower case, without parameters. */
export function mediaTypeOf(req: Request): string {
  return (req.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
}

/**
 * Reads the whole body as bytes. Refuses it with "too_large" when
 * Content-Length announces more than `maxBytes`, or as soon as the bytes
 * received pass `maxBytes` (a chunked body announces no length).
 */
export async function readBodyLimited(req: Request, maxBytes: number, tooLargeMessage?: string): Promise<Uint8Array<ArrayBuffer>> {
  const tooLarge = () =>
    new RequestError({
      code: "too_large",
      message: tooLargeMessage ?? `The request is larger than ${Math.round(maxBytes / MB) || 1} MB, which is more than this step accepts.`,
    });
  const declared = Number(req.headers.get("content-length") ?? "");
  if (declared > maxBytes) throw tooLarge();
  if (!req.body) return new Uint8Array(0);

  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        await reader.cancel().catch(() => {});
        throw tooLarge();
      }
      chunks.push(value);
    }
  } catch (err) {
    if (err instanceof RequestError) throw err;
    throw new RequestError(INCOMPLETE);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

/**
 * Reads a JSON body of at most `maxBytes`. The body must be labelled
 * application/json: a web page cannot send that to another site without a
 * CORS preflight, which this app never grants (see checkAccess).
 */
export async function readJsonBody(req: Request, maxBytes: number, tooLargeMessage?: string): Promise<unknown> {
  if (mediaTypeOf(req) !== "application/json") {
    throw new RequestError({ code: "bad_request", message: "The request must be sent as JSON (Content-Type: application/json)." });
  }
  const bytes = await readBodyLimited(req, maxBytes, tooLargeMessage);
  try {
    return JSON.parse(new TextDecoder("utf-8").decode(bytes));
  } catch {
    throw new RequestError(INCOMPLETE);
  }
}

/** Reads a multipart/form-data body of at most `maxBytes` (file plus form overhead). */
export async function readFormBody(req: Request, maxBytes: number, tooLargeMessage?: string): Promise<FormData> {
  const type = req.headers.get("content-type") ?? "";
  if (mediaTypeOf(req) !== "multipart/form-data") {
    throw new RequestError({ code: "bad_request", message: "The file must be sent as a form upload (Content-Type: multipart/form-data)." });
  }
  const bytes = await readBodyLimited(req, maxBytes, tooLargeMessage);
  try {
    return await new Response(bytes, { headers: { "content-type": type } }).formData();
  } catch {
    throw new RequestError(INCOMPLETE);
  }
}
