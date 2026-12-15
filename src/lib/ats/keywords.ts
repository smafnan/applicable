/**
 * Turns the model's proposed keyword list into the final, trustworthy one:
 * every keyword must really be in the posting, duplicates merge, and
 * frequency, weight, id and evidence are computed here, not by the model.
 */
import type { JobKeyword, KeywordCategory, KeywordImportance } from "@/lib/types";
import { findKeyword, indexText, samePhrase, snippetAround, type TextIndex } from "./match";
import { phraseKey, wordLength } from "./normalize";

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

/** Categories the model uses for products and technologies. */
const NAME_CATEGORIES = new Set<KeywordCategory>(["tool", "hard_skill"]);

/**
 * A product name that opens a line of the posting: "React and TypeScript
 * experience", "Snowflake experience preferred". The matcher reads a
 * capitalised everyday word at the start of a sentence as that word, which is
 * the careful reading of a CV. Here two things say otherwise: the model has
 * classed the term as a product, and the posting writes it with its capital at
 * the head of a line. Used for the posting only, never for a profile or a CV.
 */
function lineOpeningName(text: string, term: string, category: KeywordCategory): { count: number; first: number } | null {
  if (!NAME_CATEGORIES.has(category) || !/^\p{Lu}[\p{L}\p{N}.+#-]*$/u.test(term)) return null;
  const name = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const opening = new RegExp(`(?:^|\\n)[ \\t]*(?:[-•*·–—]|\\d+[.)])?[ \\t]*(${name})(?![\\p{L}\\p{N}])`, "gu");
  let count = 0;
  let first = -1;
  for (const m of text.matchAll(opening)) {
    count++;
    if (first < 0) first = m.index + m[0].length - m[1].length;
  }
  return count ? { count, first } : null;
}

function locate(idx: TextIndex, raw: RawKeyword): Draft | null {
  const term = raw.term.replace(/\s+/g, " ").trim().replace(/^[-•*\s]+|[.,;:\s]+$/g, "");
  if (!term || term.length > 60) return null;
  // a run of Chinese or Japanese counts one word per two characters
  const length = wordLength(term);
  if (length === 0 || length > 6) return null;
  if (GENERIC.has(term.toLowerCase())) return null;
  const category = raw.category ?? "hard_skill";
  const variants = [...new Set((raw.variants ?? []).map((v) => v.replace(/\s+/g, " ").trim()).filter(Boolean))].filter(
    (v) => v.length <= 60 && phraseKey(v) !== phraseKey(term),
  );
  let chosen = term;
  let rest = variants;
  let hit = findKeyword(idx, { term, variants, category, looseVariants: true });
  if (hit.count === 0) {
    const opening = lineOpeningName(idx.text, term, category);
    if (!opening) return null;
    return { term, variants, category, importance: raw.importance ?? "preferred", evidence: raw.evidence ?? "", count: opening.count, first: opening.first };
  }
  if (hit.exactCount === 0) {
    // The posting uses another form: make the posting's own wording the term.
    for (const v of variants) {
      const alt = findKeyword(idx, { term: v, variants: [term, ...variants.filter((x) => x !== v)], category, looseVariants: true });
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
    const again = findKeyword(idx, { term: same.term, variants: same.variants, category: same.category, looseVariants: true });
    // A name found only at the head of a line keeps the count it was found with.
    if (again.count > 0) {
      same.count = again.count;
      same.first = again.firstIndex;
    }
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
