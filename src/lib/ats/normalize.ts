/**
 * Text normalisation and tokenisation for keyword matching.
 *
 * Tokens keep technical names intact ("c++", "c#", "node.js", "r&d",
 * "dotnet" for ".NET") while splitting on spaces, slashes and hyphens, so
 * "front-end", "front end" and "Python/SQL" all tokenise predictably.
 *
 * Scripts written without spaces (Han, Hiragana, Katakana, Thai, Lao, Khmer,
 * Myanmar) are segmented into words with Intl.Segmenter, or into single
 * characters where it is unavailable, and Latin runs inside them become
 * their own tokens ("熟悉SQL和Python" -> 熟悉 / sql / 和 / python).
 */

export interface Tok {
  /** As written in the source text. */
  raw: string;
  /** Lower-cased, Latin accents folded ("Gestión" -> "gestion"). */
  norm: string;
  /** norm with a plural "s" removed — the "same wording" level. */
  plural: string;
  /** Spelling-canonical, inflection-stripped — the "same word family" level. */
  stem: string;
  start: number;
  end: number;
  /** First token of its line. */
  lineStart: boolean;
  /** A word from a script written without spaces (Han, Kana, Thai…). */
  nospace?: boolean;
}

export function normalizeText(s: string): string {
  return s
    .normalize("NFKC")
    .replace(/[‘’‛′]/g, "'")
    .replace(/[“”″]/g, '"')
    .replace(/[‐-―−]/g, "-")
    .replace(/ /g, " ")
    .toLowerCase()
    .replace(/[ \t]+/g, " ")
    .trim();
}

/** Scripts written without spaces between words. */
const NOSPACE_CLASS =
  "[\\p{scx=Han}\\p{scx=Hiragana}\\p{scx=Katakana}\\p{scx=Thai}\\p{scx=Lao}\\p{scx=Khmer}\\p{scx=Myanmar}]";
/** A letter or digit from any other script; marks may follow the first character. */
const WORD = `(?:(?!${NOSPACE_CLASS})[\\p{L}\\p{N}])(?:(?!${NOSPACE_CLASS})[\\p{L}\\p{N}\\p{M}])*`;
/** Group 1: a spaced-script token ("node.js", "c++"); group 2: a run of no-space script. */
const TOKEN_RE = new RegExp(
  `(${WORD}(?:[.&]${WORD})*[+#]*)|((?:(?=[\\p{L}\\p{N}\\p{M}])${NOSPACE_CLASS})+)`,
  "gu",
);
const NOSPACE_CHAR_RE = new RegExp(NOSPACE_CLASS, "u");

/** Is this character from a script written without spaces? */
export function isNoSpaceChar(ch: string): boolean {
  return NOSPACE_CHAR_RE.test(ch);
}

const LATIN_MARKS_RE = /(?<=\p{Script=Latin})[\u0300-\u036f]+/gu;

/** Lower-case for comparison and fold accents on Latin letters ("İ" -> "i", "ß" -> "ss"). */
export function foldCase(s: string): string {
  const lower = s.toLowerCase();
  if (/^[\u0000-\u007f]*$/.test(lower)) return lower;
  return lower.normalize("NFD").replace(LATIN_MARKS_RE, "").normalize("NFC").replace(/ß/g, "ss");
}

let segmenter: Intl.Segmenter | null | undefined;

function wordSegmenter(): Intl.Segmenter | null {
  if (segmenter === undefined) {
    segmenter = null;
    try {
      if (typeof Intl !== "undefined" && typeof Intl.Segmenter === "function") {
        segmenter = new Intl.Segmenter(undefined, { granularity: "word" });
      }
    } catch {
      segmenter = null;
    }
  }
  return segmenter;
}

/** Words of a no-space run as [offset, text]; one character (with its marks) each when no segmenter exists. */
function segmentRun(run: string): Array<[number, string]> {
  const out: Array<[number, string]> = [];
  const seg = wordSegmenter();
  if (seg) {
    for (const s of seg.segment(run)) if (s.isWordLike !== false) out.push([s.index, s.segment]);
    return out;
  }
  for (const m of run.matchAll(/\P{M}\p{M}*/gu)) out.push([m.index ?? 0, m[0]]);
  return out;
}

