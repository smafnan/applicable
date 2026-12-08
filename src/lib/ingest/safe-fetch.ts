/**
 * Fetches a user-supplied URL without letting it reach private networks.
 *
 * Direct connections: the host name is resolved once, every answer must be a
 * public address (url-safety.ts), and the socket is opened with a `lookup`
 * that returns exactly those validated answers — so DNS rebinding between
 * check and connect is impossible. Redirects are followed by hand and each
 * hop goes through the same validation.
 *
 * Behind an outbound proxy (HTTPS_PROXY / HTTP_PROXY, honouring NO_PROXY):
 * such deployments usually have no direct route to the internet, so the
 * request must go through the proxy, and it is the proxy — not this process —
 * that resolves the target name. Address pinning is therefore not possible.
 * The deliberate behaviour is:
 *   - URL rules (scheme, port, internal host names, private IP literals) are
 *     enforced exactly as for direct connections, on every hop;
 *   - the name is still resolved locally as a pre-check and the request is
 *     refused if any answer is private; a local DNS failure is tolerated,
 *     because proxied environments often cannot resolve public names at all;
 *   - the only socket this process opens is to the operator-configured proxy.
 * So this process never connects to a private address chosen by the user,
 * with or without a proxy. What the proxy itself may reach is governed by the
 * proxy's own egress policy, which is the network boundary in that setup.
 * An https URL uses HTTPS_PROXY (CONNECT tunnel, TLS verified end to end
 * against the target host name); an http URL uses HTTP_PROXY, and falls back
 * to a pinned direct connection when only HTTPS_PROXY is set.
 */
import http, { type IncomingMessage } from "node:http";
import https from "node:https";
import { isIP, type LookupFunction } from "node:net";
import type { Duplex } from "node:stream";
import tls from "node:tls";
import { urlToHttpOptions } from "node:url";
import { promisify } from "node:util";
import zlib from "node:zlib";
import ipaddr from "ipaddr.js";
import {
  bareHostname,
  checkUrl,
  PUBLIC_ONLY,
  resolvePublicHost,
  UrlSafetyError,
  type ResolvedAddress,
  type UrlPolicy,
} from "./url-safety";

export interface SafeFetchOptions {
  /** Budget for the whole operation including redirects. Default 15 s, max 30 s. */
  timeoutMs?: number;
  /** Cap on the decoded body. Default 3 MB, max 10 MB. */
  maxBytes?: number;
  /** Default and maximum: 5. */
  maxRedirects?: number;
  /** Extra request headers, e.g. `Accept`. */
  headers?: Record<string, string>;
}

export interface SafeFetchResult {
  status: number;
  /** URL of the response after redirects. */
  finalUrl: string;
  /** Raw Content-Type header, "" when absent. */
  contentType: string;
  /** Decoded (decompressed) body. */
  body: Uint8Array;
}

export type SafeFetchErrorKind =
  | "timeout"
  | "too_large"
  | "too_many_redirects"
  | "dns"
  | "tls"
  | "network"
  | "proxy"
  | "bad_response";

export class SafeFetchError extends Error {
  readonly kind: SafeFetchErrorKind;
  /** HTTP status the proxy answered a refused CONNECT with, when kind is "proxy". */
  readonly proxyStatus?: number;
  constructor(kind: SafeFetchErrorKind, message: string, options?: { cause?: unknown; proxyStatus?: number }) {
    super(message, { cause: options?.cause });
    this.name = "SafeFetchError";
    this.kind = kind;
    this.proxyStatus = options?.proxyStatus;
  }
}

const DEFAULT_TIMEOUT_MS = 15_000;
const MAX_TIMEOUT_MS = 30_000;
const DEFAULT_MAX_BYTES = 3 * 1024 * 1024;
const MAX_MAX_BYTES = 10 * 1024 * 1024;
const MAX_REDIRECTS = 5;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

const DEFAULT_HEADERS: Record<string, string> = {
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36",
  Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
  "Accept-Language": "en-US,en;q=0.9",
  "Accept-Encoding": "gzip, deflate, br",
};

type ProxyEnv = Readonly<Record<string, string | undefined>>;

interface FetchContext {
  policy: UrlPolicy;
  env: ProxyEnv;
  /** Extra trusted CA (tests only). */
  ca?: string;
}

