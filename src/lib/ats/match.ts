/**
 * Keyword detection on token boundaries.
 *
 * exact   = the posting's own wording is present (case, punctuation and a
 *           plural "s" aside)
 * variant = only another accepted form is present: acronym vs long form,
 *           synonym, alternate spelling, or the same word family
 *           ("forecast" for "forecasting")
 *
 * Names (tools, certifications, languages, and terms that look like product
 * names) are matched as names: the same token sequence or a dictionary
 * equivalent, never through a word family or a plural that turns them into
 * an ordinary word ("React" is not "reacted"). Names that are also ordinary
 * words, acronyms and single letters need evidence that they are used as a
 * name when written in lowercase or at the start of a sentence: a list, a
 * "Skills:" line, a line of their own, or "in R"-style phrasing.
 */
import type { KeywordCategory } from "@/lib/types";
import { phraseKey, prepareText, tokenizeDetailed, tokenizePrepared, type Tok } from "./normalize";
import { dictionaryTokenForms, expandVariants, isDictionaryAcronym } from "./synonyms";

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
  /** The normalised text the token offsets refer to (defaults to text). */
  src?: string;
}

/** What findKeyword needs to know about a keyword. A JobKeyword fits. */
export interface KeywordQuery {
  term: string;
  variants?: string[];
  /** "tool", "certification" and "language" keywords are matched as names. */
  category?: KeywordCategory;
  /** The posting's words around the term: tells whether the posting writes it as a name. */
  evidence?: string;
  /**
   * Accept every supplied variant as it is. Only for finding the term in the
   * posting itself; in a profile or a CV, a variant of a product name counts
   * only when it is the same product (see trustedVariant).
   */
  looseVariants?: boolean;
}

const INDEX_CACHE = new Map<string, TextIndex>();
const INDEX_CACHE_MAX = 64;

export function indexText(text: string): TextIndex {
  const hit = INDEX_CACHE.get(text);
  if (hit) return hit;
  const src = prepareText(text);
  const idx: TextIndex = { text, toks: tokenizePrepared(src), src };
  if (INDEX_CACHE.size >= INDEX_CACHE_MAX) INDEX_CACHE.delete(INDEX_CACHE.keys().next().value as string);
  INDEX_CACHE.set(text, idx);
  return idx;
}

/* ----------------------------- vocabularies ----------------------------- */

const NAME_CATEGORIES = new Set<KeywordCategory>(["tool", "certification", "language"]);

/** Technology names that are also ordinary English words: lowercase or sentence-initial use needs name context. */
const ORDINARY_WORD_NAMES = new Set([
  "go", "swift", "rust", "spark", "excel", "access", "word", "lean", "make", "chef", "puppet", "dart",
  "flask", "teams", "slack", "notion", "linear", "outlook", "express", "spring", "unity", "sketch", "shell",
  "rails", "crystal", "julia", "ada", "basic", "assembly", "pages", "numbers", "keynote", "ray", "beam",
  "hive", "pig", "storm", "salt", "helm", "vault", "camel", "ember", "meteor", "backbone", "foundation",
  "jest", "front", "sage", "mode", "origin", "prism", "canvas", "zoom", "box", "drive", "sheets", "docs",
  "slides", "forms", "square", "epic", "bridge", "focus", "target", "apex", "lightning", "flow", "medium",
  "ghost", "sanity", "bubble", "glide", "monday", "segment", "amplitude", "drift", "premiere", "audition",
  "dimension", "maple", "rhino", "blender", "nuke", "snowflake",
  "react", "node", "dynamics", "restful", "polish", "confluence", "looker", "greenhouse", "lever",
  "illustrator", "publisher", "outreach", "harness", "sentinel", "defender", "elastic", "airflow", "fabric",
  "stream", "loop", "ramp", "stripe", "copper", "playwright", "cypress", "flutter", "bootstrap", "tailwind",
  "material", "storybook", "relay", "hibernate", "prettier", "mocha", "karma", "gong", "compass", "workday",
  // French "vue" (view): "en vue de la migration" is not Vue.js
  "vue",
]);

/**
 * Ordinary-word names that are also common keywords in their plain sense
 * ("Lean" the methodology, "drive" the trait): for a keyword whose category
 * says it is not a name, these are matched as plain words.
 */
const PLAIN_SENSE = new Set([
  "lean", "focus", "drive", "flow", "foundation", "target", "numbers", "assembly", "bridge", "chef", "canvas",
  "medium", "outreach", "compass", "harness", "sketch",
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
  "sop", "sow", "sox", "spa", "star", "sub", "sum", "sun", "swift", "swot", "tab", "tag", "tam", "tan", "tap",
  "tar", "tax", "tie", "tin", "tip", "to", "toe", "ton", "top", "tug", "up", "us", "van", "vat", "vet", "vs",
  "wan", "war", "we", "who", "win", "wit", "yam", "zen", "zip",
]);

