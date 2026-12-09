/**
 * Deterministic truthfulness checks: compares a generated CV or cover letter
 * with the candidate's profile and flags anything the profile does not back.
 *   changed_fact      – employer, title, dates, degree… differ from the profile
 *   unverified_metric – a number that appears nowhere in the profile
 *   unsupported_skill – a skill or job keyword the profile does not show
 *
 * Figures are compared by value and by what they measure: "800ms" needs
 * 800 ms in the profile (or 0.8 s), "3x" needs a threefold figure, "30%"
 * needs a percentage. Digits from the contact line, e-mail addresses and
 * links never count as known figures.
 */
import { EMAIL_PLACEHOLDER, PHONE_PLACEHOLDER, redactContacts } from "@/lib/privacy";
import type { ContactInfo, CoverLetter, IntegrityFlag, JobKeyword, KeywordMatch, MasterProfile, ResumeDoc } from "@/lib/types";
import { at, resumeLocations, type ResumeLocations } from "./locations";
import { findKeyword, indexText, samePhrase, type TextIndex } from "./match";
import { phraseKey, prepareText, tokenizeDetailed, tokenizePrepared, type Tok } from "./normalize";
import { expandVariants } from "./synonyms";
import { profileToPlainText } from "./text";

export interface IntegrityOptions {
  keywords?: JobKeyword[];
  matches?: KeywordMatch[];
  /** Year used for "Present"; injectable for tests. */
  currentYear?: number;
  /**
   * The posting's full text. In a cover letter, a figure the posting gives is
   * a fact about the employer and is not flagged (unless the sentence states
   * it about the candidate: "I", "my", "we"…).
   */
  jobText?: string;
  /**
   * The job title. A gap keyword that only occurs inside an occurrence of the
   * title ("…the Senior React Engineer role") is not flagged in a cover
   * letter or in the CV headline.
   */
  jobTitle?: string;
}

interface Fragment {
  location: string;
  text: string;
  /** Gap keywords inside an occurrence of the job title are not flagged here. */
  titleExempt?: boolean;
}

type Flag = Omit<IntegrityFlag, "id" | "source" | "dismissed">;

