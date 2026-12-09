/**
 * Which job keywords does the candidate's real record support?
 * Deterministic matching decides exact/variant; the AI may only add
 * "supported", and only with a quote that really is in the profile.
 */
import type { JobKeyword, KeywordMatch, MasterProfile } from "@/lib/types";
import { findKeyword, indexText, snippetAround } from "./match";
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

/** Is `quote` (ellipses allowed between fragments) really present in `text`? */
export function isVerbatimQuote(quote: string, text: string): boolean {
  const flat = squash(text);
  const parts = squash(quote)
    .replace(/^["']+|["']+$/g, "")
    .split("...")
    .map((p) => p.replace(/^[\s"',.;:]+|[\s"',.;:]+$/g, ""))
    .filter(Boolean);
  if (parts.length === 0 || parts.join(" ").length < 12) return false;
  return parts.every((p) => flat.includes(p));
}

/**
 * Combine deterministic matches with the AI's semantic judgement. The AI can
 * upgrade a gap to "supported" only with verified quoted evidence; it can
 * never downgrade or invent an exact match.
 */
export function mergeMatches(deterministic: KeywordMatch[], ai: KeywordMatch[], profile: MasterProfile): KeywordMatch[] {
  const text = profileToPlainText(profile);
  const byId = new Map(ai.map((m) => [m.keywordId, m]));
  return deterministic.map((d) => {
    if (d.status !== "missing") return d;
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