interface HopResponse {
  status: number;
  location: string | undefined;
  contentType: string;
  body: Buffer;
}

/* ---------------- proxy selection ---------------- */

function noProxyMatches(url: URL, noProxy: string): boolean {
  const host = bareHostname(url).toLowerCase();
  const port = url.port || (url.protocol === "https:" ? "443" : "80");
  for (const raw of noProxy.split(/[\s,]+/)) {
    let entry = raw.trim().toLowerCase();
    if (!entry) continue;
    if (entry === "*") return true;
    if (isIP(host) && entry.includes("/")) {
      try {
        if (ipaddr.parse(host).match(ipaddr.parseCIDR(entry))) return true;
      } catch {
        // not a CIDR entry (or a different address family)
      }
      continue;
    }
    const portMatch = /^(.*):(\d+)$/.exec(entry);
    if (portMatch && !isIP(entry)) {
      if (portMatch[2] !== port) continue;
      entry = portMatch[1];
    }
    entry = entry.replace(/^\*?\./, "");
    if (host === entry || host.endsWith(`.${entry}`)) return true;
  }
  return false;
}

function proxyFor(url: URL, env: ProxyEnv): URL | null {
  const configured =
    url.protocol === "https:" ? (env.HTTPS_PROXY ?? env.https_proxy) : (env.HTTP_PROXY ?? env.http_proxy);
  if (!configured?.trim()) return null;
  if (noProxyMatches(url, env.NO_PROXY ?? env.no_proxy ?? "")) return null;
  let proxy: URL;
  try {
    proxy = new URL(configured.trim());
  } catch {
    throw new SafeFetchError("proxy", "The server's outbound proxy setting is not a valid URL.");
  }
  if (proxy.protocol !== "http:" && proxy.protocol !== "https:") {
    throw new SafeFetchError("proxy", `The server's outbound proxy uses an unsupported scheme (${proxy.protocol}).`);
  }
  return proxy;
}

function proxyAuthHeader(proxy: URL): Record<string, string> {
  if (!proxy.username) return {};
  const credentials = `${decodeURIComponent(proxy.username)}:${decodeURIComponent(proxy.password)}`;
  return { "Proxy-Authorization": `Basic ${Buffer.from(credentials).toString("base64")}` };
}

function proxyEndpoint(proxy: URL): { host: string; port: number } {
  return { host: bareHostname(proxy), port: Number(proxy.port) || (proxy.protocol === "https:" ? 443 : 80) };
}

/* ---------------- one request ---------------- */

function pinnedLookup(addresses: ResolvedAddress[]): LookupFunction {
  return (_hostname, options, callback) => {
    const sameFamily = addresses.filter((a) => a.family === options.family);
    const usable = sameFamily.length > 0 ? sameFamily : addresses;
    if (options.all) callback(null, usable);
    else callback(null, usable[0].address, usable[0].family);
  };
}

function abortable<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(signal.reason);
    if (signal.aborted) return onAbort();
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener("abort", onAbort));
  });
}

function openTunnel(proxy: URL, target: URL, ctx: FetchContext, signal: AbortSignal): Promise<Duplex> {
  return new Promise<Duplex>((resolve, reject) => {
    const authority = `${target.hostname}:${target.port || "443"}`;
    const transport = proxy.protocol === "https:" ? https : http;
    const req = transport.request({
      ...proxyEndpoint(proxy),
      method: "CONNECT",
      path: authority,
      headers: { Host: authority, ...proxyAuthHeader(proxy) },
      agent: false,
      signal,
      ca: ctx.ca,
    });
    req.once("connect", (res, socket) => {
      // Keep a listener until TLS takes the socket over, so a late reset cannot crash the process.
      socket.on("error", () => {});
      if (res.statusCode === 200) return resolve(socket);
      socket.destroy();
      reject(
        new SafeFetchError("proxy", `The outbound proxy refused the connection (HTTP ${res.statusCode}).`, {
          proxyStatus: res.statusCode,
        }),
      );
    });
    req.on("error", reject);
    req.end();
  });
}

