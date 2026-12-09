/**
 * Which link and project addresses from a CV become real hyperlinks, on screen,
 * in the PDF and in the Word file. Only well-formed web (http/https) and email
 * (mailto) addresses do; anything else (free text such as "Portfolio on
 * request", other schemes) stays plain text, so no export carries a broken or
 * unsafe link target.
 */

const DOMAIN = /^(?:[a-z\d](?:[a-z\d-]*[a-z\d])?\.)+[a-z][a-z\d-]*[a-z\d]$/i;

function webAddress(url: string): string | undefined {
  try {
    const u = new URL(url);
    return (u.protocol === "http:" || u.protocol === "https:") && !u.username && !u.password && DOMAIN.test(u.hostname) ? url : undefined;
  } catch {
    return undefined;
  }
}

/** The link target for an address as written in a CV, or undefined to show it as plain text. */
export function linkHref(raw: string): string | undefined {
  const url = raw.trim();
  if (!url || /\s/.test(url)) return undefined;
  if (/^https?:\/\//i.test(url)) return webAddress(url);
  if (/^mailto:/i.test(url)) return /^mailto:[^@/?#:]+@[a-z\d.-]+\.[a-z]{2,}$/i.test(url) ? url : undefined;
  // "linkedin.com/in/jane": a domain, then optionally a path, query or fragment.
  if (/^[a-z\d.-]+\.[a-z]{2,}(?:[/?#]|$)/i.test(url)) return webAddress(`https://${url}`);
  return undefined;
}
