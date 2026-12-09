/**
 * Turns the model's proposed keyword list into the final, trustworthy one:
 * every keyword must really be in the posting, duplicates merge, and
 * frequency, weight, id and evidence are computed here, not by the model.
 */
import type { JobKeyword, KeywordCategory, KeywordImportance } from "@/lib/types";
import { findKeyword, indexText, samePhrase, snippetAround, type TextIndex } from "./match";
import { phraseKey, tokenizeDetailed } from "./normalize";

export interface RawKeyword {
  term: string;
  variants?: string[];
  category?: KeywordCategory;
  importance?: KeywordImportance;
  evidence?: string;
}

export const MAX_KEYWORDS = 45;

/** Words that are never useful keywords on their own. */
const GENERIC = new Set([
  "experience", "experienced", "work", "working", "team", "teams", "ability", "abilities", "skill", "skills",
  "knowledge", "strong", "excellent", "good", "great", "year", "years", "role", "job", "position", "candidate",
  "company", "business", "responsibility", "responsibilities", "requirement", "requirements", "qualification",
  "qualifications", "degree", "environment", "understanding", "proven", "track record", "plus", "etc", "other",
  "related field", "fast-paced", "fast paced", "passion", "passionate", "motivated", "self-starter", "opportunity",
  "benefits", "salary", "equal opportunity", "detail", "details", "day", "time", "full-time", "full time",
]);

const BASE: Record<KeywordImportance, number> = { must: 7, preferred: 4, bonus: 2 };
const RANK: Record<KeywordImportance, number> = { must: 3, preferred: 2, bonus: 1 };

function slug(term: string): string {
  const s = term
    .toLowerCase()
    .replace(/\+/g, "p")
    .replace(/#/g, "sharp")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return s.slice(0, 40) || "keyword";
}

const squash = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();

interface Draft {
  term: string;
  variants: string[];
  category: KeywordCategory;
  importance: KeywordImportance;
  evidence: string;
  count: number;
  first: number;
}

/**
 * Length of a term in words. A run of a script written without spaces
 * counts as one word per two characters, however it was segmented, so a
 * Chinese term is judged the same with or without Intl.Segmenter.
 */
function termLength(term: string): number {
  let words = 0;
  let run = 0;
  const toks = tokenizeDetailed(term);
  toks.forEach((t, i) => {
    if (!t.nospace) {
      words++;
      return;
    }
    run += t.raw.length;
    const next = toks[i + 1];
    if (!next || !next.nospace || next.start !== t.end) {
      words += Math.ceil(run / 2);
      run = 0;
    }
  });
  return words;
}

function locate(idx: TextIndex, raw: RawKeyword): Draft | null {
  const term = raw.term.replace(/\s+/g, " ").trim().replace(/^[-•*\s]+|[.,;:\s]+$/g, "");
  if (!term || term.length > 60) return null;
  const length = termLength(term);
  if (length === 0 || length > 6) return null;
  if (GENERIC.has(term.toLowerCase())) return null;
  const category = raw.category ?? "hard_skill";
  const variants = [...new Set((raw.variants ?? []).map((v) => v.replace(/\s+/g, " ").trim()).filter(Boolean))].filter(
    (v) => v.length <= 60 && phraseKey(v) !== phraseKey(term),
  );
  let chosen = term;
  let rest = variants;
  let hit = findKeyword(idx, { term, variants, category });
  if (hit.count === 0) return null;
  if (hit.exactCount === 0) {
    // The posting uses another form: make the posting's own wording the term.
    for (const v of variants) {
      const alt = findKeyword(idx, { term: v, variants: [term, ...variants.filter((x) => x !== v)], category });
      if (alt.exactCount > 0) {
        chosen = v;
        rest = [term, ...variants.filter((x) => x !== v)];
        hit = alt;
        break;
      }
    }
  }
  return {
    term: chosen,
    variants: rest,
    category,
    importance: raw.importance ?? "preferred",
    evidence: raw.evidence ?? "",
    count: hit.count,
    first: hit.firstIndex,
  };
}

export function finalizeKeywords(
  raw: RawKeyword[],
  jdText: string,
  opts: { title?: string; max?: number } = {},
): JobKeyword[] {
  const idx = indexText(jdText);
  const flatJd = squash(jdText);
  const merged: Draft[] = [];
  for (const r of raw) {
    const d = locate(idx, r);
    if (!d) continue;
    const same = merged.find(
      (m) => phraseKey(m.term) === phraseKey(d.term) || samePhrase(m.term, d.term) || m.variants.some((v) => phraseKey(v) === phraseKey(d.term)),
    );
    if (!same) {
      merged.push(d);
      continue;
    }
    for (const v of [d.term, ...d.variants]) {
      if (phraseKey(v) !== phraseKey(same.term) && !same.variants.some((x) => phraseKey(x) === phraseKey(v))) same.variants.push(v);
    }
    if (RANK[d.importance] > RANK[same.importance]) same.importance = d.importance;
    if (!same.evidence) same.evidence = d.evidence;
    const again = findKeyword(idx, { term: same.term, variants: same.variants, category: same.category });
    same.count = again.count;
    same.first = again.firstIndex;
  }

  const titleIdx = opts.title ? indexText(opts.title) : null;
  const length = Math.max(1, jdText.length);
  const ids = new Set<string>();
  const out = merged.map((d): JobKeyword & { first: number } => {
    let weight = BASE[d.importance];
    weight += Math.min(2, Math.max(0, d.count - 1));
    if (d.first >= 0 && d.first / length < 0.3) weight += 0.5;
    if (titleIdx && findKeyword(titleIdx, d).count > 0) weight += 1;
    if (d.category === "soft_skill") weight -= 2;
    if (d.category === "responsibility" || d.category === "qualification") weight -= 0.5;
    let id = `kw_${slug(d.term)}`;
    for (let n = 2; ids.has(id); n++) id = `kw_${slug(d.term)}-${n}`;
    ids.add(id);
    const quoted = d.evidence.replace(/\s+/g, " ").trim();
    const evidence = quoted && quoted.length <= 240 && flatJd.includes(squash(quoted)) ? quoted : snippetAround(jdText, d.first);
    return {
      id,
      term: d.term,
      variants: d.variants.slice(0, 8),
      category: d.category,
      importance: d.importance,
      weight: Math.min(10, Math.max(1, Math.round(weight))),
      frequency: d.count,
      evidence,
      first: d.first,
    };
  });
  out.sort((a, b) => b.weight - a.weight || RANK[b.importance] - RANK[a.importance] || a.first - b.first);
  return out.slice(0, opts.max ?? MAX_KEYWORDS).map(({ first: _first, ...k }) => k);
}
