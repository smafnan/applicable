/**
 * Keyword detection on token boundaries.
 *
 * exact   = the posting's own wording is present (case, punctuation and a
 *           plural "s" aside)
 * variant = only another accepted form is present: acronym vs long form,
 *           synonym, alternate spelling, or the same word family
 *           ("forecast" for "forecasting")
 */
import { phraseKey, tokenizeDetailed, type Tok } from "./normalize";
import { expandVariants } from "./synonyms";

export interface KeywordHit {
  count: number;
  exactCount: number;
  variantCount: number;
  matchType: "exact" | "variant" | "none";
  /** Character offset of the first hit, or -1. */
  firstIndex: number;
}

export interface TextIndex {
  text: string;
  toks: Tok[];
}

const INDEX_CACHE = new Map<string, TextIndex>();
const INDEX_CACHE_MAX = 64;

export function indexText(text: string): TextIndex {
  const hit = INDEX_CACHE.get(text);
  if (hit) return hit;
  const idx: TextIndex = { text, toks: tokenizeDetailed(text) };
  if (INDEX_CACHE.size >= INDEX_CACHE_MAX) INDEX_CACHE.delete(INDEX_CACHE.keys().next().value as string);
  INDEX_CACHE.set(text, idx);
  return idx;
}

/** Technology names that are also ordinary English words: match only when capitalised as a name. */
const ORDINARY_WORD_NAMES = new Set([
  "go", "swift", "rust", "spark", "excel", "access", "word", "lean", "make", "chef", "puppet", "dart",
  "flask", "teams", "slack", "notion", "linear", "outlook", "express", "spring", "unity", "sketch", "shell",
  "rails", "crystal", "julia", "ada", "basic", "assembly", "pages", "numbers", "keynote", "ray", "beam",
  "hive", "pig", "storm", "salt", "helm", "vault", "camel", "ember", "meteor", "backbone", "foundation",
  "jest", "front", "sage", "mode", "origin", "prism", "canvas", "zoom", "box", "drive", "sheets", "docs",
  "slides", "forms", "square", "epic", "bridge", "focus", "target", "apex", "lightning", "flow", "medium",
  "ghost", "sanity", "bubble", "glide", "monday", "segment", "amplitude", "drift", "premiere", "audition",
  "dimension", "maple", "rhino", "blender", "nuke", "snowflake",
]);

/** Acronyms whose lowercase form is an everyday word: match only when written in capitals. */
const ACRONYM_WORDS = new Set([
  "ace", "acid", "act", "ad", "add", "age", "aid", "aim", "all", "am", "an", "and", "any", "are", "art",
  "as", "ask", "at", "bar", "base", "bash", "be", "bit", "bom", "by", "cad", "can", "cap", "care", "cat",
  "coo", "cop", "core", "cot", "crud", "cut", "dam", "dart", "dash", "den", "dice", "dip", "do", "doe",
  "dos", "dot", "dry", "era", "eta", "fab", "fad", "fast", "fit", "gap", "gas", "he", "hip", "hit", "hub",
  "ice", "id", "if", "in", "is", "it", "jam", "kiss", "lab", "lamp", "lan", "lead", "lean", "mac", "map",
  "me", "mean", "mint", "ms", "my", "nap", "nest", "net", "next", "no", "oar", "of", "ok", "on", "ops", "or",
  "owl", "pace", "pad", "pal", "par", "pass", "pat", "pea", "peg", "pen", "pep", "per", "pest", "pet", "pin",
  "pip", "pit", "pm", "pod", "pop", "pos", "rag", "raid", "ram", "ran", "rap", "rest", "rice", "rim", "rod",
  "rub", "rug", "rust", "safe", "sam", "sap", "sas", "sat", "set", "sim", "smart", "so", "soap", "solid",
  "sop", "sox", "spa", "star", "sub", "sum", "sun", "swift", "swot", "tab", "tag", "tam", "tan", "tap",
  "tar", "tax", "tie", "tin", "tip", "to", "toe", "ton", "top", "tug", "up", "us", "van", "vat", "vet", "vs",
  "wan", "war", "we", "who", "win", "wit", "yam", "zen", "zip",
]);

