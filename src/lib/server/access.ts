/**
 * Request guards run first by every API route that does work:
 *
 * - Other websites are refused (see `checkOrigin`).
 * - Optional access code: when APP_ACCESS_CODE is set, every API route
 *   requires the same code in the `x-access-code` header, so a public
 *   deployment cannot be used (or its server API key spent) by strangers.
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

const OTHER_SITE: ApiErrorBody = {
  code: "access_denied",
  message: "Requests from other websites are not accepted. Open the app itself to use it.",
};

function hostOf(url: string): string | null {
  try {
    return new URL(url).host.toLowerCase();
  } catch {
    return null;
  }
}

/**
 * Refuses requests that a page on another website made the visitor's browser
 * send. Such a page cannot read the answer, but it could still spend the
 * server's API key, for example of an instance running on localhost or an
 * intranet without an access code. The rule:
 *
 * 1. Sec-Fetch-Site, which browsers set and page scripts cannot change, must
 *    be "same-origin" (the app's own pages) or "none" (typed by the user).
 *    It wins when present, so a proxy that rewrites Host does not matter.
 * 2. Without it (older browsers), an Origin header, which browsers send with
 *    every POST, must name this server's host.
 * 3. A request with neither header did not come from a web page (curl,
 *    another server) and passes; the access code still applies to it.
 *
 * The body readers in ./body.ts add the second half: bodies must be JSON or
 * multipart, and a page cannot send JSON to another site without a CORS
 * preflight, which this app never grants.
 */
export function checkOrigin(req: Request): ApiErrorBody | null {
  const fetchSite = req.headers.get("sec-fetch-site")?.trim().toLowerCase();
  if (fetchSite) return fetchSite === "same-origin" || fetchSite === "none" ? null : OTHER_SITE;
  const origin = req.headers.get("origin")?.trim();
  if (!origin) return null;
  const from = hostOf(origin);
  const own = [req.headers.get("x-forwarded-host")?.split(",")[0], req.headers.get("host"), hostOf(req.url)]
    .map((h) => h?.trim().toLowerCase())
    .filter(Boolean);
  return from && own.includes(from) ? null : OTHER_SITE;
}

/** Returns an error body when the request may not proceed, else null. */
export function checkAccess(req: Request): ApiErrorBody | null {
  const foreign = checkOrigin(req);
  if (foreign) return foreign;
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
    case "engine_unavailable":
      return 503;
    default:
      return 500;
  }
}

export function jsonError(body: ApiErrorBody): Response {
  return Response.json(body, { status: statusForError(body.code), headers: { "Cache-Control": "no-store" } });
}