const NO_PLURAL = new Set(["analysis", "basis", "crisis", "thesis", "status", "focus", "bonus", "campus", "census", "corpus", "nexus", "radius", "sas", "aws", "ios", "macos", "css", "sass", "less", "business", "access", "process", "success", "express", "progress", "press", "class", "glass", "kubernetes", "jenkins", "postgres", "redis", "pandas", "keras", "atlas", "canvas", "chaos", "devops", "mlops", "gitops", "secops", "finops", "sales", "logistics", "analytics", "economics", "statistics", "physics", "mathematics", "ethics", "electronics", "robotics", "operations", "communications", "always", "across", "as", "is", "was", "has", "this", "its", "us", "plus", "versus", "bus", "gas", "lens", "series", "species", "news"]);

export function pluralStem(t: string): string {
  if (t.length <= 3 || NO_PLURAL.has(t) || /[^a-z]/.test(t)) return t;
  if (t.endsWith("ies") && t.length > 4) return t.slice(0, -3) + "y";
  if (/(ss|us|sis|xis|tis)$/.test(t)) return t;
  if (/(ches|shes|xes|sses|zes)$/.test(t)) return t.slice(0, -2);
  if (t.endsWith("s")) return t.slice(0, -1);
  return t;
}

const ISE_ROOTS =
  "optim|organ|priorit|standard|util|special|maxim|minim|custom|modern|digit|monet|visual|summar|categor|central|final|formal|harmon|initial|local|mobil|normal|rational|real|recogn|reorgan|revital|social|stabil|synchron|synthes|capital|character|commercial|conceptual|emphas|familiar|general|industrial|item|legal|material|operational|personal|popular|public|scrutin|strateg|subsid|systemat|theor|token|container|virtual|serial|parallel|author|digital|incentiv|computer|critic|econom|energ|external|internal|global|privat|priorit|random|regular|revolution|transistor|vector|memor";
const ISE_RE = new RegExp(`^(${ISE_ROOTS})is(e|ed|es|ing|er|ers|ation|ations|ational)$`);
const SPELLING: Record<string, string> = {
  analyse: "analyze", analysed: "analyzed", analysing: "analyzing", analyses: "analyzes",
  catalyse: "catalyze", labour: "labor", colour: "color", behaviour: "behavior", behavioural: "behavioral",
  favour: "favor", honour: "honor", programme: "program", programmes: "programs", centre: "center",
  centres: "centers", licence: "license", defence: "defense", offence: "offense", catalogue: "catalog",
  analogue: "analog", dialogue: "dialog", fulfil: "fulfill", fulfilment: "fulfillment", enrol: "enroll",
  enrolment: "enrollment", judgement: "judgment", ageing: "aging", grey: "gray", tyre: "tire",
  practise: "practice", paediatric: "pediatric", haematology: "hematology", anaesthesia: "anesthesia",
  orthopaedic: "orthopedic", oestrogen: "estrogen", leukaemia: "leukemia", theatre: "theater",
  metre: "meter", litre: "liter", fibre: "fiber", calibre: "caliber", cheque: "check", storey: "story",
  artefact: "artifact", acknowledgement: "acknowledgment", instalment: "installment", skilful: "skillful",
  speciality: "specialty", aluminium: "aluminum", adaptor: "adapter",
};

/** Words where removing "-ing"/"-ed" would change the meaning. */
// "programming" is not "program"/"programme" (a Program Manager does not program).
const NO_INFLECT = new Set(["marketing", "programming", "engineering", "accounting", "banking", "nursing", "advertising", "consulting", "branding", "building", "meeting", "housing", "clothing", "spring", "string", "during", "morning", "evening", "ceiling", "something", "anything", "nothing", "everything", "being", "king", "ring", "bring", "thing", "sing", "wing", "bookkeeping", "learning", "training", "pricing", "staffing", "writing", "rating", "setting", "listing", "hearing", "painting", "united", "limited", "need", "speed", "seed", "feed", "indeed", "exceed", "proceed", "succeed", "embed", "shed", "bed", "red", "led", "med", "hundred", "sacred", "kindred", "watershed", "naked", "wicked", "rugged"]);

function undouble(s: string): string {
  return /([b-df-hj-np-tv-z])\1$/.test(s) && !/(ll|ss|ff|zz)$/.test(s) ? s.slice(0, -1) : s.replace(/ll$/, "l");
}

