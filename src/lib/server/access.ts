/**
 * Optional deployment guard. When APP_ACCESS_CODE is set, every API route
 * requires the same code in the `x-access-code` header, so a public
 * deployment cannot be used (or its server API key spent) by strangers.
 */
import { timingSafeEqual } from "node:crypto";
import { HEADER_ACCESS_CODE, type ApiErrorBody } from "../api-types";

export function accessCodeRequired(): boolean {
  return !!process.env.APP_ACCESS_CODE?.trim();
}

function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ab.length !== bb.length) return false;
  return timingSafeEqual(ab, bb);
}

/** Returns an error body when the request may not proceed, else null. */
export function checkAccess(req: Request): ApiErrorBody | null {
  const expected = process.env.APP_ACCESS_CODE?.trim();
  if (!expected) return null;
  const given = req.headers.get(HEADER_ACCESS_CODE)?.trim() ?? "";
  if (given && safeEqual(given, expected)) return null;
  return {
    code: "access_denied",
    message: "This deployment is protected. Enter the access code in Settings.",
  };
}

/** HTTP status for each API error code. */
export function statusForError(code: ApiErrorBody["code"]): number {
  switch (code) {
    case "no_api_key":
    case "invalid_api_key":
      return 401;
    case "access_denied":
      return 403;
    case "rate_limited":
      return 429;
    case "bad_request":
    case "unsupported_file":
      return 400;
    case "too_large":
      return 413;
    case "fetch_failed":
      return 422;
    case "timeout":
      return 504;
    case "overloaded":
      return 503;
    default:
      return 500;
  }
}

export function jsonError(body: ApiErrorBody): Response {
  return Response.json(body, { status: statusForError(body.code), headers: { "Cache-Control": "no-store" } });
}
