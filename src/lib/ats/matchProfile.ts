/**
 * Which job keywords does the candidate's real record support?
 * Deterministic matching decides exact/variant; the AI may only add
 * "supported", and only with a quote that really is in the profile.
 */
import type { JobKeyword, KeywordMatch, MasterProfile } from "@/lib/types";
import { findKeyword, indexText, productLikeKeyword, snippetAround } from "./match";
import { isNoSpaceChar, textWidth, wordLength } from "./normalize";
import { profileToPlainText } from "./text";

export function matchProfileKeywords(profile: MasterProfile, keywords: JobKeyword[]): KeywordMatch[] {
  const text = profileToPlainText(profile);
  const idx = indexText(text);
  return keywords.map((k) => {
    const hit = findKeyword(idx, k);
    if (hit.matchType === "none") return { keywordId: k.id, status: "missing", evidence: "" };
    return { keywordId: k.id, status: hit.matchType, evidence: snippetAround(text, hit.firstIndex) };
  });
}

const squash = (s: string) =>
  s
    .normalize("NFKC")
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[‐-―−]/g, "-")
    .replace(/…/g, "...")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();

/** At most this many fragments may be joined by an ellipsis. */
const MAX_FRAGMENTS = 3;
/** Lines longer than this are cut into sentences before fragments are looked up. */
const SPAN_MAX = 300;

/** A letter or digit of a spaced script: quotes must start and end on word boundaries. */
function isWordChar(ch: string | undefined): boolean {
  return !!ch && /[\p{L}\p{N}]/u.test(ch) && !isNoSpaceChar(ch);
}
function charBefore(s: string, i: number): string | undefined {
  if (i <= 0) return undefined;
  const c = s.charCodeAt(i - 1);
  return c >= 0xdc00 && c <= 0xdfff && i >= 2 ? s.slice(i - 2, i) : s[i - 1];
}
function charAt(s: string, i: number): string | undefined {
  const cp = s.codePointAt(i);
  return cp === undefined ? undefined : String.fromCodePoint(cp);
}
function lastChar(s: string): string | undefined {
  return charBefore(s, s.length);
}

/** First occurrence of `needle` in `hay` at or after `from` that starts and ends on a word boundary. */
function findOnBoundary(hay: string, needle: string, from: number): number {
  const startsWord = isWordChar(charAt(needle, 0));
  const endsWord = isWordChar(lastChar(needle));
  for (let at = hay.indexOf(needle, from); at !== -1; at = hay.indexOf(needle, at + 1)) {
    if (startsWord && isWordChar(charBefore(hay, at))) continue;
    if (endsWord && isWordChar(charAt(hay, at + needle.length))) continue;
    return at;
  }
  return -1;
}

/**
 * Sentence-sized spans of the profile: its lines, with a line that a PDF
 * import wrapped mid-sentence joined to its continuation, and long lines
 * cut into sentences.
 */
function quoteSpans(text: string): string[] {
  const lines: string[] = [];
  let open = false;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) {
      open = false;
      continue;
    }
    if (open && /^\p{Ll}/u.test(line)) lines[lines.length - 1] += " " + line;
    else lines.push(line);
    open = !/[.!?:;。！？]["')\]]*$/.test(line);
  }
  const spans: string[] = [];
  for (const line of lines) {
    const flat = squash(line);
    if (flat.length <= SPAN_MAX) spans.push(flat);
    else spans.push(...flat.split(/(?<=[.!?。！？]["')\]]*)\s+/));
  }
  return spans;
}

/**
 * Is `quote` really present in `text`? Either one contiguous passage (on
 * word boundaries), or at most three fragments joined by an ellipsis, each
 * at least three words (or 15 characters) long, in order, inside one line
 * or sentence of the text. Words picked from different lines do not count.
 */
export function isVerbatimQuote(quote: string, text: string): boolean {
  const parts = squash(quote)
    .replace(/^["'“”‘’]+|["'“”‘’]+$/g, "")
    .split(/\.{3,}/)
    .map((p) => p.replace(/^[\s"'“”‘’,.;:()[\]]+|[\s"'“”‘’,.;:()[\]]+$/g, ""))
    .filter(Boolean);
  if (parts.length === 0 || textWidth(parts.join(" ")) < 12) return false;
  if (parts.length === 1) return findOnBoundary(squash(text), parts[0], 0) !== -1;
  if (parts.length > MAX_FRAGMENTS) return false;
  if (!parts.every((p) => wordLength(p) >= 3 || textWidth(p) >= 15)) return false;
  return quoteSpans(text).some((span) => {
    let from = 0;
    for (const p of parts) {
      const at = findOnBoundary(span, p, from);
      if (at === -1) return false;
      from = at + p.length;
    }
    return true;
  });
}

/**
 * Combine deterministic matches with the AI's semantic judgement. The AI can
 * upgrade a gap to "supported" only with verified quoted evidence; it can
 * never downgrade or invent an exact match. Nor can it upgrade a name
 * (productLikeKeyword), whatever category it was given: "Power BI" is shown by
 * "Power BI", not by "Tableau".
 */
export function mergeMatches(deterministic: KeywordMatch[], ai: KeywordMatch[], profile: MasterProfile, keywords: readonly JobKeyword[] = []): KeywordMatch[] {
  const text = profileToPlainText(profile);
  const byId = new Map(ai.map((m) => [m.keywordId, m]));
  const names = new Set(keywords.filter((k) => productLikeKeyword(k)).map((k) => k.id));
  return deterministic.map((d) => {
    if (d.status !== "missing" || names.has(d.keywordId)) return d;
    const a = byId.get(d.keywordId);
    if (a && a.status !== "missing" && isVerbatimQuote(a.evidence, text)) {
      return { keywordId: d.keywordId, status: "supported", evidence: a.evidence.replace(/\s+/g, " ").trim() };
    }
    return d;
  });
}

const statusOf = (matches: KeywordMatch[]) => new Map(matches.map((m) => [m.keywordId, m.status]));

/** Keywords the CV is allowed to use: everything except gaps. */
export function usableKeywords(keywords: JobKeyword[], matches: KeywordMatch[]): JobKeyword[] {
  const s = statusOf(matches);
  return keywords.filter((k) => (s.get(k.id) ?? "missing") !== "missing");
}

/** Keywords the profile does not support: must never be written into the CV. */
export function gapKeywords(keywords: JobKeyword[], matches: KeywordMatch[]): JobKeyword[] {
  const s = statusOf(matches);
  return keywords.filter((k) => (s.get(k.id) ?? "missing") === "missing");
}