const LIST_DELIMS = new Set([",", ";", "/", "|", "(", ")", "•", "·", ":", "\n"]);
const GO_NEXT = new Set(["programming", "language", "lang", "developer", "engineer", "services", "microservices", "backend", "routines", "modules", "code"]);
const GO_PREV = new Set(["in", "using", "with", "and", "or", "of", "including", "like", "e.g"]);
const GO_NOT_NEXT = new Set(["to", "live", "market", "back", "further", "beyond", "through", "ahead", "forward", "on", "into", "for", "after", "out"]);

function charBefore(text: string, i: number): string {
  let j = i - 1;
  while (j >= 0 && (text[j] === " " || text[j] === "\t")) j--;
  return j < 0 ? "\n" : text[j];
}
function charAfter(text: string, i: number): string {
  let j = i;
  while (j < text.length && (text[j] === " " || text[j] === "\t")) j++;
  return j >= text.length ? "\n" : text[j];
}

type CaseRule = "none" | "upper" | "capitalised" | "letter" | "go";

function caseRuleFor(form: string, toks: Tok[]): CaseRule {
  if (toks.length !== 1) return "none";
  const t = toks[0];
  if (t.norm === "go") return "go";
  if (/^[a-z]$/.test(t.norm)) return "letter";
  const written = form.trim();
  if (written === written.toUpperCase() && /[A-Z]/.test(written) && ACRONYM_WORDS.has(t.norm)) return "upper";
  if (ORDINARY_WORD_NAMES.has(t.norm)) return "capitalised";
  return "none";
}

function passesCase(rule: CaseRule, idx: TextIndex, i: number): boolean {
  if (rule === "none") return true;
  const t = idx.toks[i];
  const prev = idx.toks[i - 1]?.norm ?? "";
  const next = idx.toks[i + 1]?.norm ?? "";
  const before = charBefore(idx.text, t.start);
  const after = charAfter(idx.text, t.end);
  const inList = LIST_DELIMS.has(before) || LIST_DELIMS.has(after);
  if (rule === "upper") return t.raw === t.raw.toUpperCase();
  if (rule === "letter") {
    if (t.raw !== t.raw.toUpperCase()) return false;
    if (next === "level" || next === "suite" || idx.text[t.end] === "-") return false;
    return true;
  }
  const capitalised = t.raw[0] === t.raw[0].toUpperCase() && t.raw[0] !== t.raw[0].toLowerCase();
  if (!capitalised) return false;
  if (rule === "go") {
    if (GO_NOT_NEXT.has(next) || idx.text[t.end] === "-") return false;
    return inList || GO_PREV.has(prev) || GO_NEXT.has(next);
  }
  // capitalised ordinary word: reject a sentence-initial verb/noun unless it sits in a list
  const sentenceStart = t.lineStart || before === "." || before === "!" || before === "?";
  if (sentenceStart && !inList && prev !== "microsoft" && prev !== "ms") return false;
  return true;
}

interface Form {
  toks: Tok[];
  rule: CaseRule;
}

interface CompiledKeyword {
  exact: Form[];
  variants: Form[];
}

const KW_CACHE = new Map<string, CompiledKeyword>();

function compileForm(text: string): Form | null {
  const toks = tokenizeDetailed(text);
  return toks.length === 0 || toks.length > 8 ? null : { toks, rule: caseRuleFor(text, toks) };
}

function compile(term: string, variants: string[]): CompiledKeyword {
  const key = term + "\u0001" + variants.join("\u0001");
  const hit = KW_CACHE.get(key);
  if (hit) return hit;
  const exactForms: Form[] = [];
  const paren = term.match(/^(.+?)\s*\(([^)]+)\)\s*$/);
  for (const t of paren ? [term, paren[1], paren[2]] : [term]) {
    const f = compileForm(t);
    if (f) exactForms.push(f);
  }
  const variantForms = expandVariants(term, variants)
    .map(compileForm)
    .filter((f): f is Form => f !== null);
  const compiled = { exact: exactForms, variants: variantForms };
  if (KW_CACHE.size > 2000) KW_CACHE.clear();
  KW_CACHE.set(key, compiled);
  return compiled;
}