/** Item separators inside a line. */
const LIST_SEP_RE = /[,;|•·/()[\]{}，、；▪◦●■►]|\s[-–—]\s/;
const SENTENCE_END_RE = /[.!?]["')\]]*(?:\s|$)|[。！？]/;
/** Words in a "Skills:"-style label. */
const SKILL_LABELS = new Set([
  "skill", "skills", "tool", "tools", "technology", "technologies", "tech", "stack", "language", "languages",
  "software", "framework", "frameworks", "library", "libraries", "platform", "platforms", "programming",
  "database", "databases", "competencies", "proficiencies", "expertise", "technical", "applications",
  "toolkit", "tooling", "certifications", "cloud", "infrastructure", "environment", "environments",
]);
/**
 * Words in a label whose list holds ordinary words, not names: "Soft skills:
 * drive, focus", "Interests: Go, chess", "Location: Spring, TX". Such a label
 * is never name context, even with "skills" in it.
 */
const NON_SKILL_LABELS = new Set([
  "soft", "strength", "strengths", "interest", "interests", "hobby", "hobbies", "values", "trait", "traits",
  "attributes", "passions", "sports", "personality", "location", "address",
]);
const CONJ = new Set(["and", "or"]);
/** Words that may stand next to a name in a list item: "advanced excel", "microsoft excel", "google drive". */
const QUALIFIERS = new Set([
  "microsoft", "ms", "google", "apple", "adobe", "amazon", "aws", "azure", "apache", "atlassian", "oracle", "ibm",
  "sap", "autodesk", "salesforce", "meta", "hashicorp", "jetbrains", "advanced", "basic", "intermediate", "expert",
  "proficient", "fluent", "native", "strong", "excellent", "good", "working", "conversational", "professional",
  "beginner", "upper", "js",
]);
/** "in R", "using Go", "with Excel": a capitalised name after these is a name. */
const NAME_PREP = new Set(["in", "using", "with", "via", "including", "like", "e.g", "eg", "especially", "particularly"]);
/** Nouns that follow a product name but not the ordinary word: "Excel models", "Spark jobs". */
const NAME_NEXT = new Set([
  "skills", "skill", "proficiency", "proficient", "knowledge", "expertise", "certification", "certified",
  "models", "modelling", "modeling", "spreadsheets", "spreadsheet", "workbooks", "workbook", "macros", "vba",
  "formulas", "pivot", "jobs", "clusters", "cluster", "scripts", "scripting", "notebooks", "developer",
  "developers", "programming", "sdk", "admin", "administrator", "administration", "consultant", "specialist",
  "dashboards", "streaming", "native",
]);
/** "Chef de projet" is a job title, not the configuration tool. */
const NAME_NEXT_VETO = new Map([["chef", new Set(["de", "d", "du", "des"])]]);
/**
 * German articles and numerals: a capitalised word after them is a German
 * noun ("Leitung von zwei Teams", "eines Teams"), not a product name.
 */
const GERMAN_DETERMINERS = new Set([
  "der", "die", "das", "den", "dem", "des", "ein", "eine", "einen", "einem", "einer", "eines", "zwei", "drei", "vier",
  "funf", "mehrere", "mehreren", "beiden", "unsere", "unseren", "unserem", "unserer", "meine", "meinen", "meinem",
]);
/** Lowercase names need a narrower pattern: "models in excel" (and nothing after). */
const LOWER_PREP = new Set(["in", "using", "via"]);

const GO_NEXT = new Set(["programming", "language", "lang", "developer", "developers", "engineer", "services", "microservices", "backend", "routines", "goroutines", "modules", "code"]);
const GO_PREV = new Set(["in", "using", "with", "and", "or", "of", "including", "like", "e.g", "via"]);
const GO_NOT_NEXT = new Set(["to", "live", "market", "back", "further", "beyond", "through", "ahead", "forward", "on", "into", "for", "after", "out", "over", "above"]);

/** Single letters after these are grades, rounds, vitamins and the like, not languages. */
const LETTER_PREV_VETO = new Set([
  "series", "vitamin", "vitamins", "type", "grade", "class", "tier", "plan", "option", "round", "phase", "part",
  "section", "appendix", "exhibit", "category", "group", "block", "unit", "level", "building", "floor", "room",
  "suite", "wing", "hepatitis", "model", "size", "usb", "schedule", "form", "zone", "gate", "row", "seat",
  "track", "lot", "ward", "team", "squad", "mark", "score", "rating", "rated", "tranche", "note", "key", "chord",
  "plus", "minus", "pool", "list", "point", "stage", "step",
]);
const LETTER_NEXT_VETO = new Set(["level", "suite", "corp", "round", "series", "grade", "rating", "class", "section", "shares", "major", "minor", "sharp", "flat", "list", "player", "players"]);
const LETTER_NEXT = new Set(["programming", "language", "lang", "scripts", "script", "code", "developer", "developers", "packages", "package", "shiny", "markdown", "studio", "libraries", "library", "tidyverse", "compiler", "firmware"]);
/** "knowledge of R": a letter after "of" is a language only after these. */
const LETTER_OF_HEAD = new Set(["knowledge", "understanding", "experience", "command", "proficiency", "familiarity", "fluency", "mastery", "use"]);
/** Names that confirm a neighbouring "C" is the language ("C/C++"). */
const C_FAMILY = new Set(["c++", "c#", "objective-c", "cpp"]);

/** Currency codes that share a spelling with acronyms: "CAD 2M" is money. */
const CURRENCIES = new Set(["cad", "aud", "usd", "eur", "gbp", "nzd", "sgd", "hkd", "chf", "jpy", "inr"]);
/** "5 PM" is a time of day, not a product manager. */
const TIME_SUFFIXES = new Set(["am", "pm"]);
/** Acronym look-alikes known from their neighbour: "TS/SCI" is a clearance. */
const ACRONYM_NEXT_VETO = new Map([["ts", new Set(["sci"])]]);
/**
 * Short forms with two common meanings (see synonyms.ts). Supplied as a
 * variant of a long form ("Computer Vision" + "CV") they would match the
 * other meaning ("Screened 300 CVs"), so only the keyword's own term may be
 * one of them.
 */
const AMBIGUOUS_SHORT_FORMS = new Set(["pm", "ba", "cv", "ap", "ar", "pr", "poc", "sme", "mfa", "cpa"]);

/** Word-family hits that mean something else in context: "reported to the VP" is not reporting. */
const FAMILY_NEXT_VETO = new Map([["report", new Set(["to", "directly", "into"])]]);

/** Two-word keywords never glued into one token when the first word is one of these. */
const JOIN_STOP = new Set(["in", "at", "on", "to", "of", "for", "by", "as", "an", "a", "the", "and", "or"]);

/* ----------------------------- text context ----------------------------- */

const BRK_NONE = 0;
const BRK_ITEM = 1;
const BRK_AMP = 2;
const BRK_COLON = 3;
const BRK_SENTENCE = 4;
const BRK_LINE = 5;

/** clauseLabel value of a "Strengths:" / "Soft skills:" / "Interests:" list. */
const LABEL_NON_SKILL = 3;

/** Where each token sits: line, clause (sentence or label part) and list item. */
interface Ctx {
  brk: Uint8Array;
  line: Int32Array;
  lineTokens: number[];
  clause: Int32Array;
  clauseItems: number[];
  /** 0 = no label, 1 = after a short "Label:", 2 = after a "Skills:"-style label, 3 = after "Strengths:"-style label. */
  clauseLabel: number[];
  /** First and last token of the token's list item; -1 for a joining "and"/"or". */
  itemFirst: Int32Array;
  itemLast: Int32Array;
  sentenceStart: Uint8Array;
}

const CTX_CACHE = new WeakMap<TextIndex, Ctx>();

function contextOf(idx: TextIndex): Ctx {
  const hit = CTX_CACHE.get(idx);
  if (hit) return hit;
  const ctx = buildContext(idx);
  CTX_CACHE.set(idx, ctx);
  return ctx;
}

function buildContext(idx: TextIndex): Ctx {
  const toks = idx.toks;
  const src = idx.src ?? idx.text;
  const n = toks.length;
  const ctx: Ctx = {
    brk: new Uint8Array(n),
    line: new Int32Array(n),
    lineTokens: [],
    clause: new Int32Array(n),
    clauseItems: [],
    clauseLabel: [],
    itemFirst: new Int32Array(n),
    itemLast: new Int32Array(n),
    sentenceStart: new Uint8Array(n),
  };
  let lineNo = -1;
  let clauseNo = -1;
  let clauseStartsLine = false;
  let clauseTokens = 0;
  let clauseHasSkillWord = false;
  let clauseHasNonSkillWord = false;
  let members: number[] = [];
  const closeItem = () => {
    if (members.length === 0) return;
    const first = members[0];
    const last = members[members.length - 1];
    for (const m of members) {
      ctx.itemFirst[m] = first;
      ctx.itemLast[m] = last;
    }
    ctx.clauseItems[clauseNo]++;
    members = [];
  };
  for (let k = 0; k < n; k++) {
    const t = toks[k];
    let brk = BRK_LINE;
    if (k > 0) {
      const gap = src.slice(toks[k - 1].end, t.start);
      if (gap.includes("\n")) brk = BRK_LINE;
      else if (gap === "") brk = BRK_NONE;
      else if (SENTENCE_END_RE.test(gap)) brk = BRK_SENTENCE;
      else if (gap.includes(":") || gap.includes("：")) brk = BRK_COLON;
      else if (LIST_SEP_RE.test(gap)) brk = BRK_ITEM;
      else if (gap.includes("&") || gap.includes("+")) brk = BRK_AMP;
      else brk = BRK_NONE;
    }
    ctx.brk[k] = brk;
    if (brk >= BRK_COLON) {
      closeItem();
      let label = 0;
      if (brk === BRK_COLON && clauseStartsLine && clauseTokens <= 3) {
        label = clauseHasNonSkillWord ? LABEL_NON_SKILL : clauseHasSkillWord ? 2 : 1;
      }
      if (brk === BRK_LINE) {
        lineNo++;
        ctx.lineTokens.push(0);
      }
      clauseNo++;
      ctx.clauseItems.push(0);
      ctx.clauseLabel.push(label);
      clauseStartsLine = brk === BRK_LINE;
      clauseTokens = 0;
      clauseHasSkillWord = false;
      clauseHasNonSkillWord = false;
      ctx.sentenceStart[k] = 1;
    } else if (brk === BRK_ITEM || (brk === BRK_AMP && ctx.clauseLabel[clauseNo] === 2)) {
      closeItem();
    }
    ctx.line[k] = lineNo;
    ctx.lineTokens[lineNo]++;
    ctx.clause[k] = clauseNo;
    clauseTokens++;
    if (SKILL_LABELS.has(t.norm)) clauseHasSkillWord = true;
    if (NON_SKILL_LABELS.has(t.norm)) clauseHasNonSkillWord = true;
    // "and"/"or" join items: in a skills line they separate them; after a comma ("…, and R") they are not part of the item.
    if (CONJ.has(t.norm) && (ctx.clauseLabel[clauseNo] === 2 || members.length === 0)) {
      closeItem();
      ctx.itemFirst[k] = -1;
      ctx.itemLast[k] = -1;
      continue;
    }
    members.push(k);
  }
  closeItem();
  return ctx;
}

/**
 * Does the context show that token i is used as a name? An item of a
 * "Skills:" line, the only item after a short "Label:", or a short item in
 * a list of at least three or on a line of its own. In a list or short line
 * the item must be the name alone, the name with a vendor or level
 * ("advanced excel", "Microsoft Excel"), or a capitalised name before other
 * names ("Excel VBA") — not "group dynamics" or "Drive revenue".
 */
function nameContext(idx: TextIndex, ctx: Ctx, i: number, lower: boolean): boolean {
  const first = ctx.itemFirst[i];
  const last = ctx.itemLast[i];
  if (first < 0) return false;
  const size = last - first + 1;
  if (size > 3) return false;
  let qualified = true;
  let othersNamed = true;
  for (let k = first; k <= last; k++) {
    if (k === i) continue;
    if (!QUALIFIERS.has(idx.toks[k].norm)) qualified = false;
    if (!nameLikeToken(idx.toks[k])) othersNamed = false;
  }
  const c = ctx.clause[i];
  const label = ctx.clauseLabel[c];
  if (label === LABEL_NON_SKILL) return false;
  if (label === 2) return qualified || i === first || !lower;
  // "drive, focus, resilience": a lowercase word with a plain sense needs a
  // "Skills:" label or a vendor ("google drive") to be read as a name.
  if (lower && PLAIN_SENSE.has(idx.toks[i].norm) && !(size > 1 && qualified)) return false;
  if (label === 1 && size === 1) return true;
  const shaped = qualified || (!lower && i === first && othersNamed);
  if (!shaped) return false;
  return ctx.clauseItems[c] >= 3 || ctx.lineTokens[ctx.line[i]] <= 3;
}

/** A Latin word written straight against Chinese or Japanese text: "熟练使用excel". */
function besideNoSpaceText(toks: Tok[], i: number): boolean {
  const t = toks[i];
  const prev = toks[i - 1];
  const next = toks[i + 1];
  return (!!prev && prev.nospace === true && prev.end === t.start) || (!!next && next.nospace === true && next.start === t.end);
}

/** A name written after "in"/"using"/"via" that ends its phrase: "models in excel". */
function afterLowerPrep(ctx: Ctx, i: number, prev: string): boolean {
  return LOWER_PREP.has(prev) && ctx.itemLast[i] === i;
}

/* ------------------------------ case rules ------------------------------ */

type CaseRule = "none" | "upper" | "capitalised" | "letter" | "go";

const isWordChar = (c: string | undefined) => !!c && /[\p{L}\p{N}]/u.test(c);
const startsUpper = (s: string) => /^\p{Lu}/u.test(s);
/** Written in capitals: no lowercase letter except a plural "s" ("APIs"). */
const isCapsWord = (raw: string, allowPlural: boolean) =>
  /\p{Lu}/u.test(raw) && (allowPlural ? /^[^\p{Ll}]+s?$/u : /^[^\p{Ll}]+$/u).test(raw);
/** Mixed case with a capital after the first letter: "RESTful", "iOS". */
const hasInnerCapital = (raw: string) => /\p{Ll}/u.test(raw) && /\p{Lu}/u.test(raw.slice(1));
const isAmount = (t: Tok | undefined) => !!t && /^\d[\d.,]*(?:k|m|mm|bn|b)?$/i.test(t.raw);

function hyphenBefore(src: string, t: Tok): boolean {
  return src[t.start - 1] === "-" && isWordChar(src[t.start - 2]);
}
function hyphenAfter(src: string, t: Tok): boolean {
  return src[t.end] === "-" && isWordChar(src[t.end + 1]);
}

/**
 * The case rule of a one-word form. `ordinary` says whether the
 * ordinary-word-name rule applies (names, unknown category, or a term
 * written with a capital); `dictAcronym` marks a dictionary acronym used as
 * a variant.
 */
function caseRuleFor(written: string, toks: Tok[], ordinary: boolean, dictAcronym: boolean): CaseRule {
  if (toks.length !== 1 || toks[0].nospace) return "none";
  const t = toks[0];
  if (t.norm === "go") return "go";
  if (/^[a-z]$/.test(t.norm)) return "letter";
  const w = written.trim();
  if (isCapsWord(w, false) && /^[a-z]+$/.test(t.norm) && (dictAcronym || t.norm.length <= 2 || ACRONYM_WORDS.has(t.norm))) return "upper";
  if (ordinary && ORDINARY_WORD_NAMES.has(t.norm)) return "capitalised";
  return "none";
}

function passesCase(form: Form, idx: TextIndex, i: number): boolean {
  const rule = form.rule;
  if (rule === "none") return true;
  const toks = idx.toks;
  const src = idx.src ?? idx.text;
  const ctx = contextOf(idx);
  const t = toks[i];
  const onLine = (k: number) => (k >= 0 && k < toks.length && ctx.line[k] === ctx.line[i] ? toks[k] : undefined);
  const prevTok = onLine(i - 1);
  const nextTok = onLine(i + 1);
  const prev = prevTok?.norm ?? "";
  const next = nextTok?.norm ?? "";
  // "Strengths: Drive, Focus", "Interests: Go, chess": ordinary words, whatever their case
  const nonSkillList = ctx.clauseLabel[ctx.clause[i]] === LABEL_NON_SKILL;

  if (rule === "upper") {
    if (isCapsWord(t.raw, t.norm !== form.toks[0].norm)) {
      if (CURRENCIES.has(t.norm) && (isAmount(nextTok) || isAmount(prevTok))) return false;
      if (TIME_SUFFIXES.has(t.norm) && isAmount(prevTok)) return false;
      if (ACRONYM_NEXT_VETO.get(t.norm)?.has(next)) return false;
      return true;
    }
    // "bi-weekly", "the rest of the team": only an acronym in a list or skills line
    if (hyphenBefore(src, t) || hyphenAfter(src, t)) return false;
    return besideNoSpaceText(toks, i) || nameContext(idx, ctx, i, true);
  }

  if (rule === "letter") {
    // "USB-C", "C-level", "Objective-C"
    if (src[t.start - 1] === "-" || src[t.end] === "-") return false;
    if (LETTER_PREV_VETO.has(prev) || LETTER_NEXT_VETO.has(next) || nonSkillList) return false;
    // "A, B, C", "Grades: B, C, D": a run of consecutive letters is an enumeration
    // (in a "Programming:" list "C, D" are still languages)
    const code = t.norm.charCodeAt(0);
    const nextLetter = (n: Tok | undefined, k: number) =>
      !!n && /^[a-z]$/.test(n.norm) && Math.abs(n.norm.charCodeAt(0) - code) === 1 && ctx.clause[k] === ctx.clause[i];
    if (ctx.clauseLabel[ctx.clause[i]] !== 2 && (nextLetter(prevTok, i - 1) || nextLetter(nextTok, i + 1))) return false;
    const caps = t.raw !== t.raw.toLowerCase();
    if (caps) {
      // an initial: "Michael R. Johnson", "R. Johnson"
      if (src[t.end] === "." && nextTok && startsUpper(nextTok.raw) && !NAME_PREP.has(prev) && ctx.brk[i] !== BRK_ITEM) return false;
      if (NAME_PREP.has(prev) || LETTER_NEXT.has(next)) return true;
      if (C_FAMILY.has(next) || C_FAMILY.has(prev)) return true;
      // "SQL/R", "R/Python": paired with another name by a slash
      const named = (n: Tok | undefined) => !!n && n.raw.length > 1 && (startsUpper(n.raw) || nameLikeToken(n));
      if ((src[t.start - 1] === "/" && named(prevTok)) || (src[t.end] === "/" && named(nextTok))) return true;
      const prev2 = onLine(i - 2);
      if (prev === "of" && prev2 && LETTER_OF_HEAD.has(prev2.norm)) return true;
      if (CONJ.has(prev) && prev2 && (startsUpper(prev2.raw) || /[+#]/.test(prev2.raw)) && !ctx.sentenceStart[i - 1]) return true;
    } else if (afterLowerPrep(ctx, i, prev)) {
      return true;
    }
    return nameContext(idx, ctx, i, !caps);
  }

  if (rule === "go") {
    if (hyphenAfter(src, t) || GO_NOT_NEXT.has(next) || nonSkillList) return false;
    if (GO_NEXT.has(next)) return true;
    const caps = startsUpper(t.raw);
    if (caps && GO_PREV.has(prev)) return true;
    // capitalised inside a lowercase sentence: "migrated from Python to Go", "Wir nutzen Go"
    // (not title case such as "Ready To Go" or "Pokémon Go")
    if (caps && !ctx.sentenceStart[i] && prevTok && /^\p{Ll}/u.test(prevTok.raw)) return true;
    if (besideNoSpaceText(toks, i)) return true;
    if (!caps && afterLowerPrep(ctx, i, prev)) return true;
    return nameContext(idx, ctx, i, !caps);
  }

  // ordinary word used as a name: "Excel", "Spark", "Drive"
  if (nonSkillList || NAME_NEXT_VETO.get(t.norm)?.has(next)) return false;
  const caps = startsUpper(t.raw);
  // "zwei Teams" is a German noun; "der Excel-Datei" is still the product
  if (caps && GERMAN_DETERMINERS.has(prev) && !hasInnerCapital(t.raw) && !hyphenAfter(src, t)) return false;
  if (caps && (!ctx.sentenceStart[i] || hasInnerCapital(t.raw))) return true;
  if (NAME_NEXT.has(next) || besideNoSpaceText(toks, i)) return true;
  if (nameContext(idx, ctx, i, !caps)) return true;
  return !caps && afterLowerPrep(ctx, i, prev);
}

/* -------------------------------- forms --------------------------------- */

interface Unit {
  /** A spaced-script token… */
  tok?: Tok;
  /** …compared as a name (no plural or word-family stripping)… */
  strict?: boolean;
  /** …or a run of no-space-script words, compared character by character. */
  chunk?: string;
}

interface Form {
  toks: Tok[];
  units: Unit[];
  rule: CaseRule;
  /** At least one token may match by word family. */
  stemmable: boolean;
  /** One closed compound ("frontend"): may match "front-end". */
  splitByHyphen: boolean;
  /** One closed compound: spaced pairs the dictionary accepts ("front end"). */
  splits: Set<string>;
  /** Two words ("front end"): may match the closed compound ("frontend"). */
  joinable: boolean;
  /** Word-family vetoes on the token after the hit. */
  vetoNext?: Set<string>;
}

interface CompiledKeyword {
  exact: Form[];
  variants: Form[];
}

const KW_CACHE = new Map<string, CompiledKeyword>();

/** Does this token look like a product name? Internal capitals, digits, symbols, or an acronym. */
function nameLikeToken(t: Tok): boolean {
  if (t.nospace) return false;
  if (t.norm === "dotnet") return true;
  const r = t.raw;
  if (/[.+#&]/.test(r)) return true;
  if (/\p{Ll}\p{Lu}/u.test(r)) return true;
  if (/\p{L}/u.test(r) && /\p{N}/u.test(r)) return true;
  return /^\p{Lu}[\p{Lu}\p{N}]+s?$/u.test(r);
}

interface FormOptions {
  /** The keyword is a name by category. */
  name: boolean;
  category?: KeywordCategory;
  variant: boolean;
}

function compileForm(text: string, o: FormOptions): Form | null {
  const toks = tokenizeDetailed(text);
  if (toks.length === 0) return null;
  const plainSense = toks.length === 1 && PLAIN_SENSE.has(toks[0].norm);
  const ordinary = o.variant || o.name || o.category === undefined || (startsUpper(text.trim()) && !plainSense);
  let rule = caseRuleFor(text, toks, ordinary, o.variant && isDictionaryAcronym(text));
  // "Next js" (Next.js split at its dot) starts with an everyday word: "the next JS bundle" is not Next.js
  if (rule === "none" && toks.length === 2 && !toks[0].nospace && toks[1].norm === "js" && ACRONYM_WORDS.has(toks[0].norm)) {
    rule = "capitalised";
  }
  const strict = toks.map((t) => o.name || rule !== "none" || nameLikeToken(t));
  const units: Unit[] = [];
  toks.forEach((t, k) => {
    const lastUnit = units[units.length - 1];
    if (t.nospace) {
      if (lastUnit?.chunk !== undefined && toks[k - 1].nospace && toks[k - 1].end === t.start) lastUnit.chunk += t.norm;
      else units.push({ chunk: t.norm });
    } else {
      units.push({ tok: t, strict: strict[k] });
    }
  });
  if (units.length > 8) return null;
  const words = toks.every((t) => !t.nospace);
  const last = toks[toks.length - 1];
  const lastStrict = strict[strict.length - 1];
  let splits = new Set<string>();
  let joinable = false;
  if (words && toks.length === 1 && toks[0].norm.length >= 6) {
    for (const f of dictionaryTokenForms(text)) {
      if (f.length === 2 && f[0] + f[1] === toks[0].norm) splits.add(`${f[0]} ${f[1]}`);
    }
  } else if (words && toks.length === 2) {
    const joined = toks[0].norm + toks[1].norm;
    joinable =
      (!strict[0] && !strict[1] && !JOIN_STOP.has(toks[0].norm)) ||
      dictionaryTokenForms(text).some((f) => f.length === 1 && f[0] === joined);
  }
  if (splits.size === 0) splits = EMPTY;
  return {
    toks,
    units,
    rule,
    stemmable: rule === "none" && toks.some((t, k) => !t.nospace && !strict[k]),
    splitByHyphen: words && toks.length === 1 && !strict[0],
    splits,
    joinable,
    vetoNext: !last.nospace && !lastStrict ? FAMILY_NEXT_VETO.get(last.stem) : undefined,
  };
}

const EMPTY = new Set<string>();

function compile(keyword: KeywordQuery): CompiledKeyword {
  const supplied = keyword.variants ?? [];
  const key = [keyword.term, keyword.category ?? "", keyword.looseVariants ? "loose" : keyword.evidence ?? "", ...supplied].join("\u0001");
  const hit = KW_CACHE.get(key);
  if (hit) return hit;
  const variants = keyword.looseVariants ? supplied : supplied.filter((v) => !productLikePair(keyword, v) || trustedVariant(keyword.term, v));
  const name = keyword.category !== undefined && NAME_CATEGORIES.has(keyword.category);
  const base = { name, category: keyword.category };
  const exactForms: Form[] = [];
  const termKey = phraseKey(keyword.term);
  // "CV" for "Computer Vision": only the term itself may be an ambiguous short form
  const ambiguous = (form: string) => {
    const k = phraseKey(form);
    return k !== termKey && AMBIGUOUS_SHORT_FORMS.has(k);
  };
  const paren = keyword.term.match(/^(.+?)\s*\(([^)]+)\)\s*$/);
  for (const t of paren ? [keyword.term, paren[1], paren[2]] : [keyword.term]) {
    if (ambiguous(t)) continue;
    const f = compileForm(t, { ...base, variant: false });
    if (f) exactForms.push(f);
  }
  const variantForms = expandVariants(keyword.term, variants)
    .filter((v) => !ambiguous(v))
    .map((v) => compileForm(v, { ...base, variant: true }))
    .filter((f): f is Form => f !== null);
  const compiled = { exact: exactForms, variants: variantForms };
  if (KW_CACHE.size > 2000) KW_CACHE.clear();
  KW_CACHE.set(key, compiled);
  return compiled;
}

/* ------------------------------- matching ------------------------------- */

type Level = "plural" | "stem";

/** Acronym plural: "APIs", "KPIs". */
const ACRONYM_PLURAL = /^\p{Lu}[\p{Lu}\p{N}]+s$/u;

function sameToken(text: Tok, want: Tok, strict: boolean, level: Level, last: boolean): boolean {
  if (text.nospace) return false;
  if (strict) {
    if (text.norm === want.norm) return true;
    if (ACRONYM_PLURAL.test(text.raw) && text.norm === want.norm + "s") return true;
    return ACRONYM_PLURAL.test(want.raw) && want.norm === text.norm + "s";
  }
  if (level === "stem") return text.stem === want.stem;
  return last ? text.plural === want.plural : text.norm === want.norm;
}

/** Number of text tokens the form covers at position i, or 0. */
function matchAt(toks: Tok[], form: Form, i: number, level: Level): number {
  let k = i;
  const units = form.units;
  for (let u = 0; u < units.length; u++) {
    const unit = units[u];
    if (unit.chunk !== undefined) {
      // no-space script: the concatenated words must equal the chunk, starting and ending on word boundaries
      let acc = "";
      while (acc.length < unit.chunk.length) {
        const t = toks[k];
        if (!t || !t.nospace || (acc && toks[k - 1].end !== t.start)) return 0;
        acc += t.norm;
        if (!unit.chunk.startsWith(acc)) return 0;
        k++;
      }
      continue;
    }
    const t = toks[k];
    if (!t || !sameToken(t, unit.tok!, unit.strict!, level, u === units.length - 1)) return 0;
    k++;
  }
  return k - i;
}

/**
 * Positions where `form` occurs. level "plural" compares wording, level
 * "stem" compares word families. Hyphenated and closed compounds match each
 * other ("front-end" ~ "frontend"); a spaced pair matches a closed compound
 * only when the dictionary lists it ("front end"), never "in design" for
 * InDesign.
 */
function findForm(idx: TextIndex, form: Form, level: Level, used: Set<number>): number[] {
  const toks = idx.toks;
  const src = idx.src ?? idx.text;
  const hits: number[] = [];
  const n = toks.length;
  for (let i = 0; i < n; i++) {
    if (used.has(i)) continue;
    let len = matchAt(toks, form, i, level);
    // text "frontend" vs keyword "front end"
    if (!len && form.joinable && !toks[i].nospace) {
      const [a, b] = form.toks;
      if (toks[i][level] === a[level] + b[level] || toks[i].norm === a.norm + b.norm) len = 1;
    }
    // text "front-end" / "front end" vs keyword "frontend"
    if (!len && (form.splitByHyphen || form.splits.size > 0) && i + 1 < n && !toks[i].nospace && !toks[i + 1].nospace) {
      const w = form.toks[0];
      const a = toks[i];
      const b = toks[i + 1];
      if (a.norm + b.norm === w.norm || (form.splitByHyphen && a.norm + b[level] === w[level])) {
        const hyphen = form.splitByHyphen && src[a.end] === "-" && b.start === a.end + 1;
        if (hyphen || form.splits.has(`${a.norm} ${b.norm}`) || form.splits.has(`${a.norm} ${b.plural}`)) len = 2;
      }
    }
    if (!len) continue;
    if (!passesCase(form, idx, i)) continue;
    if (form.vetoNext) {
      const after = toks[i + len];
      if (after && form.vetoNext.has(after.norm) && contextOf(idx).line[i + len] === contextOf(idx).line[i]) continue;
    }
    let clash = false;
    for (let k = 0; k < len; k++) if (used.has(i + k)) clash = true;
    if (clash) continue;
    for (let k = 0; k < len; k++) used.add(i + k);
    hits.push(i);
    i += len - 1;
  }
  return hits;
}

/**
 * Occurrences of a keyword in a text. Pass the whole JobKeyword when you
 * have one: its category decides whether the term is matched as a name.
 */
export function findKeyword(source: string | TextIndex, keyword: KeywordQuery): KeywordHit {
  const idx = typeof source === "string" ? indexText(source) : source;
  const compiled = compile(keyword);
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
    if (f.stemmable) variantCount += note(findForm(idx, f, "stem", used));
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

/* --------------------------- names and variants --------------------------- */

/** Letters and digits only, lowercase: "Power BI" and "PowerBI", "React.js" and "ReactJS" compare equal. */
const compactForm = (s: string) => s.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}+#]/gu, "");
const wordsOf = (s: string) =>
  s
    .normalize("NFKC")
    .split(/[\s/,&()-]+/)
    .map((w) => w.replace(/[^\p{L}\p{N}+#.]/gu, "").replace(/\.+$/, ""))
    .filter(Boolean);
const INITIAL_SKIP = new Set(["of", "and", "for", "the", "in", "on", "to", "a", "an"]);
/** Makers whose name often goes before a product's: "Microsoft Excel" is Excel, "Apache Kafka" is Kafka. */
const VENDORS = new Set([
  "microsoft", "ms", "google", "amazon", "aws", "apache", "adobe", "oracle", "ibm", "sap", "salesforce", "atlassian",
  "autodesk", "apple", "meta", "jetbrains", "hashicorp", "github", "gitlab", "azure",
]);

/** "ML" for "Machine Learning", "GCP" for "Google Cloud Platform". */
function isInitialism(short: string, long: string): boolean {
  const s = compactForm(short);
  const words = wordsOf(long).filter((w) => !INITIAL_SKIP.has(w.toLowerCase()));
  return s.length >= 2 && words.length >= 2 && s === words.map((w) => w[0].toLowerCase()).join("");
}

/** "k8s" for "Kubernetes", "i18n" for "internationalization". */
function isNumeronym(short: string, long: string): boolean {
  const m = /^(\p{L})(\d{1,2})(\p{L})$/u.exec(short.trim().toLowerCase());
  const l = compactForm(long);
  return !!m && l.length === +m[2] + 2 && l[0] === m[1] && l[l.length - 1] === m[3];
}

/** Without a version or edition at the end: "Python 3", "HTML5", "Windows 11", "Angular v17". */
const withoutVersion = (s: string) => compactForm(s.replace(/\([^)]*\)/g, " ").replace(/[\s-]*(?:v(?:ersion)?\s*)?\d+(?:\.\d+)*\s*$/i, ""));
const withoutVendor = (s: string) => compactForm(wordsOf(s).filter((w, i, all) => !(i === 0 && all.length > 1 && VENDORS.has(w.toLowerCase()))).join(" "));

/** Whether `longer` contains every word of `shorter`, in order and together: "Microsoft Power BI" contains "Power BI". */
function containsWords(longer: string, shorter: string): boolean {
  const l = wordsOf(longer).map((w) => w.toLowerCase());
  const s = wordsOf(shorter).map((w) => w.toLowerCase());
  if (s.length === 0 || s.length >= l.length) return false;
  for (let i = 0; i + s.length <= l.length; i++) if (s.every((w, k) => l[i + k] === w)) return true;
  return false;
}

/**
 * Whether `variant` names the same thing as `term`: another spelling or
 * spacing, a dictionary equivalent, an initialism or numeronym, the same name
 * with a version or a maker's name, or a longer, more specific form
 * ("Microsoft Power BI" for "Power BI"). A different product never is, however
 * close the two are in use: "Tableau" is not "Power BI", "JavaScript" is not
 * "Java", "SQL" is not "SQL Server".
 */
export function trustedVariant(term: string, variant: string): boolean {
  if (compactForm(term) === compactForm(variant)) return true;
  if (samePhrase(term, variant)) return true;
  if (isInitialism(variant, term) || isInitialism(term, variant)) return true;
  if (isNumeronym(variant, term) || isNumeronym(term, variant)) return true;
  const tv = withoutVersion(term);
  if (tv && tv === withoutVersion(variant)) return true;
  if (withoutVendor(term) === withoutVendor(variant)) return true;
  return containsWords(variant, term);
}

const nameLikeText = (s: string) => tokenizeDetailed(s).some(nameLikeToken);

/**
 * Whether the posting writes the term as a name: with its capital in the
 * middle of a sentence ("experience with Tableau"), not only at the start of
 * a line or sentence, where every word is capitalised.
 */
function writtenAsName(term: string, evidence: string | undefined): boolean {
  const t = term.trim();
  if (!evidence || !startsUpper(t)) return false;
  for (let at = evidence.indexOf(t); at !== -1; at = evidence.indexOf(t, at + 1)) {
    if (isWordChar(evidence[at - 1]) || isWordChar(evidence[at + t.length])) continue;
    const before = evidence.slice(0, at).trimEnd();
    if (before && !/[.!?:;•*·\-–—\n]$/u.test(before) && !/^[“"'(]$/.test(before.slice(-1))) return true;
  }
  return false;
}

/** Soft skills, duties, qualifications and fields of work are described, not named. */
const DESCRIBED = new Set<KeywordCategory>(["soft_skill", "responsibility", "qualification", "domain"]);

/**
 * Whether a keyword is the name of a product, tool, certification or
 * language: by its category, by its spelling ("Power BI", "C#", "dbt"), or
 * because the posting writes it as a name. The AI matching step may not
 * judge such a keyword "supported" from other wording: a name is shown by the
 * name.
 */
export function productLikeKeyword(k: Pick<KeywordQuery, "term" | "category" | "evidence">): boolean {
  if (k.category !== undefined && NAME_CATEGORIES.has(k.category)) return true;
  if (k.category !== undefined && DESCRIBED.has(k.category)) return false;
  return nameLikeText(k.term) || writtenAsName(k.term, k.evidence);
}

/** A variant that is, or is offered for, a name: it has to name the same thing (trustedVariant). */
function productLikePair(k: KeywordQuery, variant: string): boolean {
  if (productLikeKeyword(k)) return true;
  if (k.category !== undefined && DESCRIBED.has(k.category)) return false;
  // "Tableau" offered for "data visualization": the variant is a product name.
  return nameLikeText(variant) || /^\p{Lu}\p{Ll}+$/u.test(variant.trim());
}

/** Do two phrases mean the same keyword (same wording or a known equivalent)? */
export function samePhrase(a: string, b: string): boolean {
  const ka = phraseKey(a);
  const kb = phraseKey(b);
  if (!ka || !kb) return false;
  if (ka === kb) return true;
  return expandVariants(a).some((v) => phraseKey(v) === kb);
}
