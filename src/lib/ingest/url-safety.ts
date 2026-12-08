/**
 * SSRF guard for URLs that come from the user (or from a redirect of one).
 *
 * Two layers, both required:
 *  1. `checkUrl` — syntactic rules on the parsed URL: scheme, credentials,
 *     port, internal-looking host names, and IP literals.
 *  2. `resolvePublicHost` — the host name's DNS answers must all be public.
 *     The caller then connects to exactly those addresses (see safe-fetch.ts),
 *     so a second, different DNS answer can never be used.
 *
 * Everything works on the WHATWG `URL` object, never on the raw string, so
 * the URL that is validated is byte-for-byte the URL that is fetched. The
 * WHATWG parser also canonicalises numeric IPv4 spellings (`2130706433`,
 * `0x7f.1`, `017700000001`, `127.1`) to dotted-quad before we look at them.
 */
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import ipaddr from "ipaddr.js";

export type UrlSafetyReason = "invalid" | "blocked";

export class UrlSafetyError extends Error {
  readonly reason: UrlSafetyReason;
  constructor(reason: UrlSafetyReason, message: string) {
    super(message);
    this.name = "UrlSafetyError";
    this.reason = reason;
  }
}

export interface ResolvedAddress {
  address: string;
  family: 4 | 6;
}

export type HostResolver = (hostname: string) => Promise<ResolvedAddress[]>;

/**
 * What counts as fetchable. Production code always uses `PUBLIC_ONLY`; the
 * relaxations exist solely for unit tests that talk to a local server.
 */
export interface UrlPolicy {
  /** Treat these exact addresses as public. */
  allowAddresses?: readonly string[];
  /** Skip the port allow-list. */
  allowAnyPort?: boolean;
  /** Replace the system resolver. */
  resolver?: HostResolver;
}

export const PUBLIC_ONLY: UrlPolicy = Object.freeze({});

const MAX_URL_LENGTH = 2048;
const ALLOWED_PORTS = new Set(["", "80", "443", "8080", "8443"]);

const BLOCKED_HOSTNAMES = new Set(["localhost", "ip6-localhost", "ip6-loopback", "broadcasthost"]);
/** Special-use and conventional private-network suffixes; none can host a public job posting. */
const BLOCKED_SUFFIXES = [
  ".localhost",
  ".local",
  ".localdomain",
  ".internal",
  ".intranet",
  ".private",
  ".corp",
  ".home",
  ".lan",
  ".arpa",
  ".onion",
];

const GLOBAL_UNICAST_V6 = ipaddr.parseCIDR("2000::/3");

/**
 * True only for globally routable unicast addresses. Fails closed: anything
 * unparseable or in a special-purpose range is not public.
 */
export function isPublicAddress(address: string): boolean {
  let parsed: ipaddr.IPv4 | ipaddr.IPv6;
  try {
    parsed = ipaddr.parse(address);
  } catch {
    return false;
  }
  if (parsed.kind() === "ipv4") return parsed.range() === "unicast";

  const v6 = parsed as ipaddr.IPv6;
  if (v6.zoneId) return false;
  // ::ffff:a.b.c.d reaches the IPv4 host a.b.c.d, so judge it as that.
  if (v6.isIPv4MappedAddress()) return v6.toIPv4Address().range() === "unicast";
  // Requiring 2000::/3 also rules out ::/96 (IPv4-compatible), NAT64, ULA,
  // link-local and site-local; range() then removes 6to4, Teredo and the
  // documentation/benchmarking blocks inside 2000::/3.
  return v6.match(GLOBAL_UNICAST_V6) && v6.range() === "unicast";
}

function addressAllowed(address: string, policy: UrlPolicy): boolean {
  return policy.allowAddresses?.includes(address) === true || isPublicAddress(address);
}

const PRIVATE_ADDRESS_MESSAGE = "This link points to a private or local network address.";

/** Host name without IPv6 brackets or a trailing root dot. */
export function bareHostname(url: URL): string {
  return url.hostname.replace(/^\[|\]$/g, "").replace(/\.$/, "");
}

/**
 * Parses and validates a URL. Returns the parsed URL (use its `href`, not the
 * input string) or throws `UrlSafetyError`.
 */
export function checkUrl(raw: string, policy: UrlPolicy): URL {
  if (raw.length > MAX_URL_LENGTH) throw new UrlSafetyError("invalid", "This link is too long.");

  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new UrlSafetyError("invalid", "This is not a valid web address.");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new UrlSafetyError("invalid", "Only http and https links are supported.");
  }
  if (url.username || url.password) {
    throw new UrlSafetyError("invalid", "Links that contain a user name or password are not supported.");
  }
  if (!policy.allowAnyPort && !ALLOWED_PORTS.has(url.port)) {
    throw new UrlSafetyError("blocked", "This link uses an unusual port, which is not supported.");
  }

  const host = bareHostname(url);
  if (!host) throw new UrlSafetyError("invalid", "This is not a valid web address.");

  if (isIP(host)) {
    if (!addressAllowed(host, policy)) throw new UrlSafetyError("blocked", PRIVATE_ADDRESS_MESSAGE);
    return url;
  }
  // The parser turns every numeric IPv4 spelling into a dotted quad. If a
  // host still ends in a number here, some other resolver might read it as
  // an address; refuse rather than guess.
  if (/(^|\.)(0x[0-9a-f]*|\d+)$/i.test(host)) {
    throw new UrlSafetyError("blocked", PRIVATE_ADDRESS_MESSAGE);
  }
  if (!host.includes(".") || BLOCKED_HOSTNAMES.has(host) || BLOCKED_SUFFIXES.some((s) => host.endsWith(s))) {
    throw new UrlSafetyError("blocked", "This link points to a local or internal host name.");
  }
  return url;
}

const systemResolver: HostResolver = async (hostname) => {
  const answers = await lookup(hostname, { all: true, verbatim: true });
  return answers.map((a) => ({ address: a.address, family: a.family === 6 ? 6 : 4 }));
};

/**
 * Resolves a host name and returns its addresses only if every one of them
 * is public. One private answer rejects the host: a name that resolves to
 * both public and private addresses is a classic rebinding setup.
 *
 * DNS failures are rethrown untouched (with their `code`, e.g. ENOTFOUND).
 */
export async function resolvePublicHost(hostname: string, policy: UrlPolicy): Promise<ResolvedAddress[]> {
  const addresses = await (policy.resolver ?? systemResolver)(hostname);
  if (addresses.length === 0) {
    throw Object.assign(new Error(`No addresses found for ${hostname}`), { code: "ENOTFOUND" });
  }
  if (!addresses.every((a) => addressAllowed(a.address, policy))) {
    throw new UrlSafetyError("blocked", PRIVATE_ADDRESS_MESSAGE);
  }
  return addresses;
}

/** Validates a user-supplied URL against the production policy. */
export function assertPublicUrl(raw: string): URL {
  return checkUrl(raw, PUBLIC_ONLY);
}