async function sendRequest(
  url: URL,
  headers: Record<string, string>,
  ctx: FetchContext,
  signal: AbortSignal,
): Promise<IncomingMessage> {
  const host = bareHostname(url);
  const proxy = proxyFor(url, ctx.env);
  const base = { method: "GET", headers, agent: false as const, signal, ca: ctx.ca };

  let req: http.ClientRequest;
  if (!proxy) {
    const addresses = isIP(host) ? null : await abortable(resolvePublicHost(host, ctx.policy), signal);
    const transport = url.protocol === "https:" ? https : http;
    req = transport.request({
      ...urlToHttpOptions(url),
      ...base,
      ...(addresses ? { lookup: pinnedLookup(addresses) } : {}),
    });
  } else {
    if (!isIP(host)) {
      // Pre-check only: the proxy does the real resolution (see file header).
      await abortable(resolvePublicHost(host, ctx.policy), signal).catch((err: unknown) => {
        if (err instanceof UrlSafetyError || signal.aborted) throw err;
      });
    }
    if (url.protocol === "https:") {
      const tunnel = await openTunnel(proxy, url, ctx, signal);
      req = https.request({
        ...urlToHttpOptions(url),
        ...base,
        createConnection: () =>
          tls.connect({ socket: tunnel, host, servername: isIP(host) ? undefined : host, ca: ctx.ca }),
      });
    } else {
      const transport = proxy.protocol === "https:" ? https : http;
      req = transport.request({
        ...proxyEndpoint(proxy),
        ...base,
        path: url.href,
        headers: { ...headers, Host: url.host, ...proxyAuthHeader(proxy) },
      });
    }
  }

  return new Promise<IncomingMessage>((resolve, reject) => {
    req.once("response", resolve);
    req.on("error", reject);
    req.end();
  });
}

function readBody(res: IncomingMessage, maxBytes: number): Promise<Buffer> {
  return new Promise<Buffer>((resolve, reject) => {
    const tooLarge = () => new SafeFetchError("too_large", "The page is too large to process.");
    if (Number(res.headers["content-length"]) > maxBytes) {
      res.destroy();
      return reject(tooLarge());
    }
    const chunks: Buffer[] = [];
    let size = 0;
    res.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > maxBytes) {
        res.destroy();
        reject(tooLarge());
        return;
      }
      chunks.push(chunk);
    });
    res.once("end", () => resolve(Buffer.concat(chunks)));
    res.on("error", reject);
    res.once("close", () => {
      if (!res.complete) {
        reject(new SafeFetchError("network", "The connection was closed before the page finished loading."));
      }
    });
  });
}

const gunzip = promisify(zlib.gunzip);
const inflate = promisify(zlib.inflate);
const inflateRaw = promisify(zlib.inflateRaw);
const brotliDecompress = promisify(zlib.brotliDecompress);

async function decompressOnce(encoding: string, data: Buffer, maxBytes: number): Promise<Buffer> {
  const options = { maxOutputLength: maxBytes };
  switch (encoding) {
    case "gzip":
    case "x-gzip":
      return gunzip(data, options);
    case "br":
      return brotliDecompress(data, options);
    case "deflate":
      // Some servers send raw deflate streams without the zlib wrapper.
      return inflate(data, options).catch(() => inflateRaw(data, options));
    default:
      throw new SafeFetchError("bad_response", `The site answered with an unsupported encoding (${encoding}).`);
  }
}