/**
 * Positions where `form` occurs. level "plural" compares wording, level
 * "stem" compares word families. Hyphen/space/closed compounds match each
 * other ("front end" ~ "frontend" ~ "front-end").
 */
function findForm(idx: TextIndex, form: Form, level: "plural" | "stem", used: Set<number>): number[] {
  const toks = idx.toks;
  const seq = form.toks.map((t) => t[level]);
  const joinedSeq = seq.length === 2 ? seq[0] + seq[1] : null;
  const hits: number[] = [];
  for (let i = 0; i < toks.length; i++) {
    if (used.has(i)) continue;
    let len = 0;
    if (i + seq.length <= toks.length) {
      let ok = true;
      for (let j = 0; j < seq.length; j++) {
        // all but the last word must match exactly; the last may differ by plural/stem
        const cand = j === seq.length - 1 ? toks[i + j][level] : level === "plural" ? toks[i + j].norm : toks[i + j].stem;
        const want = j === seq.length - 1 ? seq[j] : level === "plural" ? form.toks[j].norm : seq[j];
        if (cand !== want) {
          ok = false;
          break;
        }
      }
      if (ok) len = seq.length;
    }
    // text "frontend" vs keyword "front end"
    if (!len && joinedSeq && toks[i][level] === joinedSeq) len = 1;
    // text "front end" vs keyword "frontend"
    if (!len && seq.length === 1 && i + 1 < toks.length && seq[0].length >= 6 && toks[i].norm + toks[i + 1][level] === seq[0]) len = 2;
    if (!len) continue;
    if (!passesCase(form.rule, idx, i)) continue;
    let clash = false;
    for (let k = 0; k < len; k++) if (used.has(i + k)) clash = true;
    if (clash) continue;
    for (let k = 0; k < len; k++) used.add(i + k);
    hits.push(i);
    i += len - 1;
  }
  return hits;
}

export function findKeyword(source: string | TextIndex, keyword: { term: string; variants?: string[] }): KeywordHit {
  const idx = typeof source === "string" ? indexText(source) : source;
  const compiled = compile(keyword.term, keyword.variants ?? []);
  const used = new Set<number>();
  let first = -1;
  const note = (hits: number[]) => {
    for (const h of hits) {
      const pos = idx.toks[h].start;
      if (first === -1 || pos < first) first = pos;
    }
    return hits.length;
  };
  let exactCount = 0;
  for (const f of compiled.exact) exactCount += note(findForm(idx, f, "plural", used));
  let variantCount = 0;
  for (const f of compiled.variants) variantCount += note(findForm(idx, f, "plural", used));
  for (const f of [...compiled.exact, ...compiled.variants]) {
    if (f.rule === "none") variantCount += note(findForm(idx, f, "stem", used));
  }
  const count = exactCount + variantCount;
  return {
    count,
    exactCount,
    variantCount,
    matchType: exactCount > 0 ? "exact" : variantCount > 0 ? "variant" : "none",
    firstIndex: first,
  };
}

/** A short, single-line excerpt around a character offset. */
export function snippetAround(text: string, index: number, radius = 70): string {
  if (index < 0) return "";
  const start = Math.max(0, index - radius);
  const end = Math.min(text.length, index + radius);
  const body = text.slice(start, end).replace(/\s+/g, " ").trim();
  return (start > 0 ? "…" : "") + body + (end < text.length ? "…" : "");
}

/** Do two phrases mean the same keyword (same wording or a known equivalent)? */
export function samePhrase(a: string, b: string): boolean {
  const ka = phraseKey(a);
  const kb = phraseKey(b);
  if (!ka || !kb) return false;
  if (ka === kb) return true;
  return expandVariants(a).some((v) => phraseKey(v) === kb);
}
