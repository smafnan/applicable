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
import { findKeyword, indexText, productLikeKeyword, samePhrase, type TextIndex } from "./match";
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
  /**
   * Today, for "Present" and for counting months of experience. Defaults to
   * the middle of currentYear when only that is given, else to the real date.
   */
  now?: Date;
}

interface Fragment {
  location: string;
  text: string;
  /** Gap keywords inside an occurrence of the job title are not flagged here. */
  titleExempt?: boolean;
  /** The profile role this text belongs to: its figures should come from that role. */
  roleId?: string;
}

/** The date the checks count to. */
const today = (opts: IntegrityOptions): Date =>
  opts.now ?? (opts.currentYear !== undefined ? new Date(opts.currentYear, 5, 30) : new Date());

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
  /** "thousands of": a size with no figure; value is the least it can mean. */
  vague?: boolean;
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

/** People a figure can count: "8 engineers", "eight analysts", "zwei Teams". */
const PEOPLE_RE =
  /^(?:people|persons?|staff|employees?|engineers?|developers?|designers?|analysts?|managers?|reports?|members?|hires?|interns?|students?|colleagues?|consultants?|contractors?|specialists?|scientists?|researchers?|testers?|agents?|reps?|representatives?|nurses?|teachers?|tutors?|volunteers?|leads?|architects?|writers?|editors?|marketers?|recruiters?|apprentices?|trainees?|freelancers?|associates?|officers?|technicians?|operators?|accountants?|lawyers?|clinicians?|doctors?|physicians?|pharmacists?|chefs?|cooks?|drivers?|workers?|teammates?|mentees?|juniors?|team|teams|squads?|crews?|fte|ftes|headcount|entwickler(?:n|innen)?|mitarbeiter(?:n|innen)?|mitarbeitende(?:n)?|personen|kolleg(?:en|innen)|ingenieur(?:e|en|innen)|analyst(?:en|innen)|berater(?:n|innen)?|personnes|collaborateurs|d\u00e9veloppeurs|ing\u00e9nieurs|personas|empleados|desarrolladores|ingenieros|persone|sviluppatori|mensen|medewerkers|pessoas|desenvolvedores)$/iu;
/** "team of 8", "Team von 8", "\u00e9quipe de 8": the figure is a number of people. */
const TEAM_BEFORE_RE = /(?<!\p{L})(?:teams?|group|staff|crew|squad|headcount|department|\u00e9quipe|equipo|equipe|squadra)\s+(?:of|von|de|di|van)\s+$/iu;
/** Words in -s that are not plurals of things. */
const NOT_PLURAL = new Set([
  "this", "thus", "plus", "less", "unless", "across", "always", "perhaps", "does", "goes", "makes", "gives", "takes", "its", "his",
  "hers", "ours", "yours", "theirs", "whereas", "besides", "sometimes", "afterwards", "towards", "upwards", "downwards", "regardless",
  "nevertheless", "was", "has", "times",
]);
const NOT_A_NOUN = new Set([
  "of", "and", "or", "to", "in", "the", "a", "an", "for", "with", "at", "on", "by", "from", "as", "were", "was", "are", "is", "who",
  "that", "which", "we", "i", "they", "more", "than", "times", "years", "year",
]);
const isPlural = (w: string) => w.length >= 4 && /[^siu]s$/iu.test(w) && !NOT_PLURAL.has(w.toLowerCase());

/** What the figure ending at `end` counts, from the next word or two: "8 engineers", "three new markets". */
function countedNoun(text: string, end: number): "people" | "thing" | null {
  const m = /^[ \t\u00a0]+(\p{L}[\p{L}'\u2019]*)(?:[ \t\u00a0]+(\p{L}[\p{L}'\u2019]*))?/u.exec(text.slice(end, end + 48));
  if (!m) return null;
  for (const w of m[2] && !NOT_A_NOUN.has(m[1].toLowerCase()) ? [m[1], m[2]] : [m[1]]) {
    if (PEOPLE_RE.test(w)) return "people";
    if (isPlural(w)) return "thing";
  }
  return null;
}

/** A figure that is a number of people: "team of 8", "eight analysts", "3 direct reports". */
function aboutPeople(text: string, n: Num): boolean {
  return countedNoun(text, n.end) === "people" || TEAM_BEFORE_RE.test(text.slice(Math.max(0, n.index - 32), n.index));
}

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
    // "2 million", "1.5 billion": the scale of a figure written in digits, read there.
    if (/\d[ \t ]*$/u.test(text.slice(Math.max(0, start - 2), start))) continue;
    const n = readNumberTail(text, start, end, "", false, total + current);
    if (!n) continue;
    const after = text[n.end] ?? " ";
    if (/[\p{N}_/]/u.test(after)) continue;
    // "twenty-first century", "thirty-something": an ordinal or an approximation, not a figure
    if (n.bare && /^-(?:first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|something|odd|ish)(?!\p{L})/iu.test(text.slice(n.end, n.end + 12))) continue;
    // "eight years", "eight people", "three new markets" are claims; "one of", "two-way" are not.
    const counts = n.bare && n.value >= 2 && countedNoun(text, n.end) !== null;
    const notable = n.kind !== "plain" || (specific && n.value > 10) || n.years || counts;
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

/**
 * "doubled", "tripled", "halved", "cut in half", "twice as fast". The bare
 * "double", "triple" and "halve" are left out: "Double Diamond", "double-entry",
 * "triple bottom line" and "double down" are not figures, nor is "doubles as" ("doubled as a result" still is).
 */