function hash(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

/** The flags of one document, with ids, without repeats, most serious first. */
function finish(flags: Flag[], doc: "resume" | "letter"): IntegrityFlag[] {
  const seen = new Set<string>();
  const out: IntegrityFlag[] = [];
  for (const f of flags) {
    const id = `flag_${hash(`${f.type}|${f.location}|${f.text}`)}`;
    if (seen.has(id)) continue;
    seen.add(id);
    out.push({ ...f, id, source: "deterministic", dismissed: false, doc });
  }
  const rank = { high: 0, medium: 1, low: 2 };
  return out.sort((a, b) => rank[a.severity] - rank[b.severity]);
}

const quoteList = (items: string[]): string => {
  const q = items.map((x) => `“${x}”`);
  return q.length <= 1 ? q.join("") : `${q.slice(0, -1).join(", ")} and ${q[q.length - 1]}`;
};

/* ------------------------------ numbers ----------------------------- */

interface Num {
  value: number;
  kind: "plain" | "pct" | "x";
  /** Canonical unit of a quantity ("ms", "h", "tb", "pt"…); "" when there is none. */
  unit: string;
  /** Currency symbol written before the amount ("$", "€"), if any. */
  currency?: string;
  /** Multiplier written after the digits ("20k" -> 1000), if any. */
  scale?: number;
  raw: string;
  index: number;
  end: number;
  /** No currency, unit, multiplier or "+". */
  bare: boolean;
  years: boolean;
}

const NUM_RE = /([$€£¥₹]\s?)?(\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?)/gu;

/** Scale words and abbreviations: "20k", "2M", "1.5bn", "2 million", "1,5 Mio". */
const MULT = new Map<string, number>([
  ["k", 1e3], ["thousand", 1e3],
  ["m", 1e6], ["mm", 1e6], ["mn", 1e6], ["mln", 1e6], ["mio", 1e6], ["million", 1e6], ["millions", 1e6],
  ["millionen", 1e6], ["millones", 1e6], ["milioni", 1e6], ["miljoen", 1e6],
  ["b", 1e9], ["bn", 1e9], ["bln", 1e9], ["mrd", 1e9], ["billion", 1e9], ["billions", 1e9], ["milliard", 1e9], ["milliards", 1e9],
  ["trillion", 1e12], ["tn", 1e12],
]);

/** Written unit -> canonical unit. */
const UNIT_WORDS = new Map<string, string>([
  ["ms", "ms"], ["msec", "ms"], ["msecs", "ms"], ["millisecond", "ms"], ["milliseconds", "ms"],
  ["s", "s"], ["sec", "s"], ["secs", "s"], ["second", "s"], ["seconds", "s"],
  ["min", "min"], ["mins", "min"], ["minute", "min"], ["minutes", "min"],
  ["h", "h"], ["hr", "h"], ["hrs", "h"], ["hour", "h"], ["hours", "h"],
  ["d", "d"], ["day", "d"], ["days", "d"],
  ["wk", "wk"], ["wks", "wk"], ["week", "wk"], ["weeks", "wk"],
  ["mo", "mo"], ["mos", "mo"], ["mth", "mo"], ["mths", "mo"], ["month", "mo"], ["months", "mo"],
  ["kb", "kb"], ["mb", "mb"], ["gb", "gb"], ["tb", "tb"], ["pb", "pb"],
  ["kib", "kib"], ["mib", "mib"], ["gib", "gib"], ["tib", "tib"],
  ["kbps", "kbps"], ["mbps", "mbps"], ["gbps", "gbps"],
  ["hz", "hz"], ["khz", "khz"], ["mhz", "mhz"], ["ghz", "ghz"],
  ["rps", "rps"], ["qps", "qps"], ["tps", "tps"], ["rpm", "rpm"], ["fps", "fps"],
  ["km", "km"], ["kg", "kg"], ["lb", "lb"], ["lbs", "lb"], ["kw", "kw"], ["kwh", "kwh"], ["mw", "mw"], ["mwh", "mwh"],
  ["pp", "pt"], ["pt", "pt"], ["pts", "pt"], ["point", "pt"], ["points", "pt"], ["bps", "bp"],
]);

/** Canonical unit -> [family, factor to the family's base], so "0.8 seconds" equals "800ms". */
const UNIT_BASE = new Map<string, [string, number]>([
  ["ms", ["time", 0.001]], ["s", ["time", 1]], ["min", ["time", 60]], ["h", ["time", 3600]],
  ["d", ["time", 86400]], ["wk", ["time", 604800]], ["mo", ["time", 2629800]],
  ["kb", ["bytes", 1e3]], ["mb", ["bytes", 1e6]], ["gb", ["bytes", 1e9]], ["tb", ["bytes", 1e12]], ["pb", ["bytes", 1e15]],
  ["kib", ["bytes", 1024]], ["mib", ["bytes", 1024 ** 2]], ["gib", ["bytes", 1024 ** 3]], ["tib", ["bytes", 1024 ** 4]],
  ["kbps", ["bitrate", 1e3]], ["mbps", ["bitrate", 1e6]], ["gbps", ["bitrate", 1e9]],
  ["hz", ["freq", 1]], ["khz", ["freq", 1e3]], ["mhz", ["freq", 1e6]], ["ghz", ["freq", 1e9]],
]);

/** "Present" in a date field, in the languages the years rule reads. */
const PRESENT_RE =
  /present|current|now|today|ongoing|(?<!\p{L})(?:heute|aktuell|derzeit|jetzt|laufend|aujourd'hui|actuel(?:le)?|en cours|présent|actualidad|actualmente|presente|actual|hoy|oggi|attuale|in corso|heden|huidig|nu|atual|atualmente|hoje)(?!\p{L})/iu;
const ORDINALS = new Set(["st", "nd", "rd", "th", "er", "re", "ère", "eme", "ème", "e", "è", "º", "ª"]);
const GLUED_YEARS = new Set(["y", "yr", "yrs", "year", "years"]);
const PCT_WORDS = new Set(["percent", "pct", "prozent", "procent", "porcento", "pourcent"]);
/** "3 times faster" is a multiplier; "promoted 3 times" is a count. */
const COMPARATIVE_AFTER = /^\s+(?:faster|quicker|slower|more|less|fewer|higher|lower|greater|larger|bigger|smaller|better|cheaper|the|as|over)(?!\p{L})/iu;
/** Years of experience, in English, German, French, Spanish, Italian, Dutch and Portuguese. */
const YEARS_AFTER =
  /^\s?\+?\s?-?\s?(?:years?|yrs?|jahre|jahren|jahr|j(?:ä|ae)hrig\p{L}*|ans?|années?|años?|anos?|anni|anno|jaar|jaren)(?!\p{L})/iu;
const LATIN_RUN = /^[A-Za-z\u00c0-\u00d6\u00d8-\u00f6\u00f8-\u00ff\u00ba\u00aa]+/;
const SPACE_OR_HYPHEN = /^(?:[ \t\u00a0\u202f]|-(?=\p{L}))/u;

interface Suffix {
  len: number;
  kind?: "pct" | "x";
  mult?: number;
  unit?: string;
  years?: boolean;
  /** An ordinal or a code ("2nd", "3D", "5G", "1990s"): not a figure. */
  skip?: boolean;
}

/** What is written directly against the digits: "800ms", "5TB", "3x", "20k", "30%", "2nd", "3D". */
function gluedSuffix(rest: string, digits: string): Suffix | null {
  if (rest[0] === "%") return { len: 1, kind: "pct" };
  if (rest[0] === "×") return { len: 1, kind: "x" };
  const run = LATIN_RUN.exec(rest)?.[0];
  if (!run) return null;
  const low = run.toLowerCase();
  const len = run.length;
  if (/[\p{L}\p{N}_]/u.test(rest[len] ?? "")) return { len, skip: true }; // "3D2", "5G网络"
  if (ORDINALS.has(low)) return { len, skip: true };
  if (low === "x") return { len, kind: "x" };
  const mult = MULT.get(low);
  if (mult !== undefined) return { len, mult };
  if (GLUED_YEARS.has(low)) return { len, years: true };
  if (low === "s" && /0$/.test(digits) && (digits.length === 2 || digits.length === 4)) return { len, skip: true }; // 1990s, 20s
  if (low === "d" && digits.length === 1) return { len, skip: true }; // 2D, 3D
  const unit = UNIT_WORDS.get(low);
  if (unit !== undefined) return { len, unit };
  return { len, skip: true }; // code-like: 5G, 2FA, 1080p, 64bit, 9am
}

/** A unit written after a space or hyphen: "800 ms", "40 hours", "30 per cent", "3-fold", "18-month". */
function spacedSuffix(rest: string): Suffix | null {
  const sep = SPACE_OR_HYPHEN.exec(rest)?.[0];
  if (sep === undefined) return null;
  const tail = rest.slice(sep.length);
  const phrase = (re: RegExp) => re.exec(tail)?.[0];
  let m: string | undefined;
  if (tail[0] === "%") return { len: sep.length + 1, kind: "pct" };
  if (tail[0] === "×") return { len: sep.length + 1, kind: "x" };
  if ((m = phrase(/^percentage[ -]points?(?!\p{L})/iu))) return { len: sep.length + m.length, unit: "pt" };
  if ((m = phrase(/^basis[ -]points?(?!\p{L})/iu))) return { len: sep.length + m.length, unit: "bp" };
  if ((m = phrase(/^(?:per|pour|por)[ -]?(?:cent|ciento|cento)(?!\p{L})/iu))) return { len: sep.length + m.length, kind: "pct" };
  const word = /^\p{L}+/u.exec(tail)?.[0];
  if (!word || /^\p{L}/u.test(tail.slice(word.length, word.length + 1))) return null;
  const low = word.toLowerCase();
  const len = sep.length + word.length;
  if (PCT_WORDS.has(low)) return { len, kind: "pct" };
  if (low === "fold") return { len, kind: "x" };
  if (low === "times") return COMPARATIVE_AFTER.test(tail.slice(word.length)) ? { len, kind: "x" } : null;
  // "0.3 s", "40 h" are times; "5 m", "3 d", "2 b" (and "2 h-index") are too ambiguous without the digits glued to them
  if (low.length < 2) {
    if (low !== "s" && low !== "h") return null;
    if (sep === "-" || !/^(?:$|[\s.,;:)!?/])/u.test(tail.slice(word.length))) return null;
  }
  const mult = MULT.get(low);
  if (mult !== undefined && low !== "mm") return { len, mult };
  const unit = UNIT_WORDS.get(low);
  if (unit !== undefined) return { len, unit };
  return null;
}

const clean = (v: number) => Number(v.toPrecision(12));
/** How far after a number its unit can reach ("percentage points", "times faster"). */
const TAIL = 48;

/** How a number continues after its digits (or words): suffix, "+", years. */
function readNumberTail(text: string, start: number, end: number, digits: string, currency: boolean, base: number): Num | null {
  let value = base;
  let kind: Num["kind"] = "plain";
  let unit = "";
  let years = false;
  let consumed = false;
  let scale: number | undefined;
  const take = (s: Suffix) => {
    end += s.len;
    consumed = true;
    if (s.kind) kind = s.kind;
    if (s.mult) {
      value *= s.mult;
      scale = s.mult;
    }
    if (s.unit) unit = s.unit;
    if (s.years) years = true;
  };
  if (digits) {
    const glued = gluedSuffix(text.slice(end, end + TAIL), digits);
    if (glued?.skip) return null;
    if (glued) take(glued);
  }
  let plus = false;
  if (text[end] === "+") {
    plus = true;
    end++;
  }
  if (!consumed) {
    const spaced = spacedSuffix(text.slice(end, end + TAIL));
    if (spaced) take(spaced);
  }
  if (!consumed || years) years = years || YEARS_AFTER.test(text.slice(end, end + TAIL));
  if (!Number.isFinite(value)) return null;
  return {
    value: clean(value),
    kind,
    unit,
    raw: text.slice(start, end).trim(),
    index: start,
    end,
    bare: !currency && !consumed && !plus,
    scale,
    years: years && kind === "plain" && !unit,
  };
}

export function extractNumbers(text: string): Num[] {
  const out: Num[] = [];
  for (const m of text.matchAll(NUM_RE)) {
    const index = m.index ?? 0;
    const before = index > 0 ? text[index - 1] : " ";
    // glued to letters or part of a code / date / ratio: B2B, v2, P95, 24/7, 12/2020, C++17
    if (/[\p{L}\p{N}_.#/@]/u.test(before) && !m[1]) continue;
    if (before === "-" && index > 1 && /[\p{L}]/u.test(text[index - 2])) continue; // "ISO-27001", "COVID-19"
    if (before === "+" && text[index - 2] === "+") continue;
    const digits = m[2].replace(/,/g, "");
    const end = index + m[0].length;
    if (digits === "360" && /^[\s-]*(°|degree|review|feedback|view)/i.test(text.slice(end, end + 12))) continue;
    const n = readNumberTail(text, index, end, digits, Boolean(m[1]), parseFloat(digits));
    if (!n) continue;
    if (m[1]) n.currency = m[1].trim();
    const after = text[n.end] ?? " ";
    if (/[\p{L}\p{N}_]/u.test(after)) continue;
    if (after === "/" && /\p{N}/u.test(text[n.end + 1] ?? "")) continue;
    out.push(n);
  }
  return out;
}

/* Numbers written as words: "forty-five", "one hundred and twenty", "threefold". */

const SMALL_WORDS = new Map<string, number>([
  ["zero", 0], ["one", 1], ["two", 2], ["three", 3], ["four", 4], ["five", 5], ["six", 6], ["seven", 7], ["eight", 8], ["nine", 9],
]);
const TEEN_WORDS = new Map<string, number>([
  ["ten", 10], ["eleven", 11], ["twelve", 12], ["thirteen", 13], ["fourteen", 14], ["fifteen", 15], ["sixteen", 16],
  ["seventeen", 17], ["eighteen", 18], ["nineteen", 19],
]);
const TENS_WORDS = new Map<string, number>([
  ["twenty", 20], ["thirty", 30], ["forty", 40], ["fifty", 50], ["sixty", 60], ["seventy", 70], ["eighty", 80], ["ninety", 90],
]);
const SCALE_WORDS = new Map<string, number>([["thousand", 1e3], ["million", 1e6], ["billion", 1e9]]);
const FOLD_RE = /(?<![\p{L}-])(two|three|four|five|six|seven|eight|nine|ten|twenty|hundred|thousand)fold(?!\p{L})/giu;
const FOLD_VALUES: Record<string, number> = { two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twenty: 20, hundred: 100, thousand: 1000 };

type WordKind = "small" | "teen" | "tens" | "hundred" | "scale";

function wordKind(w: string): WordKind | null {
  if (SMALL_WORDS.has(w)) return "small";
  if (TEEN_WORDS.has(w)) return "teen";
  if (TENS_WORDS.has(w)) return "tens";
  if (w === "hundred") return "hundred";
  if (SCALE_WORDS.has(w)) return "scale";
  return null;
}

const FOLLOWS: Record<WordKind, WordKind[]> = {
  small: ["hundred", "scale"],
  teen: ["hundred", "scale"],
  tens: ["small", "scale"],
  hundred: ["small", "teen", "tens", "scale"],
  scale: ["small", "teen", "tens", "hundred"],
};

interface SpelledNum extends Num {
  /** Worth checking in a CV: a specific figure, not "one" or "a hundred". */
  notable: boolean;
}

const NUMBER_WORD_RE = new RegExp(
  `(?<![\\p{L}-])(?:${[...SMALL_WORDS.keys(), ...TEEN_WORDS.keys(), ...TENS_WORDS.keys(), "hundred", ...SCALE_WORDS.keys()].join("|")})(?!\\p{L})`,
  "giu",
);
/** The next word of a spelled number: "forty-five", "one hundred and twenty", "two million". */
const NEXT_NUMBER_WORD_RE = /([ \t\u00a0-]+)(?:(and)[ \t\u00a0]+)?(\p{L}+)/iuy;

function spelledNumbers(text: string): SpelledNum[] {
  const out: SpelledNum[] = [];
  let readTo = 0;
  for (const m of text.matchAll(NUMBER_WORD_RE)) {
    const start = m.index ?? 0;
    if (start < readTo) continue;
    let total = 0;
    let current = 0;
    let count = 0;
    let specific = false;
    let prev: WordKind = wordKind(m[0].toLowerCase())!;
    const apply = (w: string, kind: WordKind) => {
      if (kind === "small") current += SMALL_WORDS.get(w)!;
      else if (kind === "teen") current += TEEN_WORDS.get(w)!;
      else if (kind === "tens") current += TENS_WORDS.get(w)!;
      else if (kind === "hundred") current = (current || 1) * 100;
      else {
        total += (current || 1) * SCALE_WORDS.get(w)!;
        current = 0;
      }
      if (kind === "teen" || kind === "tens" || ((kind === "hundred" || kind === "scale") && count > 0)) specific = true;
      prev = kind;
      count++;
    };
    apply(m[0].toLowerCase(), prev);
    let end = start + m[0].length;
    for (;;) {
      NEXT_NUMBER_WORD_RE.lastIndex = end;
      const next = NEXT_NUMBER_WORD_RE.exec(text);
      if (!next) break;
      const w = next[3].toLowerCase();
      const kind = wordKind(w);
      if (!kind || !FOLLOWS[prev].includes(kind)) break;
      // "and" only joins "hundred and twenty", "thousand and five"
      if (next[2] && (next[1].includes("-") || (prev !== "hundred" && prev !== "scale") || kind === "hundred" || kind === "scale")) break;
      apply(w, kind);
      end = next.index + next[0].length;
    }
    readTo = end;
    const n = readNumberTail(text, start, end, "", false, total + current);
    if (!n) continue;
    const after = text[n.end] ?? " ";
    if (/[\p{N}_/]/u.test(after)) continue;
    // "twenty-first century", "thirty-something": an ordinal or an approximation, not a figure
    if (n.bare && /^-(?:first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|something|odd|ish)(?!\p{L})/iu.test(text.slice(n.end, n.end + 12))) continue;
    const notable = n.kind !== "plain" || (specific && n.value > 10);
    out.push({ ...n, notable });
  }
  for (const m of text.matchAll(FOLD_RE)) {
    const index = m.index ?? 0;
    out.push({
      value: FOLD_VALUES[m[1].toLowerCase()], kind: "x", unit: "", raw: m[0], index, end: index + m[0].length,
      bare: false, years: false, notable: true,
    });
  }
  return out;
}

/** Every figure in a CV or letter fragment that the check looks at, in reading order. */
function figuresIn(text: string): Num[] {
  return [...extractNumbers(text), ...spelledNumbers(text).filter((n) => n.notable)].sort((a, b) => a.index - b.index);
}

interface Known {
  plain: Set<number>;
  pct: Set<number>;
  x: Set<number>;
  /** "family:base value" of quantities with a unit ("time:0.8"). */
  units: Set<string>;
  /** Amount -> the currency symbols it is written with ("" = none). */
  money: Map<number, Set<string>>;
  /** Figures the text states as a number of years ("6 years of experience"). */
  years: Set<number>;
  spanYears: number;
}

function unitKey(unit: string, value: number): string {
  const [family, factor] = UNIT_BASE.get(unit) ?? [unit, 1];
  return `${family}:${clean(value * factor)}`;
}

function addKnown(known: Known, n: Pick<Num, "value" | "kind" | "unit" | "currency">) {
  known.plain.add(n.value);
  if (n.kind === "pct") known.pct.add(n.value);
  else if (n.kind === "x") known.x.add(n.value);
  else if (n.unit) known.units.add(unitKey(n.unit, n.value));
  else {
    const symbols = known.money.get(n.value) ?? new Set<string>();
    symbols.add(n.currency ?? "");
    known.money.set(n.value, symbols);
  }
}

/**
 * The currencies the profile writes this amount in, when they all differ
 * from the figure's ("$500K" in the profile, "€500K" in the CV); otherwise
 * null. An amount the profile also writes without a symbol is not judged.
 */
function otherCurrencies(known: Known, n: Num): string[] | null {
  if (!n.currency || n.kind !== "plain" || n.unit) return null;
  const symbols = known.money.get(n.value);
  if (!symbols || symbols.has("") || symbols.has(n.currency)) return null;
  return [...symbols];
}

function isKnown(known: Known, n: Num): boolean {
  if (n.kind === "x") return known.x.has(n.value);
  if (n.kind === "pct") return known.pct.has(n.value);
  if (n.unit) return known.units.has(unitKey(n.unit, n.value));
  if (otherCurrencies(known, n)) return false;
  return known.plain.has(n.value);
}


const RANGE_GAP = /^\s*(?:to|-|–|—|and|or|through|thru|vs\.?|versus|→|->|bis|à|a|al|tot)\s*$/iu;
const ONE_UNIT_RE = /(?<!\p{L})(?:an?|one|per|each|every)\s+(second|minute|hour|day|week|month)(?!\p{L})/giu;
const MULTIPLIED_RE = /(?<!\p{L})(?:(doubl|tripl|quadrupl)(?:ed|es|ing|e)|(twice))(?!\p{L})/giu;

/** Figures a text states, with the forms it writes them in. */
function knownFromText(text: string): Known {
  const known: Known = { plain: new Set(), pct: new Set(), x: new Set(), units: new Set(), money: new Map(), years: new Set(), spanYears: 0 };
  const nums = [...extractNumbers(text), ...spelledNumbers(text)].sort((a, b) => a.index - b.index);
  nums.forEach((n, i) => {
    addKnown(known, n);
    if (n.years) known.years.add(n.value);
    // "from 10 to 3 days", "20–35%": a unit written once covers both ends of the range.
    const next = nums[i + 1];
    if (!next || !RANGE_GAP.test(text.slice(n.end, next.index))) return;
    const typed = (x: Num) => x.kind !== "plain" || x.unit !== "";
    if (!typed(n) && typed(next)) addKnown(known, { ...next, value: n.value });
    if (typed(n) && !typed(next)) addKnown(known, { ...n, value: next.value });
    if (next.years && n.kind === "plain" && !n.unit) known.years.add(n.value); // "5-7 years"

    // "$20–30M", "5-10k": a scale written once covers the lower end too (not "from 800 to 1.2k").
    if (!n.scale && next.scale && n.kind === "plain" && !n.unit && n.value * next.scale <= next.value) {
      addKnown(known, { ...n, value: clean(n.value * next.scale), currency: n.currency ?? next.currency });
    }
  });
  for (const m of text.matchAll(ONE_UNIT_RE)) known.units.add(unitKey(UNIT_WORDS.get(m[1].toLowerCase())!, 1));
  for (const m of text.matchAll(MULTIPLIED_RE)) {
    const stemWord = (m[1] ?? "").toLowerCase();
    known.x.add(m[2] ? 2 : stemWord === "doubl" ? 2 : stemWord === "tripl" ? 3 : 4);
  }
  if (/(?<!\p{L})dozens?(?!\p{L})/iu.test(text)) known.plain.add(12);
  return known;
}

/* Contact details: their digits are not figures the candidate stated. */

const URL_RE =
  /(?:https?:\/\/|www\.)[^\s|,;<>()]+|(?<![\p{L}\p{N}@.-])(?:[\p{L}\p{N}-]+\.)+(?:com|net|org|io|dev|me|co|ai|app|info|biz|eu|uk|de|fr|es|it|nl|pt|ch|at|be|se|no|dk|fi|pl|ie|ca|au|in|us|design|page|site|tech|xyz)(?:\/[^\s|,;<>()]*)?(?![\p{L}\p{N}])/giu;
const US_STATES =
  "AL|AK|AZ|AR|CA|CO|CT|DE|DC|FL|GA|HI|ID|IL|IN|IA|KS|KY|LA|ME|MD|MA|MI|MN|MS|MO|MT|NE|NV|NH|NJ|NM|NY|NC|ND|OH|OK|OR|PA|RI|SC|SD|TN|TX|UT|VT|VA|WA|WV|WI|WY";
const US_ZIP_RE = new RegExp(`\\b(?:${US_STATES})\\s+\\d{5}(?:-\\d{4})?\\b`, "g");
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * The text without e-mail addresses, phone numbers (any spelling of the
 * profile's own), links, the location and US postcodes. A short line that
 * held an e-mail address or phone number is the contact line: it goes whole,
 * postcode included.
 */
function withoutContactDetails(text: string, contact: ContactInfo): string {
  let out = redactContacts(text).text;
  const phone = contact.phone ?? "";
  const digits = phone.replace(/\D/g, "");
  if (digits.length >= 7) {
    const forms = new Set([digits]);
    if (/^\s*(?:\+|00)/.test(phone)) {
      for (let cut = 1; cut <= 3 && digits.length - cut >= 7; cut++) forms.add(digits.slice(cut));
    }
    for (const d of forms) out = out.replace(new RegExp(`\\+?${d.split("").join("[\\s().-]{0,3}")}`, "g"), PHONE_PLACEHOLDER);
  }
  out = out.replace(URL_RE, " ");
  for (const s of [contact.location ?? "", ...(contact.links ?? []).map((l) => l.url ?? "")]) {
    if (s.trim().length >= 3) out = out.replace(new RegExp(escapeRe(s.trim()), "gi"), " ");
  }
  out = out
    .split("\n")
    .map((line) => (line.length <= 200 && (line.includes(EMAIL_PLACEHOLDER) || line.includes(PHONE_PLACEHOLDER)) ? "" : line))
    .join("\n");
  return out.replace(US_ZIP_RE, " ");
}

const YEAR_RE = /(?<!\d)(?:19|20)\d{2}(?!\d)/g;
/** "03/2019", "3.2019", "2019-03", "2019/03": the year of a written date. */
const DATE_YEAR_RE = /(?<![\d.\/-])\d{1,2}[./-]((?:19|20)\d{2})(?!\d)|(?<!\d)((?:19|20)\d{2})[./-]\d{1,2}(?![\d.\/-])/g;

function profileDates(profile: MasterProfile): string[] {
  return [
    ...profile.experience.flatMap((x) => [x.startDate, x.endDate]),
    ...profile.education.flatMap((x) => [x.startDate, x.endDate]),
    ...profile.projects.flatMap((x) => [x.startDate, x.endDate]),
    ...profile.certifications.map((x) => x.date),
    ...profile.custom.flatMap((s) => s.items.map((i) => i.date)),
  ];
}

/** The live workspace re-checks on every edit with the same profile and posting: keep the last few results. */
const KNOWN_CACHE = new Map<string, Known>();
function memoKnown(key: string, make: () => Known): Known {
  const hit = KNOWN_CACHE.get(key);
  if (hit) return hit;
  const known = make();
  if (KNOWN_CACHE.size >= 8) KNOWN_CACHE.delete(KNOWN_CACHE.keys().next().value as string);
  KNOWN_CACHE.set(key, known);
  return known;
}

function knownNumbers(profile: MasterProfile, text: string, currentYear: number): Known {
  const c = profile.contact;
  const key = JSON.stringify([currentYear, c.phone, c.location, c.links, profileDates(profile)]);
  return memoKnown(`profile|${key}|${text}`, () => buildKnownNumbers(profile, text, currentYear));
}

function buildKnownNumbers(profile: MasterProfile, text: string, currentYear: number): Known {
  const body = withoutContactDetails(text, profile.contact);
  const known = knownFromText(body);
  for (const d of profileDates(profile)) for (const y of d.match(YEAR_RE) ?? []) known.plain.add(+y);
  for (const m of body.matchAll(DATE_YEAR_RE)) known.plain.add(+(m[1] ?? m[2]));
  let first = Infinity;
  let last = -Infinity;
  for (const x of profile.experience) {
    for (const d of [x.startDate, x.endDate]) {
      for (const y of d.match(/\b(?:19|20)\d{2}\b/g) ?? []) {
        first = Math.min(first, +y);
        last = Math.max(last, +y);
      }
      if (PRESENT_RE.test(d) || (d === x.endDate && !d.trim() && x.startDate.trim())) last = Math.max(last, currentYear);
    }
  }
  if (Number.isFinite(first) && Number.isFinite(last)) known.spanYears = Math.max(0, last - first);
  return known;
}

/** Product names whose version follows them: "Python 3", "Windows 11", "Office 365", "Industry 4.0". */
const VERSIONED = new Set([
  "python", "java", "javascript", "typescript", "ecmascript", "es", "php", "perl", "ruby", "rails", "scala", "kotlin",
  "swift", "go", "golang", "rust", "c++", "c#", "net", ".net", "asp.net", "dotnet", "node", "node.js", "nodejs", "angular",
  "angularjs", "react", "vue", "vue.js", "ember", "django", "flask", "laravel", "symfony", "spring", "boot", "bootstrap",
  "jquery", "html", "css", "sass", "tailwind", "webpack", "windows", "server", "macos", "os", "ios", "ipados", "watchos",
  "android", "ubuntu", "debian", "centos", "rhel", "fedora", "office", "microsoft", "dynamics", "excel", "outlook",
  "sharepoint", "exchange", "sql", "mysql", "postgres", "postgresql", "oracle", "mongodb", "redis", "elasticsearch",
  "hadoop", "spark", "kafka", "airflow", "tableau", "sap", "revit", "autocad", "solidworks", "photoshop", "illustrator",
  "indesign", "premiere", "xcode", "studio", "unity", "unreal", "iphone", "ipad", "galaxy", "pixel", "web", "industry",
  "ipv", "http", "oauth", "tls", "ssl", "usb", "bluetooth", "wifi", "version", "ver", "v", "release", "gen",
  "generation", "series", "level", "tier", "phase", "iso", "iec", "soc", "nist", "ieee", "rfc", "itil", "cmmi",
]);

/** A version written after a product name, not a figure: "Python 3", "Windows 11", "Industry 4.0", "1.2.3". */
function isVersion(text: string, n: Num): boolean {
  if (!n.bare || n.kind !== "plain") return false;
  if (/^\d+\.\d+\.\d+$/.test(n.raw)) return true;
  const word = /([\p{L}.][\p{L}\p{N}.+#]*)[ \u00a0]$/u.exec(text.slice(0, n.index))?.[1];
  return word !== undefined && VERSIONED.has(word.toLowerCase().replace(/\.+$/, ""));
}

/* Who a sentence is about: posting figures are accepted only in clauses that are not about the candidate. */

const FIRST_PERSON = new Set([
  "i", "me", "my", "mine", "myself", "we", "our", "ours", "ourselves", "us",
  "ich", "mein", "meine", "meinen", "meinem", "meiner", "mir", "mich", "wir", "unser", "unsere", "unserer", "unseren", "uns",
  "je", "j", "moi", "mon", "ma", "mes", "nous", "notre", "nos",
  "yo", "mi", "mis", "conmigo", "nosotros", "nosotras", "nuestro", "nuestra", "nuestros", "nuestras",
  "io", "mio", "mia", "miei", "mie", "noi", "nostro", "nostra", "nostri", "nostre",
  "ik", "mijn", "mij", "wij", "ons", "onze",
  "eu", "meu", "minha", "meus", "minhas", "nós", "nosso", "nossa", "nossos", "nossas",
]);
/** "your 4,500 colleagues": in a letter, the reader's, i.e. the employer's. German formal forms only capitalised. */
const SECOND_PERSON = new Set(["your", "yours", "votre", "vos", "vuestro", "vuestra", "vuestros", "vuestras", "vostro", "vostra", "vostri", "vostre", "uw"]);
const SECOND_PERSON_DE = new Set(["Ihr", "Ihre", "Ihren", "Ihrem", "Ihrer", "Ihres"]);
/** Words that open a clause with its own subject: "I was impressed that Northwind serves 2,000 customers". */
const CLAUSE_OPENERS = new Set([
  "that", "which", "who", "whom", "whose", "where", "when", "how", "why", "what", "because", "while", "whereas",
  "although", "though", "dass", "que", "qui", "che", "dat",
]);

function aboutCandidate(text: string, n: Num): boolean {
  let start = 0;
  let end = text.length;
  for (const m of text.matchAll(/[.!?;:]+(?=\s|$)|\n|\s[–—-]\s/g)) {
    const i = m.index ?? 0;
    if (i + m[0].length <= n.index) start = i + m[0].length;
    else if (i >= n.end) {
      end = i;
      break;
    }
  }
  const words = [...text.slice(start, end).matchAll(/\p{L}+/gu)].map((m) => ({ w: m[0], at: start + (m.index ?? 0) }));
  // "your team of 12", "help your 4,500 colleagues"
  const lead = words.filter(({ at }) => at < n.index).slice(-3);
  if (lead.some(({ w }) => SECOND_PERSON.has(w.toLowerCase()) || SECOND_PERSON_DE.has(w))) return false;
  let from = start;
  let to = end;
  for (const { w, at } of words) {
    if (!CLAUSE_OPENERS.has(w.toLowerCase())) continue;
    if (at < n.index) from = at + w.length;
    else if (at >= n.end) {
      to = at;
      break;
    }
  }
  // Forward, the clause ends at a comma or dash: "…reaches 3M patients, and I would love to…".
  // Backward it does not: "At Acme, I grew activation by 40%" is about the candidate.
  const stop = /[,;](?=\s)|\s[–—-]\s/.exec(text.slice(n.end, to));
  if (stop) to = n.end + stop.index;
  // all-caps words are acronyms ("US", "EU"), except the pronoun "I"
  return words.some(({ w, at }) => at >= from && at < to && (w === "I" || !/^\p{Lu}{2,}$/u.test(w)) && FIRST_PERSON.has(w.toLowerCase()));
}

function numberFlags(fragments: Fragment[], known: Known, posting?: Known): Flag[] {
  const flags: Flag[] = [];
  for (const f of fragments) {
    for (const n of figuresIn(f.text)) {
      // Years of experience are checked against the years the profile states and the span of
      // its dates, never against an unrelated figure ("12 dashboards" does not back "12 years").
      if (!n.years && isKnown(known, n)) continue;
      // A fact the posting gives about the employer, not a claim about the candidate.
      if (posting && isKnown(posting, n) && !aboutCandidate(f.text, n)) continue;
      if (n.years) {
        if (known.years.has(n.value) || (known.spanYears > 0 && n.value <= known.spanYears + 1)) continue;
        flags.push({
          severity: "high",
          type: "unverified_metric",
          location: f.location,
          text: n.raw,
          reason: known.spanYears > 0
            ? `“${n.raw} years” is more than the ${known.spanYears} years your profile's dates cover.`
            : `“${n.raw} years” can't be checked: your profile has no dated experience.`,
          suggestion: "Correct the number of years or add the missing roles and dates to your profile.",
        });
        continue;
      }
      if (isVersion(f.text, n)) continue;
      // A duration in days, weeks or months ("a 6-month contract") is often worked out from the dates: rate it like a bare number.
      const duration = n.unit === "d" || n.unit === "wk" || n.unit === "mo";
      const small = (n.bare || duration) && n.value <= 10 && Number.isInteger(n.value);
      const strong = !duration && (n.kind !== "plain" || !n.bare || n.value >= 1000);
      const typed = n.kind !== "plain" || n.unit !== "";
      const currencies = otherCurrencies(known, n);
      flags.push({
        severity: small ? "low" : strong ? "high" : "medium",
        type: "unverified_metric",
        location: f.location,
        text: n.raw,
        reason: currencies
          ? `Your profile gives this amount in ${currencies.join(" / ")}, not in ${n.currency}.`
          : typed && known.plain.has(n.value)
          ? `Your profile mentions ${n.value.toLocaleString("en-US")}, but not “${n.raw}”.`
          : `The figure “${n.raw}” does not appear anywhere in your profile.`,
        suggestion: "Keep it only if it is accurate; otherwise correct or remove it. Add real figures to your profile so they can be used with confidence.",
      });
    }
  }
  return flags;
}

/* ------------------------------- facts ------------------------------ */

const norm = (s: string) =>
  s
    .normalize("NFKC")
    .replace(/[‐-―−]/g, "-")
    .replace(/[‘’]/g, "'")
    .replace(/\s+/g, " ")
    .replace(/[\s.,;:]+$/g, "")
    .trim()
    .toLowerCase();

/**
 * Month names by their first three letters (accents folded), in English,
 * German, French, Spanish, Italian, Dutch and Portuguese: "März", "févr.",
 * "agosto", "Okt". French "juin"/"juillet" need four letters.
 */
const MONTH_PREFIXES = new Map<string, number>([
  ["jan", 1], ["ene", 1], ["gen", 1],
  ["feb", 2], ["fev", 2],
  ["mar", 3], ["maa", 3], ["mrz", 3],
  ["apr", 4], ["avr", 4], ["abr", 4],
  ["may", 5], ["mai", 5], ["mag", 5], ["mei", 5],
  ["jun", 6], ["giu", 6], ["juin", 6],
  ["jul", 7], ["lug", 7], ["juil", 7],
  ["aug", 8], ["aou", 8], ["ago", 8],
  ["sep", 9], ["set", 9],
  ["oct", 10], ["okt", 10], ["ott", 10], ["out", 10],
  ["nov", 11],
  ["dec", 12], ["dez", 12], ["dic", 12],
]);

function monthOf(word: string): number | undefined {
  const w = word.normalize("NFD").replace(/\p{M}+/gu, "").toLowerCase();
  return w.startsWith("jui") ? MONTH_PREFIXES.get(w.slice(0, 4)) : MONTH_PREFIXES.get(w.slice(0, 3));
}

/** Canonical form of a date string, so "January 2020", "Jan 2020", "01/2020" and "Januar 2020" compare equal. */
export function dateKey(date: string): string {
  const d = norm(date);
  if (!d) return "";
  if (PRESENT_RE.test(d)) return "present";
  const year = d.match(/\b(?:19|20)\d{2}\b/)?.[0];
  if (!year) return d;
  let month = "";
  const word = d.match(/\p{L}{3,}/u)?.[0];
  const named = word ? monthOf(word) : undefined;
  if (named) month = String(named);
  else {
    const m = d.replace(year, " ").match(/\b(\d{1,2})\b/);
    if (m && +m[1] >= 1 && +m[1] <= 12) month = String(+m[1]);
  }
  return month ? `${year}-${month}` : year;
}

/**
 * Facts the CV states differently from the profile. Each flag is about one
 * field and its location ends with that field ("Contact › Phone",
 * "Work Experience › Acme Corp › Start date"), so two fields blanked to
 * "(empty)" are two flags, each dismissed on its own.
 */
function factFlags(resume: ResumeDoc, profile: MasterProfile, locs: ResumeLocations): Flag[] {
  const flags: Flag[] = [];
  const changed = (location: string, label: string, now: string, was: string, isDate = false) => {
    const same = isDate ? dateKey(now) === dateKey(was) : norm(now) === norm(was);
    if (same) return;
    flags.push({
      severity: "high",
      type: "changed_fact",
      location,
      text: now || "(empty)",
      reason: `${label} differs from your profile (“${was || "empty"}”).`,
      suggestion: `Restore “${was}”, or update your profile if the profile is the one that is wrong.`,
    });
  };
  const unknown = (location: string, text: string, what: string) =>
    flags.push({
      severity: "high",
      type: "changed_fact",
      location,
      text,
      reason: `This ${what} is not in your profile.`,
      suggestion: `Remove it, or add the ${what} to your profile first.`,
    });

  if (norm(profile.contact.fullName)) changed(at("Contact", "Name"), "Name", resume.contact.fullName, profile.contact.fullName);
  if (norm(profile.contact.email)) changed(at("Contact", "Email"), "Email", resume.contact.email, profile.contact.email);
  if (norm(profile.contact.phone)) changed(at("Contact", "Phone"), "Phone", resume.contact.phone, profile.contact.phone);

  resume.experience.forEach((x, i) => {
    const p = profile.experience.find((e) => e.id === x.id) ?? profile.experience.find((e) => norm(e.company) === norm(x.company) && norm(e.title) === norm(x.title));
    const loc = locs.experience[i];
    if (!p) {
      unknown(loc, [x.title, x.company].filter(Boolean).join(", "), "role");
      return;
    }
    changed(at(loc, "Job title"), "Job title", x.title, p.title);
    changed(at(loc, "Employer"), "Employer", x.company, p.company);
    changed(at(loc, "Start date"), "Start date", x.startDate, p.startDate, true);
    changed(at(loc, "End date"), "End date", x.endDate, p.endDate, true);
  });
  resume.education.forEach((x, i) => {
    const p = profile.education.find((e) => e.id === x.id) ?? profile.education.find((e) => norm(e.institution) === norm(x.institution) && norm(e.degree) === norm(x.degree));
    const loc = locs.education[i];
    if (!p) {
      unknown(loc, [x.degree, x.institution].filter(Boolean).join(", "), "qualification");
      return;
    }
    changed(at(loc, "Degree"), "Degree", x.degree, p.degree);
    changed(at(loc, "Field of study"), "Field of study", x.field, p.field);
    changed(at(loc, "Institution"), "Institution", x.institution, p.institution);
    changed(at(loc, "Start date"), "Start date", x.startDate, p.startDate, true);
    changed(at(loc, "End date"), "End date", x.endDate, p.endDate, true);
  });
  resume.certifications.forEach((x, i) => {
    const p = profile.certifications.find((e) => e.id === x.id) ?? profile.certifications.find((e) => norm(e.name) === norm(x.name));
    const loc = locs.certifications[i];
    if (!p) {
      unknown(loc, x.name, "certification");
      return;
    }
    changed(at(loc, "Name"), "Certification name", x.name, p.name);
    changed(at(loc, "Issuer"), "Issuer", x.issuer, p.issuer);
    changed(at(loc, "Date"), "Date", x.date, p.date, true);
  });
  resume.projects.forEach((x, i) => {
    const p = profile.projects.find((e) => e.id === x.id) ?? profile.projects.find((e) => norm(e.name) === norm(x.name));
    if (!p) unknown(locs.projects[i], x.name, "project");
    else changed(at(locs.projects[i], "Name"), "Project name", x.name, p.name);
  });
  resume.languages.forEach((x, i) => {
    const byId = profile.languages.find((e) => e.id === x.id);
    const byName = profile.languages.find((e) => norm(e.language) === norm(x.language));
    // An entry retyped in place as another language of the profile is that language, not a renamed one.
    const p = byId && norm(byId.language) === norm(x.language) ? byId : (byName ?? byId);
    if (!p) {
      unknown("Languages", x.language, "language");
      return;
    }
    // Matched by id, so a language renamed in the CV ("German" to "Japanese") is caught here.
    changed(at(locs.languages[i], "Language"), "Language", x.language, p.language);
    changed(at(locs.languages[i], "Level"), `${p.language} level`, x.proficiency, p.proficiency);
  });
  return flags;
}

/* ------------------------------- skills ----------------------------- */

interface SkillContext {
  profileIdx: TextIndex;
  families: Set<string>;
  confirmed: string[];
  /** phraseKey of every skill and technology the profile lists, and of their items. */
  own: Set<string>;
  keywords: JobKeyword[];
  status: Map<string, string>;
  /** Token sequences of the job title (see maskTitle). */
  title: string[][];
}

const family = (stemmed: string) => (stemmed.length >= 6 ? stemmed.slice(0, 5) : stemmed);
const SKILL_STOP = new Set(["and", "or", "of", "the", "a", "an", "in", "for", "to", "with", "on", "skills", "skill"]);
/** Words that say how well or how long, not what: "Figma (advanced)", "German (C1)", "Docker (3 years)". */
const QUALIFIERS = new Set([
  "advanced", "intermediate", "basic", "basics", "beginner", "expert", "expertise", "proficient", "proficiency", "fluent",
  "fluency", "native", "conversational", "working", "knowledge", "familiar", "familiarity", "experience", "experienced",
  "exposure", "strong", "solid", "good", "excellent", "level", "years", "year", "yrs", "yr", "including", "incl", "e.g",
  "eg", "i.e", "ie", "etc", "various", "other", "related",
]);
const isFiller = (t: Tok) =>
  SKILL_STOP.has(t.norm) || QUALIFIERS.has(t.norm) || /^[abc][12]$/.test(t.norm) || /^[\p{N}.,]+$/u.test(t.norm);

/**
 * The separate skills an entry names: "Figma / Power BI", "Figma (Tableau,
 * Snowflake)", "Figma and Kubernetes" each name two or three. Compound names
 * stay whole ("CI/CD", "A/B testing", "TCP/IP", "R&D", "C++"), and the label
 * before a colon ("Design tools: Figma") claims nothing.
 */
function skillItems(entry: string): string[] {
  let s = entry;
  const colon = s.indexOf(":");
  if (colon > 0 && /[\p{L}\p{N}]/u.test(s.slice(colon + 1))) s = s.slice(colon + 1);
  return s
    .split(/[,;|()[\]{}•·]|\s(?:and|or|&|\+|\/|-|–|—)\s|(?<=[\p{L}\p{N}+#.]{3})\/(?=[\p{L}\p{N}]{3})/iu)
    .map((x) => x.trim())
    .filter((x) => /[\p{L}\p{N}]/u.test(x));
}

function titleForms(title: string | undefined): string[][] {
  const t = (title ?? "").trim();
  if (!t) return [];
  const forms = new Set<string>();
  const add = (s: string) => {
    const toks = tokenizeDetailed(s);
    if (toks.length >= 2) forms.add(toks.map((x) => x.plural).join(" "));
  };
  add(t);
  const bare = t.replace(/\([^)]*\)|\[[^\]]*\]/g, " ");
  add(bare);
  add(bare.split(/\s[-–—|/]\s|,|:/)[0]);
  return [...forms].map((f) => f.split(" ")).sort((a, b) => b.length - a.length);
}

/** The text with every occurrence of the job title blanked out (same length, so offsets hold). */
function maskTitle(text: string, forms: string[][]): string {
  if (forms.length === 0) return text;
  const src = prepareText(text);
  const toks = tokenizePrepared(src);
  let out = "";
  let last = 0;
  for (let i = 0; i < toks.length; i++) {
    const form = forms.find((f) => i + f.length <= toks.length && f.every((w, k) => toks[i + k].plural === w));
    if (!form) continue;
    const s = toks[i].start;
    const e = toks[i + form.length - 1].end;
    out += src.slice(last, s) + " ".repeat(e - s);
    last = e;
    i += form.length - 1;
  }
  return last === 0 ? text : out + src.slice(last);
}

function skillContext(profile: MasterProfile, profileText: string, opts: IntegrityOptions): SkillContext {
  const profileIdx = indexText(profileText);
  const own = new Set<string>();
  const addOwn = (s: string) => {
    for (const x of [s, ...skillItems(s)]) {
      const k = phraseKey(x);
      if (k) own.add(k);
    }
  };
  for (const g of profile.skills) g.skills.forEach(addOwn);
  for (const p of profile.projects) p.technologies.forEach(addOwn);
  profile.confirmedSkills.forEach(addOwn);
  return {
    profileIdx,
    families: new Set(profileIdx.toks.map((t) => family(t.stem))),
    confirmed: profile.confirmedSkills,
    own,
    keywords: opts.keywords ?? [],
    status: new Map((opts.matches ?? []).map((m) => [m.keywordId, m.status])),
    title: titleForms(opts.jobTitle),
  };
}

const isOwnSkill = (s: string, ctx: SkillContext) => ctx.own.has(phraseKey(s)) || ctx.confirmed.some((c) => samePhrase(c, s));

/** A job keyword the profile does not back: no match, not in the profile text, not confirmed. */
const isGap = (k: JobKeyword, ctx: SkillContext) =>
  (ctx.status.get(k.id) ?? "missing") === "missing" &&
  findKeyword(ctx.profileIdx, k).count === 0 &&
  !ctx.confirmed.some((c) => samePhrase(c, k.term));

/** Runs of words in a skills item that no keyword found in it accounts for. */
function uncoveredRuns(item: string, hits: JobKeyword[]): Array<{ text: string; toks: Tok[] }> {
  const src = prepareText(item);
  const forms = new Set<string>();
  for (const k of hits) {
    for (const f of [k.term, ...expandVariants(k.term, k.variants)]) {
      for (const t of tokenizeDetailed(f)) forms.add(t.norm).add(t.plural).add(t.stem);
    }
  }
  const runs: Array<{ text: string; toks: Tok[] }> = [];
  let cur: Tok[] = [];
  const flush = () => {
    if (cur.length) runs.push({ text: src.slice(cur[0].start, cur[cur.length - 1].end), toks: cur });
    cur = [];
  };
  for (const t of tokenizePrepared(src)) {
    if (isFiller(t) || forms.has(t.norm) || forms.has(t.plural) || forms.has(t.stem)) flush();
    else cur.push(t);
  }
  flush();
  return runs;
}

function runSupported(run: { text: string; toks: Tok[] }, ctx: SkillContext): boolean {
  if (isOwnSkill(run.text, ctx)) return true;
  if (findKeyword(ctx.profileIdx, { term: run.text }).count > 0) return true;
  return run.toks.length > 1 && run.toks.every((t) => ctx.families.has(family(t.stem)));
}

/** One flag per skills entry or technology: every keyword in it is checked, and every other word. */
function entryFlag(entry: string, location: string, ctx: SkillContext): Flag | null {
  const s = entry.trim();
  if (!s || isOwnSkill(s, ctx)) return null;
  const gaps: JobKeyword[] = [];
  const unsupported: string[] = [];
  // Item by item, never the entry as a whole: "AWS (S3, Redshift)" would be read as
  // "Long Form (ACRONYM)" and pass on "AWS" alone.
  for (const item of skillItems(s)) {
    if (isOwnSkill(item, ctx)) continue;
    const hits = ctx.keywords.filter((k) => findKeyword(item, k).count > 0);
    const itemGaps = hits.filter((k) => isGap(k, ctx));
    for (const k of itemGaps) if (!gaps.includes(k)) gaps.push(k);
    if (itemGaps.length === 0 && findKeyword(ctx.profileIdx, { term: item }).count > 0) continue;
    for (const run of uncoveredRuns(item, hits)) {
      if (!runSupported(run, ctx) && !unsupported.some((u) => phraseKey(u) === phraseKey(run.text))) unsupported.push(run.text);
    }
  }
  const verb = (xs: string[]) => (xs.length > 1 ? "are" : "is");
  if (gaps.length > 0) {
    const others = unsupported.length ? ` ${quoteList(unsupported)} ${verb(unsupported)} not mentioned in your profile either.` : "";
    return {
      severity: "high",
      type: "unsupported_skill",
      location,
      text: s,
      reason: `The posting asks for ${quoteList(gaps.map((k) => k.term))}, but nothing in your profile shows ${gaps.length > 1 ? "them" : "it"}.${others}`,
      suggestion: "Remove it, or mark “I have this” on the keyword if you genuinely do.",
    };
  }
  if (unsupported.length === 0) return null;
  return {
    severity: "medium",
    type: "unsupported_skill",
    location,
    text: s,
    reason: unsupported.length === 1 && phraseKey(unsupported[0]) === phraseKey(s)
      ? "This skill is not mentioned in your profile."
      : `${quoteList(unsupported)} ${verb(unsupported)} not mentioned in your profile.`,
    suggestion: "Keep it only if you really have it, and add it to your profile so it is treated as verified.",
  };
}

function skillFlags(resume: ResumeDoc, ctx: SkillContext, locs: ResumeLocations): Flag[] {
  const flags: Flag[] = [];
  const check = (entry: string, location: string) => {
    const f = entryFlag(entry, location, ctx);
    if (f) flags.push(f);
  };
  resume.skills.forEach((group, i) => {
    for (const skill of group.skills) check(skill, locs.skills[i]);
  });
  resume.projects.forEach((p, i) => {
    for (const tech of p.technologies) check(tech, at(locs.projects[i], "technologies"));
  });
  return flags;
}

function gapFlags(fragments: Fragment[], ctx: SkillContext): Flag[] {
  const flags: Flag[] = [];
  const gaps = ctx.keywords.filter((k) => (ctx.status.get(k.id) ?? "missing") === "missing");
  if (gaps.length === 0 || ctx.status.size === 0) return flags;
  for (const f of fragments) {
    if (!f.text.trim()) continue;
    const idx = indexText(f.titleExempt ? maskTitle(f.text, ctx.title) : f.text);
    for (const k of gaps) {
      if (findKeyword(idx, k).count === 0) continue;
      // Deterministic matching said the profile lacks it; double-check against the profile itself.
      if (findKeyword(ctx.profileIdx, k).count > 0) continue;
      const soft = k.category === "soft_skill" || k.category === "responsibility" || k.category === "qualification";
      flags.push({
        severity: soft ? "medium" : "high",
        type: "unsupported_skill",
        location: f.location,
        text: k.term,
        reason: `“${k.term}” is a job keyword your profile does not support, yet it is used here.`,
        suggestion: "Rewrite without it, or mark “I have this” on the keyword if you genuinely do.",
      });
    }
  }
  return flags;
}

/* ------------------------------ public ------------------------------ */

function resumeFragments(resume: ResumeDoc, locs: ResumeLocations): Fragment[] {
  const out: Fragment[] = [
    { location: "Headline", text: resume.contact.headline, titleExempt: true },
    { location: "Summary", text: resume.summary },
  ];
  resume.experience.forEach((x, n) => {
    const base = locs.experience[n];
    if (x.description.trim()) out.push({ location: at(base, "description"), text: x.description });
    x.bullets.forEach((b, i) => out.push({ location: at(base, `bullet ${i + 1}`), text: b }));
  });
  resume.projects.forEach((p, n) => {
    const base = locs.projects[n];
    if (p.description.trim()) out.push({ location: at(base, "description"), text: p.description });
    p.bullets.forEach((b, i) => out.push({ location: at(base, `bullet ${i + 1}`), text: b }));
  });
  resume.education.forEach((e, n) => {
    e.details.forEach((d, i) => out.push({ location: at(locs.education[n], `detail ${i + 1}`), text: d }));
  });
  resume.custom.forEach((s, n) => {
    s.items.forEach((item, m) => {
      item.bullets.forEach((b, i) => out.push({ location: at(locs.custom[n][m], `bullet ${i + 1}`), text: b }));
    });
  });
  return out.filter((f) => f.text.trim());
}

export function checkIntegrity(resume: ResumeDoc, profile: MasterProfile, opts: IntegrityOptions = {}): IntegrityFlag[] {
  const profileText = profileToPlainText(profile);
  const known = knownNumbers(profile, profileText, opts.currentYear ?? new Date().getFullYear());
  const ctx = skillContext(profile, profileText, opts);
  const locs = resumeLocations(resume);
  const fragments = resumeFragments(resume, locs);
  return finish([
    ...factFlags(resume, profile, locs),
    ...numberFlags(fragments, known),
    ...skillFlags(resume, ctx, locs),
    ...gapFlags(fragments, ctx),
  ], "resume");
}

export function checkCoverLetterIntegrity(letter: CoverLetter, profile: MasterProfile, opts: IntegrityOptions = {}): IntegrityFlag[] {
  const profileText = profileToPlainText(profile);
  const known = knownNumbers(profile, profileText, opts.currentYear ?? new Date().getFullYear());
  const postingText = [opts.jobTitle ?? "", opts.jobText ?? ""].join("\n").trim();
  const posting = postingText ? memoKnown(`posting|${postingText}`, () => knownFromText(postingText)) : undefined;
  const ctx = skillContext(profile, profileText, opts);
  const fragments = letter.paragraphs
    .map((text, i): Fragment => ({ location: `Cover letter › paragraph ${i + 1}`, text, titleExempt: true }))
    .filter((f) => f.text.trim());
  return finish([...numberFlags(fragments, known, posting), ...gapFlags(fragments, ctx)], "letter");
}