/** Conservative stem: spelling-canonical, plural/-ing/-ed stripped. */
export function stem(token: string): string {
  let t = token;
  if (/[^a-z]/.test(t)) return t;
  if (Object.hasOwn(SPELLING, t)) t = SPELLING[t];
  t = t.replace(ISE_RE, "$1iz$2");
  t = pluralStem(t);
  // "behaviours" is only "behaviour" now: the map lists singulars.
  if (Object.hasOwn(SPELLING, t)) t = SPELLING[t];
  if (NO_INFLECT.has(t)) return t;
  if (t.length > 5 && t.endsWith("ing")) {
    t = undouble(t.slice(0, -3));
  } else if (t.length > 4 && t.endsWith("ied")) {
    t = t.slice(0, -3) + "y";
  } else if (t.length > 4 && t.endsWith("ed") && !t.endsWith("eed")) {
    t = undouble(t.slice(0, -2));
  }
  if (t.length > 4 && t.endsWith("e")) t = t.slice(0, -1);
  return t;
}

/** The form of a text that token offsets refer to (NFKC, straight apostrophes, ASCII hyphens). */
export function prepareText(text: string): string {
  return text.normalize("NFKC").replace(/[‘’]/g, "'").replace(/[‐-―−]/g, "-");
}

/** Known prefixes of ".NET" product names: ASP.NET, VB.NET, ADO.NET, ML.NET. */
const DOTNET_HEADS = new Set(["asp", "vb", "ado", "ml"]);

function wordTok(raw: string, norm: string, start: number, lineStart: boolean): Tok {
  return { raw, norm, plural: pluralStem(norm), stem: stem(norm), start, end: start + raw.length, lineStart };
}

export function tokenizeDetailed(text: string): Tok[] {
  return tokenizePrepared(prepareText(text));
}

/** Tokenise text that has already been through prepareText (offsets refer to it). */
export function tokenizePrepared(src: string): Tok[] {
  const out: Tok[] = [];
  let prevEnd = 0;
  for (const m of src.matchAll(TOKEN_RE)) {
    const start = m.index ?? 0;
    const gap = src.slice(prevEnd, start);
    const lineStart = out.length === 0 || gap.includes("\n");
    prevEnd = start + m[0].length;
    if (m[2] !== undefined) {
      let first = true;
      for (const [offset, piece] of segmentRun(m[2])) {
        const norm = foldCase(piece);
        out.push({ raw: piece, norm, plural: norm, stem: norm, start: start + offset, end: start + offset + piece.length, lineStart: lineStart && first, nospace: true });
        first = false;
      }
      continue;
    }
    const raw = m[0];
    // possessive: "bachelor's" -> "bachelor" + (dropped "s")
    if (raw.toLowerCase() === "s" && src[start - 1] === "'" && out.length > 0 && out[out.length - 1].end === start - 1) continue;
    let norm = foldCase(raw);
    // ".NET" / "ASP.NET": name the token unambiguously, but never inside an
    // e-mail address or web domain ("jane@comcast.net", "behance.net/jane").
    if (norm === "net" && src[start - 1] === "." && src[start - 2] !== "@" && !/[\p{L}\p{N}]/u.test(src[start - 2] ?? "")) {
      norm = "dotnet";
    } else if (norm.endsWith(".net") && DOTNET_HEADS.has(norm.slice(0, -4)) && src[start - 1] !== "@" && src[start - 1] !== ".") {
      const head = raw.slice(0, -4);
      out.push(wordTok(head, foldCase(head), start, lineStart));
      out.push({ raw: raw.slice(-4), norm: "dotnet", plural: "dotnet", stem: "dotnet", start: start + head.length, end: start + raw.length, lineStart: false });
      continue;
    }
    out.push(wordTok(raw, norm, start, lineStart));
  }
  return out;
}

export function tokenize(s: string): string[] {
  return tokenizeDetailed(s).map((t) => t.norm);
}

/** Stable key for comparing phrases at the "same wording" level. */
export function phraseKey(s: string): string {
  return tokenizeDetailed(s).map((t) => t.plural).join(" ");
}

export function countWords(s: string): number {
  return tokenizeDetailed(s).length;
}

/**
 * Length of a phrase in words, where a run of a script written without
 * spaces counts one word per two characters however it was segmented, so
 * Chinese is measured the same with or without Intl.Segmenter.
 */
export function wordLength(s: string): number {
  let words = 0;
  let run = 0;
  const toks = tokenizeDetailed(s);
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

/** Length in Latin-character equivalents: a character of a no-space script counts as two. */
export function textWidth(s: string): number {
  let width = 0;
  for (const ch of s) width += isNoSpaceChar(ch) ? 2 : 1;
  return width;
}