const MULTIPLIER_WORD_RE = /(?<!\p{L})(?:(doubl|tripl|quadrupl|halv)(?:ed|(?:es|ing)(?!\s+as(?!\p{L})))|(twice)(?=\s+(?:as|the|over)(?!\p{L}))|(?:in|by)\s+(half))(?!\p{L})/giu;
const MULTIPLIER_VALUES: Record<string, number> = { doubl: 2, tripl: 3, quadrupl: 4, halv: 0.5, twice: 2, half: 0.5 };
/** "a decade", "two decades", "over a decade". */
const DECADE_RE = /(?<![\p{L}\p{N}-])(?:(a|one|two|three|four|[1-4])\s+)?(decades?)(?!\p{L})/giu;
const DECADE_COUNT: Record<string, number> = { a: 1, one: 1, two: 2, three: 3, four: 4 };
/** "thousands of users": a size with no figure, and the least it means. */
const VAGUE_RE = /(?<!\p{L})(dozens|hundreds|thousands|millions|billions)(?:\s+(?:and|or)\s+(?:dozens|hundreds|thousands|millions|billions))?\s+of(?!\p{L})/giu;
const VAGUE_LEAST: Record<string, number> = { dozens: 24, hundreds: 100, thousands: 1e3, millions: 1e6, billions: 1e9 };

/** Figures written as words other than numbers: multipliers, decades, "thousands of". */
function wordFigures(text: string): Num[] {
  const out: Num[] = [];
  const word = (index: number, raw: string, value: number, kind: Num["kind"], extra: Partial<Num> = {}): Num => ({
    value, kind, unit: "", raw, index, end: index + raw.length, bare: false, years: false, ...extra,
  });
  for (const m of text.matchAll(MULTIPLIER_WORD_RE)) {
    out.push(word(m.index ?? 0, m[0], MULTIPLIER_VALUES[(m[1] ?? m[2] ?? m[3]).toLowerCase()], "x"));
  }
  for (const m of text.matchAll(DECADE_RE)) {
    const count = m[1] ? DECADE_COUNT[m[1].toLowerCase()] ?? +m[1] : m[2].toLowerCase() === "decades" ? 2 : 1;
    out.push(word(m.index ?? 0, m[0], count * 10, "plain", { years: true }));
  }
  for (const m of text.matchAll(VAGUE_RE)) out.push(word(m.index ?? 0, m[0], VAGUE_LEAST[m[1].toLowerCase()], "plain", { vague: true }));
  return out;
}

/** Every figure in a CV or letter fragment that the check looks at, in reading order. */
function figuresIn(text: string): Num[] {
  const words = wordFigures(text);
  // "two decades": the number is part of the word figure, read there.
  const inWord = (n: Num) => words.some((w) => n.index >= w.index && n.end <= w.end);
  return [...extractNumbers(text), ...spelledNumbers(text).filter((n) => n.notable)]
    .filter((n) => !inWord(n))
    .concat(words)
    .sort((a, b) => a.index - b.index);
}

interface Known {
  plain: Set<number>;
  pct: Set<number>;
  x: Set<number>;
  /** "family:base value" of quantities with a unit ("time:0.8"). */
  units: Set<string>;
  /** Amount -> the currency symbols it is written with ("" = none). */
  money: Map<number, Set<string>>;
  /** "from 30 to 15": the second figure over the first (0.5), so "halved" can be checked. */
  ratios: number[];
  /** The least that the text's own "thousands of" / "millions of" means (0 when it has none). */
  vagueLeast: number;
  /** Numbers of years the text states ("10 years", "over a decade"): only these back a number of years. */
  years: Set<number>;
}

const emptyKnown = (): Known => ({
  plain: new Set(), pct: new Set(), x: new Set(), units: new Set(), money: new Map(), ratios: [], vagueLeast: 0, years: new Set(),
});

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

/** A calendar year, not a size: "thousands of" is not backed by "2019". */
const yearLike = (v: number) => Number.isInteger(v) && v >= 1900 && v <= 2100;

/** Whether "from A to B" in the text gives this multiplier ("from 20 to 40" backs "doubled"; "4x" also backs "a 4x cut"). */
function ratioKnown(known: Known, value: number, eitherWay: boolean): boolean {
  const near = (r: number) => Math.abs(r - value) <= value * 0.1;
  return known.ratios.some((r) => near(r) || (eitherWay && near(1 / r)));
}

function isKnown(known: Known, n: Num): boolean {
  // "12 offices" does not back "12 years".
  if (n.years) return known.years.has(n.value);
  if (n.vague) {
    return known.vagueLeast >= n.value || [...known.money.keys()].some((v) => v >= n.value && !yearLike(v));
  }
  if (n.kind === "x") {
    if (known.x.has(n.value)) return true;
    // "doubled" = +100 %, "tripled" = +200 %, "halved" = -50 %
    const pct = n.value >= 1 ? (n.value - 1) * 100 : (1 - n.value) * 100;
    if (!n.bare && /\p{L}/u.test(n.raw[0] ?? "") && known.pct.has(clean(pct))) return true;
    return ratioKnown(known, n.value, /\d/.test(n.raw));
  }
  if (n.kind === "pct") return known.pct.has(n.value);
  if (n.unit) return known.units.has(unitKey(n.unit, n.value));
  if (otherCurrencies(known, n)) return false;
  return known.plain.has(n.value);
}