async function decompress(data: Buffer, contentEncoding: string | undefined, maxBytes: number): Promise<Buffer> {
  if (data.length === 0) return data;
  const encodings = (contentEncoding ?? "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter((e) => e && e !== "identity");
  let out = data;
  for (const encoding of encodings.reverse()) {
    try {
      out = await decompressOnce(encoding, out, maxBytes);
    } catch (err) {
      if (err instanceof SafeFetchError) throw err;
      if (errorCode(err) === "ERR_BUFFER_TOO_LARGE") {
        throw new SafeFetchError("too_large", "The page is too large to process.");
      }
      throw new SafeFetchError("bad_response", "The site's response could not be decoded.", { cause: err });
    }
  }
  return out;
}

async function fetchHop(
  url: URL,
  headers: Record<string, string>,
  maxBytes: number,
  ctx: FetchContext,
  signal: AbortSignal,
): Promise<HopResponse> {
  const res = await sendRequest(url, headers, ctx, signal);
  const status = res.statusCode ?? 0;
  const location = res.headers.location;
  if (REDIRECT_STATUSES.has(status) && location) {
    res.destroy();
    return { status, location, contentType: "", body: Buffer.alloc(0) };
  }
  const raw = await readBody(res, maxBytes);
  const body = await decompress(raw, res.headers["content-encoding"], maxBytes);
  return { status, location: undefined, contentType: res.headers["content-type"] ?? "", body };
}

/* ---------------- errors ---------------- */

function errorCode(err: unknown): string {
  return typeof err === "object" && err !== null && "code" in err ? String(err.code) : "";
}

function classify(err: unknown): Error {
  if (err instanceof SafeFetchError || err instanceof UrlSafetyError) return err;
  const code = errorCode(err);
  if (code === "ENOTFOUND" || code === "EAI_AGAIN" || code === "EAI_NODATA" || code === "EAI_NONAME") {
    return new SafeFetchError("dns", "The website's address could not be found.", { cause: err });
  }
  if (/CERT|SSL|TLS|SELF_SIGNED|UNABLE_TO_VERIFY|ALTNAME/.test(code)) {
    return new SafeFetchError("tls", "A secure connection to the website could not be established.", { cause: err });
  }
  return new SafeFetchError("network", "The website could not be reached.", { cause: err });
}

/* ---------------- entry points ---------------- */

function clamp(value: number | undefined, fallback: number, max: number): number {
  return value !== undefined && Number.isFinite(value) && value >= 0 ? Math.min(value, max) : fallback;
}

async function run(rawUrl: string, opts: SafeFetchOptions, ctx: FetchContext): Promise<SafeFetchResult> {
  const timeoutMs = clamp(opts.timeoutMs, DEFAULT_TIMEOUT_MS, MAX_TIMEOUT_MS);
  const maxBytes = clamp(opts.maxBytes, DEFAULT_MAX_BYTES, MAX_MAX_BYTES);
  const maxRedirects = clamp(opts.maxRedirects, MAX_REDIRECTS, MAX_REDIRECTS);
  const headers = { ...DEFAULT_HEADERS, ...opts.headers };

  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(new SafeFetchError("timeout", "The website took too long to respond.")),
    timeoutMs,
  );
  try {
    let url = checkUrl(rawUrl, ctx.policy);
    for (let redirects = 0; ; redirects++) {
      const hop = await fetchHop(url, headers, maxBytes, ctx, controller.signal);
      if (hop.location === undefined) {
        return { status: hop.status, finalUrl: url.href, contentType: hop.contentType, body: new Uint8Array(hop.body) };
      }
      if (redirects >= maxRedirects) {
        throw new SafeFetchError("too_many_redirects", "The link redirected too many times.");
      }
      let next: string;
      try {
        next = new URL(hop.location, url).href;
      } catch {
        throw new SafeFetchError("bad_response", "The site redirected to an invalid address.");
      }
      url = checkUrl(next, ctx.policy);
    }
  } catch (err) {
    throw controller.signal.aborted ? (controller.signal.reason as Error) : classify(err);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * GETs a public http(s) URL. Returns any HTTP status (the caller decides what
 * a 403 or 404 means). Throws `UrlSafetyError` for invalid or non-public
 * targets, including redirect targets, and `SafeFetchError` otherwise.
 */
export function safeFetch(url: string, opts: SafeFetchOptions = {}): Promise<SafeFetchResult> {
  return run(url, opts, { policy: PUBLIC_ONLY, env: process.env });
}

export interface SafeFetchTestOverrides extends UrlPolicy {
  /** Proxy environment to use instead of `process.env`. Default: no proxy. */
  env?: ProxyEnv;
  /** PEM certificate to trust for TLS to a local test server. */
  ca?: string;
}

/**
 * Test-only: builds a `safeFetch` with a relaxed policy so unit tests can
 * talk to a server on 127.0.0.1. It refuses to work outside the test runner,
 * and `safeFetch` itself takes no policy argument, so nothing a request sends
 * to the API can reach these relaxations.
 */
export function createSafeFetchForTests(overrides: SafeFetchTestOverrides): typeof safeFetch {
  if (process.env.NODE_ENV !== "test") {
    throw new Error("createSafeFetchForTests is only available under the test runner.");
  }
  const { env = {}, ca, ...policy } = overrides;
  return (url, opts = {}) => run(url, opts, { policy, env, ca });
}