const RANGE_GAP = /^\s*(?:to|-|–|—|and|or|through|thru|vs\.?|versus|→|->|bis|à|a|al|tot)\s*$/iu;
const ONE_UNIT_RE = /(?<!\p{L})(?:an?|one|per|each|every)\s+(second|minute|hour|day|week|month)(?!\p{L})/giu;
const MULTIPLIED_RE = /(?<!\p{L})(?:(doubl|tripl|quadrupl|halv)(?:ed|es|ing|e)|(twice)|(?:in|by)\s+(half))(?!\p{L})/giu;

/** Figures a text states, with the forms it writes them in. */
function knownFromText(text: string): Known {
  const known = emptyKnown();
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
    // "from 30 to 15 incidents": the change as a multiplier, when both ends measure the same thing.
    if (n.value > 0 && next.value > 0 && n.kind === next.kind && (n.unit === next.unit || !n.unit || !next.unit)) {
      known.ratios.push(clean(next.value / n.value));
    }

    // "$20–30M", "5-10k": a scale written once covers the lower end too (not "from 800 to 1.2k").
    if (!n.scale && next.scale && n.kind === "plain" && !n.unit && n.value * next.scale <= next.value) {
      addKnown(known, { ...n, value: clean(n.value * next.scale), currency: n.currency ?? next.currency });
    }
  });
  for (const m of text.matchAll(ONE_UNIT_RE)) known.units.add(unitKey(UNIT_WORDS.get(m[1].toLowerCase())!, 1));
  for (const m of text.matchAll(MULTIPLIED_RE)) known.x.add(MULTIPLIER_VALUES[(m[1] ?? m[2] ?? m[3]).toLowerCase()]);
  for (const m of text.matchAll(VAGUE_RE)) known.vagueLeast = Math.max(known.vagueLeast, VAGUE_LEAST[m[1].toLowerCase()]);
  for (const n of wordFigures(text)) if (n.years) known.years.add(n.value);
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

/* --------------------------- years of experience --------------------------- */

type Span = [number, number];

/**
 * A date field as a month count. Read with dateKey, so "heute", "aktuell",
 * "März 2019" and "févr. 2020" count the same here as in the fact rules.
 */
function monthIndex(date: string, now: Date, isEnd: boolean): number | null {
  const key = dateKey(date);
  if (key === "present") return now.getFullYear() * 12 + now.getMonth();
  const m = key.match(/^((?:19|20)\d{2})(?:-(\d{1,2}))?$/);
  if (!m) return null;
  return +m[1] * 12 + (m[2] ? +m[2] - 1 : isEnd ? 11 : 0);
}

/** A role's months, first to last; null when its start can't be read. An empty end date means it is ongoing. */
function roleSpan(x: { startDate: string; endDate: string }, now: Date): Span | null {
  const start = monthIndex(x.startDate, now, false);
  if (start === null) return null;
  const end = monthIndex(x.endDate, now, true) ?? (x.endDate.trim() ? start : now.getFullYear() * 12 + now.getMonth());
  return end >= start ? [start, end] : null;
}

/** Months the spans cover, overlaps counted once. */
function unionMonths(spans: Span[]): number {
  let months = 0;
  let cursor = -Infinity;
  for (const [s, e] of [...spans].sort((a, b) => a[0] - b[0])) {
    const from = Math.max(s, cursor + 1);
    if (e >= from) months += e - from + 1;
    cursor = Math.max(cursor, e);
  }
  return months;
}

const spansOf = (roles: Array<{ startDate: string; endDate: string }>, now: Date): Span[] =>
  roles.map((x) => roleSpan(x, now)).filter((s): s is Span => s !== null);

/** Years of work experience from the profile's dated roles, overlaps counted once. */
export function careerYears(profile: Pick<MasterProfile, "experience">, now = new Date()): number {
  return Math.floor(unionMonths(spansOf(profile.experience, now)) / 12);
}

const yearsText = (months: number) =>
  months < 12 ? `${months} month${months === 1 ? "" : "s"}` : `${Math.floor(months / 12)} year${months < 24 ? "" : "s"}`;

/** The word for years after a figure: "years", "yrs", "-year", "Jahren", "-jähriger", "ans", "años"… (group 1: a hyphen). */
const YEARS_WORD_RE =
  /^\s?\+?\s?(-?)\s?(years?|yrs?|jahre|jahren|jahr|j(?:ä|ae)hrig\p{L}*|ans?|années?|años?|anos?|anni|anno|jaar|jaren)(?:['’]s?)?(?!\p{L})/iu;
/** "two years ago", "5 years old", "3 years later": a point in time, not experience. */
const NOT_TENURE_AFTER = /^[\s-]*(?:ago|old|later|earlier|before|after|ahead|of\s+age|younger|older|hence|from\s+now|zuvor|später|plus\s+tard|después|dopo|geleden)(?!\p{L})/iu;
/** "3 years in a row": a length of time, not experience in something. */
const DURATION_AFTER = /^\s*(?:in\s+a\s+row|running|straight|consecutive(?:ly)?|in\s+succession|in\s+folge|hintereinander|d'affilée|seguidos|di\s+fila|op\s+rij)(?!\p{L})/iu;
/** "nearly 10 years", "almost a decade": a claim of a little less. */
const APPROX_BEFORE = /(?<!\p{L})(?:nearly|almost|close\s+to|just\s+under|approaching|fast|knapp|beinahe|presque|près\s+de|casi|quasi|bijna)\s+$/iu;

/** Words that name experience itself: "years of experience", "a 10-year career". */
const EXPERIENCE_WORDS = new Set([
  "experience", "experiences", "career", "careers", "track", "background", "tenure", "history", "erfahrung", "berufserfahrung",
  "praxiserfahrung", "karriere", "expérience", "carrière", "experiencia", "carrera", "esperienza", "carriera", "ervaring", "werkervaring",
  "loopbaan", "experiência", "carreira",
]);
/** Words that end what the years are of: "10 years in fintech and a love of design". */
const SCOPE_STOP = new Set([
  "and", "or", "but", "while", "whilst", "where", "which", "who", "whom", "whose", "that", "for", "to", "from", "since", "until",
  "till", "by", "through", "plus", "including", "such", "like", "then", "so", "i", "we",
  "und", "oder", "sowie", "seit", "bis", "für", "durch", "wobei", "davon", "et", "ou", "depuis", "pour", "jusqu", "qui", "que", "dont",
  "y", "o", "desde", "para", "hasta", "quien", "donde", "e", "per", "fino", "che", "sinds", "voor", "tot", "waarbij", "até",
]);
/** Words that lead into what the years are of: "of", "in", "at", "as", "with"… */
const SCOPE_PREP = new Set([
  "of", "in", "into", "on", "within", "with", "as", "at", "across", "im", "von", "vom", "mit", "bei", "als", "de", "du", "des", "d",
  "en", "dans", "chez", "comme", "del", "con", "como", "em", "no", "na", "nos", "nas", "com", "di", "nel", "nella", "nei", "nelle",
  "come", "van", "met", "bij",
]);
/** Words that say nothing about what the years are of. */
const SCOPE_SKIP = new Set([
  "the", "a", "an", "my", "our", "his", "her", "their", "over", "more", "than", "about", "around", "nearly", "almost", "professional",
  "professionally", "work", "working", "industry", "industries", "relevant", "proven", "total", "overall", "combined", "cumulative",
  "hands", "hands-on", "solid", "strong", "extensive", "deep", "broad", "practical", "progressive", "progressively", "successful",
  "record", "expertise", "exp", "full", "time", "full-time", "both", "in-depth", "direct", "real", "world", "real-world",
  "experienced", "large", "large-scale", "complex", "fast-paced", "dynamic", "diverse", "various", "multiple", "different",
  "high-growth", "innovative", "modern", "leading", "top", "major", "global", "international", "cross-functional",
  "customer-facing", "client-facing", "data-driven", "tools", "products", "teams", "solutions", "projects", "systems", "services",
  "applications", "environments", "environment", "companies", "company", "organisations", "organizations", "businesses", "settings",
  "roles", "role", "positions", "position", "functions", "field", "fields", "space", "sector", "sectors", "area", "areas", "domain",
  "domains", "level", "scale", "capacity", "capacities", "setting",
  "der", "die", "das", "den", "dem", "ein", "eine", "einer", "einem", "eines", "berufliche", "beruflicher", "beruflichen",
  "langjährige", "langjähriger", "langjährigen", "mehrjährige", "mehrjähriger", "mehrjährigen", "umfassende", "umfassender",
  "umfassenden", "fundierte", "fundierter", "fundierten", "praktische", "praktischer", "praktischen", "relevante", "relevanter",
  "relevanten", "insgesamt", "mehr", "über", "le", "la", "les", "l", "un", "une", "plus", "professionnelle", "professionnelles",
  "el", "los", "las", "una", "profesional", "más", "profissional", "mais", "il", "lo", "gli", "professionale", "più", "het", "een",
]);
/** Verbs that follow "years" without saying what the years are of: "8 years building…", "experience delivering…". */
const VERB_SKIP = new Set([
  "building", "leading", "delivering", "driving", "creating", "helping", "using", "applying", "supporting", "turning", "working",
  "running", "shipping", "making", "doing", "growing", "owning", "bringing", "spent", "spending", "gained", "gaining",
]);

interface YearsClaim {
  /** Not a claim about experience: "two years ago", "5 years old". */
  skip: boolean;
  /** "3 years in a row", "a 3-year roadmap": a length of time, so what follows is not what the years are of. */
  loose: boolean;
  /** "a 10-year career", "12-jähriger Erfahrung": an adjective form that is still about experience. */
  aboutExperience: boolean;
  /** "nearly 10 years". */
  approx: boolean;
  /** Words naming what the years are of: "B2B SaaS", "Acme". Empty for a total. */
  scope: string[];
  /** Where the claim's words end. */
  end: number;
}

/** What a "10 years of …" figure claims: how much, and of what. */
function readYearsClaim(text: string, n: Num): YearsClaim {
  let at = n.end;
  let adjectival = false;
  const word = YEARS_WORD_RE.exec(text.slice(at, at + 48));
  if (word) {
    at += word[0].length;
    adjectival = word[1] === "-" || /^j(?:ä|ae)hrig/iu.test(word[2]);
  }
  const after = text.slice(at, at + 48);
  const approx = APPROX_BEFORE.test(text.slice(Math.max(0, n.index - 32), n.index));
  const base = { approx, scope: [] as string[], end: at, aboutExperience: false };
  if (NOT_TENURE_AFTER.test(after)) return { ...base, skip: true, loose: true };
  if (adjectival || DURATION_AFTER.test(after)) {
    const next = /^[\s'’]*(\p{L}+)/u.exec(after)?.[1]?.toLowerCase() ?? "";
    return { ...base, skip: false, loose: true, aboutExperience: adjectival && EXPERIENCE_WORDS.has(next) };
  }
  let rest = text.slice(at, at + 160);
  const cut = /[,;:!?()[\]{}|\n•–—]|\.(?=\s|$)|\s[-/&+]\s/u.exec(rest);
  if (cut) rest = rest.slice(0, cut.index);
  const scope: string[] = [];
  let end = at;
  let lead = true;
  let read = 0;
  for (const m of rest.matchAll(/[\p{L}\p{N}][\p{L}\p{N}+#.-]*/gu)) {
    if (++read > 8) break;
    const w = m[0].replace(/[.-]+$/u, "");
    const low = w.toLowerCase();
    if (SCOPE_STOP.has(low)) break;
    // "11 years turning ideas into products": a verb straight after the years describes the work, it does not limit it.
    if (lead && (VERB_SKIP.has(low) || /ing$/u.test(low))) break;
    if (EXPERIENCE_WORDS.has(low)) lead = true;
    else if (SCOPE_PREP.has(low) || VERB_SKIP.has(low)) lead = false;
    else if (!SCOPE_SKIP.has(low) && !/^\d+$/u.test(low)) {
      scope.push(w);
      lead = false;
      end = at + (m.index ?? 0) + w.length;
      if (scope.length === 4) break;
    }
  }
  return { ...base, skip: false, loose: false, scope, end };
}

/** A word as compared in a years claim: case and accents folded, cut to five letters ("analytics" = "analyst"). */
function scopeKey(w: string): string {
  const s = w.normalize("NFKD").replace(/\p{M}+/gu, "").toLowerCase();
  if (s.length > 5) return s.slice(0, 5);
  return s.length >= 4 && s.endsWith("s") ? s.slice(0, -1) : s;
}

const wordKeys = (text: string): Set<string> => new Set((text.match(/[\p{L}\p{N}+#]+/gu) ?? []).filter((w) => w.length >= 2).map(scopeKey));
const covers = (words: Set<string>, keys: string[]) => keys.every((k) => words.has(k));

interface Tenure {
  /** Months of dated work, overlaps counted once (0 when no role is dated). */
  months: number;
  /** Each dated role: its months and the words of its title, employer, place and text. */
  roles: Array<{ span: Span; words: Set<string> }>;
  /** The years the profile itself states, with the words of the sentence they are in. */
  stated: Array<{ value: number; tenure: boolean; words: Set<string> }>;
}

function buildTenure(profile: MasterProfile, body: string, now: Date): Tenure {
  const roles = profile.experience.flatMap((x) => {
    const span = roleSpan(x, now);
    return span ? [{ span, words: wordKeys([x.title, x.company, x.location, x.description, ...x.bullets].join("\n")) }] : [];
  });
  const stated: Tenure["stated"] = [];
  for (const line of body.split(/\n+|(?<=[.!?;])\s+/u)) {
    const nums = [...extractNumbers(line), ...spelledNumbers(line), ...wordFigures(line)].filter((n) => n.years);
    for (const n of nums) {
      const claim = readYearsClaim(line, n);
      if (!claim.skip) stated.push({ value: n.value, tenure: !claim.loose || claim.aboutExperience, words: wordKeys(line) });
    }
  }
  return { months: unionMonths(roles.map((r) => r.span)), roles, stated };
}

/**
 * A claim of years of experience the profile does not back. A total ("8 years
 * of experience") needs the role dates or the profile's own statement; a
 * claim about something ("10 years of B2B SaaS", "5 years at Acme") needs
 * that too, from the roles that mention it or a sentence of the profile.
 */
function yearsFlag(f: Fragment, n: Num, tenure: Tenure): Flag | null {
  const claim = readYearsClaim(f.text, n);
  if (claim.skip) return null;
  const least = claim.approx ? n.value - 1 : n.value;
  const need = claim.approx ? (n.value - 1) * 12 : n.value * 12 - 6;
  const said = /^\p{L}/u.test(n.raw) ? n.raw : `${n.raw} years`;
  const stated = (keys: string[]) => tenure.stated.some((s) => s.tenure && s.value >= least && covers(s.words, keys));
  if (!(tenure.months > 0 && tenure.months >= need) && !stated([])) {
    return {
      severity: "high",
      type: "unverified_metric",
      location: f.location,
      text: n.raw,
      reason: tenure.months > 0
        ? `“${said}” is more than the ${yearsText(tenure.months)} your profile's role dates add up to.`
        : `“${said}” can't be checked: your profile has no dated experience.`,
      suggestion: "Correct the number of years or add the missing roles and dates to your profile.",
    };
  }
  if (claim.loose || claim.scope.length === 0) return null;
  const keys = [...new Set(claim.scope.flatMap((w) => [...wordKeys(w)]))];
  if (keys.length === 0 || stated(keys)) return null;
  const months = unionMonths(tenure.roles.filter((r) => covers(r.words, keys)).map((r) => r.span));
  if (months >= need) return null;
  const what = claim.scope.join(" ");
  return {
    severity: "medium",
    type: "unverified_metric",
    location: f.location,
    text: n.raw,
    reason: months > 0
      ? `Your roles that mention “${what}” add up to ${yearsText(months)}, not ${said}.`
      : `None of your dated roles mention “${what}”, so “${f.text.slice(n.index, claim.end).trim()}” can't be checked.`,
    suggestion: "State your total years of experience instead, or add the roles and dates behind this figure to your profile.",
  };
}

/* ------------------------- the profile's figures ------------------------- */

interface ProfileKnown extends Known {
  /** Each role's own figures, by role id, with a name for messages. */
  roles: Map<string, { name: string; known: Known }>;
  /** Figures of everything but the roles (summary, skills, projects, education…) and every date's year. */
  shared: Known;
  tenure: Tenure;
}

const PROFILE_CACHE = new Map<string, ProfileKnown>();

function knownNumbers(profile: MasterProfile, text: string, now: Date): ProfileKnown {
  const c = profile.contact;
  const key = JSON.stringify([now.getFullYear(), now.getMonth(), c.phone, c.location, c.links, profileDates(profile), profile.experience.map((x) => x.id)]);
  const hit = PROFILE_CACHE.get(`${key}|${text}`);
  if (hit) return hit;
  const known = buildKnownNumbers(profile, text, now);
  if (PROFILE_CACHE.size >= 8) PROFILE_CACHE.delete(PROFILE_CACHE.keys().next().value as string);
  PROFILE_CACHE.set(`${key}|${text}`, known);
  return known;
}

function buildKnownNumbers(profile: MasterProfile, text: string, now: Date): ProfileKnown {
  const strip = (t: string) => withoutContactDetails(t, profile.contact);
  const withDates = (known: Known, t: string): Known => {
    for (const d of profileDates(profile)) for (const y of d.match(YEAR_RE) ?? []) known.plain.add(+y);
    for (const m of t.matchAll(DATE_YEAR_RE)) known.plain.add(+(m[1] ?? m[2]));
    return known;
  };
  const body = strip(text);
  const sharedText = strip(profileToPlainText({ ...profile, experience: [], rawText: "" }));
  const roles = new Map(
    profile.experience.map((x) => [
      x.id,
      {
        name: [x.title, x.company].map((s) => s.trim()).filter(Boolean).join(" at ") || "another role",
        known: knownFromText(strip([x.title, x.company, x.location, x.description, ...x.bullets].join("\n"))),
      },
    ]),
  );
  return { ...withDates(knownFromText(body), body), roles, shared: withDates(knownFromText(sharedText), sharedText), tenure: buildTenure(profile, body, now) };
}

/** The other role a figure comes from, when the profile gives it there and neither in this role nor outside the roles. */
function otherRole(known: ProfileKnown, roleId: string, n: Num): string | null {
  const own = known.roles.get(roleId);
  if (!own || isKnown(own.known, n) || isKnown(known.shared, n)) return null;
  for (const [id, r] of known.roles) if (id !== roleId && isKnown(r.known, n)) return r.name;
  return null;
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

function numberFlags(fragments: Fragment[], known: ProfileKnown, posting?: Known): Flag[] {
  const flags: Flag[] = [];
  for (const f of fragments) {
    for (const n of figuresIn(f.text)) {
      // A duration in days, weeks or months ("a 6-month contract") is often worked out from the dates: rate it like a bare number.
      const duration = n.unit === "d" || n.unit === "wk" || n.unit === "mo";
      const small = (n.bare || duration) && n.value <= 10 && Number.isInteger(n.value);
      // A small number of people ("a team of 8") is a claim about the candidate's reach, not a detail.
      const minor = small && !aboutPeople(f.text, n);
      // Years of experience are checked against the role dates and what the profile states,
      // never against an unrelated figure ("12 dashboards" does not back "12 years").
      if (!n.years && isKnown(known, n)) {
        // In a role, a figure from another role of the profile is moved, not backed.
        const elsewhere = f.roleId && !n.vague ? otherRole(known, f.roleId, n) : null;
        if (elsewhere) {
          flags.push({
            severity: minor ? "low" : "medium",
            type: "unverified_metric",
            location: f.location,
            text: n.raw,
            reason: `“${n.raw}” is in your profile under ${elsewhere}, not under this role.`,
            suggestion: "Keep the figure with the role it belongs to, or remove it here.",
          });
        }
        continue;
      }
      // A fact the posting gives about the employer, not a claim about the candidate.
      if (posting && isKnown(posting, n) && !aboutCandidate(f.text, n)) continue;
      if (n.years) {
        const flag = yearsFlag(f, n, known.tenure);
        if (flag) flags.push(flag);
        continue;
      }
      if (isVersion(f.text, n)) continue;
      const strong = !duration && (n.kind !== "plain" || !n.bare || n.value >= 1000);
      const typed = n.kind !== "plain" || n.unit !== "";
      const currencies = otherCurrencies(known, n);
      flags.push({
        severity: n.vague ? "medium" : minor ? "low" : small ? "medium" : strong ? "high" : "medium",
        type: "unverified_metric",
        location: f.location,
        text: n.raw,
        reason: n.vague
          ? `No figure in your profile backs “${n.raw}”.`
          : currencies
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

/* ---------------------- the headline's title and the addressee ---------------------- */

/** Words that raise a title's level: "Senior", "Lead", "Head of", "Director", "Leiter"… */
const RANK_WORDS = new Set([
  "senior", "sr", "snr", "lead", "principal", "staff", "head", "director", "chief", "vp", "svp", "vice", "president", "founder",
  "cofounder", "co-founder", "leiter", "leiterin", "directeur", "directrice", "jefe", "jefa", "directora", "direttore", "direttrice",
  "hoofd", "diretor", "diretora",
]);
const TITLE_STOP = new Set(["and", "of", "the", "for", "in", "at", "a", "an", "und", "für", "de", "du", "des", "la", "le", "et", "y", "e", "di", "en", "van"]);
/** Ranks written short: "Sr." is "Senior", "VP" is "Vice President". */
const RANK_SHORT: Record<string, string[]> = {
  sr: ["senior"], snr: ["senior"], vp: ["vice president"], svp: ["senior", "vice president"], "co-founder": ["cofounder"],
};

/** The ranks a title gives, each with the words it is written in: "Sr. VP of Sales" gives senior (Sr) and vice president (VP). */
function rankTerms(text: string): { term: string; raw: string }[] {
  const words = text.normalize("NFKC").match(/\p{L}[\p{L}-]*/gu) ?? [];
  const out: { term: string; raw: string }[] = [];
  for (let i = 0; i < words.length; i++) {
    const low = words[i].toLowerCase();
    // "Vice President" is one rank; "President" alone is a higher one.
    if (low === "vice" && words[i + 1]?.toLowerCase() === "president") {
      out.push({ term: "vice president", raw: `${words[i]} ${words[i + 1]}` });
      i++;
    } else if (RANK_SHORT[low]) {
      for (const term of RANK_SHORT[low]) out.push({ term, raw: words[i] });
    } else if (RANK_WORDS.has(low)) {
      out.push({ term: low, raw: words[i] });
    }
  }
  return out;
}

/** The title part of a headline: "Senior Data Analyst | SQL, Tableau" gives "Senior Data Analyst". */
const headlineTitle = (headline: string) => headline.split(/\s*[|·•,;:]\s*|\s[-–—/]\s/u)[0]?.trim() ?? "";

/**
 * The headline's title must be one the profile backs: a rank none of the
 * candidate's titles has ("Senior", "Head of") is a promotion they never had,
 * and a title word found nowhere in the profile ("Data Scientist" for an
 * analyst) is a role they have not shown.
 */
function headlineFlags(resume: ResumeDoc, profile: MasterProfile, profileText: string, keywords: JobKeyword[]): Flag[] {
  const title = headlineTitle(resume.contact.headline);
  if (!title) return [];
  const words = (title.match(/[\p{L}\p{N}][\p{L}\p{N}+#.&'’-]*/gu) ?? []).map((w) => w.replace(/[.'’-]+$/u, ""));
  // A rank is held only through a title: "senior stakeholders" in the summary is not one.
  const held = new Set(rankTerms([profile.contact.headline, ...profile.experience.map((x) => x.title)].join("\n")).map((r) => r.term));
  const anywhere = wordKeys(profileText);
  // Job keywords in the headline are judged by the keyword rules (gapFlags), not twice.
  const keywordWords = wordKeys(keywords.map((k) => k.term).join("\n"));
  const within = (w: string, set: Set<string>) => [...wordKeys(w)].every((k) => set.has(k));
  const flags: Flag[] = [];
  const ranks = [...new Set(rankTerms(title).filter((r) => !held.has(r.term)).map((r) => r.raw))];
  if (ranks.length) {
    flags.push({
      severity: "high",
      type: "unsupported_claim",
      location: "Headline",
      text: ranks[0],
      reason: `None of the titles in your profile is ${quoteList(ranks)}: the headline claims a level you have not held.`,
      suggestion: "Use a title you have held, or the posting's title only if you have held it at that level.",
    });
  }
  const unknown = words.filter((w) => {
    const low = w.toLowerCase();
    return !RANK_WORDS.has(low) && !TITLE_STOP.has(low) && /\p{L}/u.test(w) && !within(w, anywhere) && !within(w, keywordWords);
  });
  if (unknown.length) {
    flags.push({
      severity: "medium",
      type: "unsupported_claim",
      location: "Headline",
      text: unknown.join(" "),
      reason: `Your profile does not mention ${quoteList(unknown)}, so the headline's title is not one it shows.`,
      suggestion: "Use your own title, or the posting's title only if you have held it.",
    });
  }
  return flags;
}

/**
 * Words that address a letter without naming anyone. Stems ("recruit…",
 * "Bewerb…") start a word; the others are whole words, so "Sheeran" and
 * "Sirois" are names, not "heer" and "sir".
 */
const GENERIC_ADDRESSEE = new RegExp(
  "(?<!\\p{L})(?:hiring|recruit|talent|human\\s+resources|team|committee|personal|bewerb|equip[oae]|selecci[oó]n|selectie|recrutamento|manager|department|office)" +
    "|(?<!\\p{L})(?:people|hr|panel|sir|madam|madame|whom\\s+it\\s+may\\s+concern|damen|herren|monsieur|messieurs|responsable|señor|señora|señores|gentili|signor|spettabile|heer|mevrouw|senhor|senhora)(?!\\p{L})",
  "iu",
);
/** A name compared whole, accents and case aside: "Johnston" is not "Johnson". */
const nameKey = (w: string) => w.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/['’]s$/u, "");
/** Salutations and honorifics before a name: "Dear Ms.", "Sehr geehrte Frau", "Bonjour Madame". */
const SALUTATION = new Set([
  "dear", "hello", "hi", "greetings", "to", "attention", "attn", "sehr", "geehrte", "geehrter", "geehrtes", "liebe", "lieber", "hallo",
  "guten", "tag", "bonjour", "cher", "chère", "estimado", "estimada", "estimados", "estimadas", "hola", "gentile", "gentili", "egregio",
  "caro", "cara", "beste", "geachte", "prezado", "prezada", "olá", "mr", "mrs", "ms", "mx", "miss", "dr", "prof", "herr", "frau",
  "m", "mme", "mlle", "sr", "sra", "srta", "sig", "sigra", "dhr", "mevr", "the", "and",
]);

/** The names a greeting or recipient line gives: "Dear Ms. Patel," gives ["Patel"]; "Dear Hiring Team," none. */
function addresseeNames(text: string): string[] {
  const line = text.replace(/[,:!]\s*$/u, "").trim();
  if (!line || GENERIC_ADDRESSEE.test(line)) return [];
  return (line.match(/\p{L}[\p{L}'’-]*/gu) ?? []).filter((w) => !SALUTATION.has(w.toLowerCase()) && /^\p{Lu}/u.test(w));
}

/**
 * The person a letter is addressed to must be named in the posting: a made-up
 * "Dear Ms. Patel" is the first thing a recruiter reads. A generic greeting
 * ("Dear Hiring Team") is always fine. Without the posting's text nothing is judged.
 */
function addresseeFlags(letter: CoverLetter, posting: string): Flag[] {
  if (!posting.trim()) return [];
  const said = wordKeys(posting);
  const missing = (words: string[]) => words.filter((n) => ![...wordKeys(n)].every((k) => said.has(k)));
  const postingNames = new Set((posting.match(/\p{L}[\p{L}'’-]*/gu) ?? []).map(nameKey));
  const unnamed = (names: string[]) => names.filter((n) => !postingNames.has(nameKey(n)));
  const flags: Flag[] = [];
  const named = new Set<string>();
  for (const [field, value] of [["recipient", letter.recipientName], ["greeting", letter.greeting]] as const) {
    const names = unnamed(addresseeNames(value)).filter((n) => !named.has(n.toLowerCase()));
    if (names.length === 0) continue;
    names.forEach((n) => named.add(n.toLowerCase()));
    flags.push({
      severity: "high",
      type: "unsupported_claim",
      location: `Cover letter › ${field}`,
      text: names.join(" "),
      reason: `The posting does not name ${quoteList(names)}: the letter is addressed to someone it may have made up.`,
      suggestion: "Address the letter to the hiring team, or to the person the posting names.",
    });
  }
  const role = letter.recipientTitle.trim();
  if (role && !GENERIC_ADDRESSEE.test(role) && missing(role.match(/\p{L}[\p{L}'’-]*/gu) ?? []).some((w) => !TITLE_STOP.has(w.toLowerCase()))) {
    flags.push({
      severity: "medium",
      type: "unsupported_claim",
      location: "Cover letter › recipient title",
      text: role,
      reason: `The posting does not mention “${role}”.`,
      suggestion: "Leave the recipient's title out unless the posting gives it.",
    });
  }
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

/**
 * A job keyword the profile does not back: not in the profile text as it is
 * now, not confirmed by the candidate, and not judged "supported" by the AI
 * from other wording. That judgement holds for a skill or a duty, never for a
 * name: "Power BI" is not backed by "Tableau". A match stored with an
 * application is looked up again, so one made with a variant that is no
 * longer accepted, or against an older profile, does not count.
 */
function isGap(k: JobKeyword, ctx: SkillContext): boolean {
  if (findKeyword(ctx.profileIdx, k).count > 0) return false;
  if (ctx.confirmed.some((c) => samePhrase(c, k.term))) return false;
  return (ctx.status.get(k.id) ?? "missing") !== "supported" || productLikeKeyword(k);
}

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
  if (ctx.status.size === 0) return flags;
  const gaps = ctx.keywords.filter((k) => isGap(k, ctx));
  if (gaps.length === 0) return flags;
  for (const f of fragments) {
    if (!f.text.trim()) continue;
    const idx = indexText(f.titleExempt ? maskTitle(f.text, ctx.title) : f.text);
    for (const k of gaps) {
      if (findKeyword(idx, k).count === 0) continue;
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
    if (x.description.trim()) out.push({ location: at(base, "description"), text: x.description, roleId: x.id });
    x.bullets.forEach((b, i) => out.push({ location: at(base, `bullet ${i + 1}`), text: b, roleId: x.id }));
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
  const known = knownNumbers(profile, profileText, today(opts));
  const ctx = skillContext(profile, profileText, opts);
  const locs = resumeLocations(resume);
  const fragments = resumeFragments(resume, locs);
  return finish([
    ...factFlags(resume, profile, locs),
    ...headlineFlags(resume, profile, profileText, opts.keywords ?? []),
    ...numberFlags(fragments, known),
    ...skillFlags(resume, ctx, locs),
    ...gapFlags(fragments, ctx),
  ], "resume");
}

export function checkCoverLetterIntegrity(letter: CoverLetter, profile: MasterProfile, opts: IntegrityOptions = {}): IntegrityFlag[] {
  const profileText = profileToPlainText(profile);
  const known = knownNumbers(profile, profileText, today(opts));
  const postingText = [opts.jobTitle ?? "", opts.jobText ?? ""].join("\n").trim();
  const posting = postingText ? memoKnown(`posting|${postingText}`, () => knownFromText(postingText)) : undefined;
  const ctx = skillContext(profile, profileText, opts);
  const fragments = letter.paragraphs
    .map((text, i): Fragment => ({ location: `Cover letter › paragraph ${i + 1}`, text, titleExempt: true }))
    .filter((f) => f.text.trim());
  return finish([...addresseeFlags(letter, postingText), ...numberFlags(fragments, known, posting), ...gapFlags(fragments, ctx)], "letter");
}
