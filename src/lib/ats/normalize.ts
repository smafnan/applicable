/**
 * Text normalisation and tokenisation for keyword matching.
 *
 * Tokens keep technical names intact ("c++", "c#", "node.js", "r&d",
 * "dotnet" for ".NET") while splitting on spaces, slashes and hyphens, so
 * "front-end", "front end" and "Python/SQL" all tokenise predictably.
 */

export interface Tok {
  /** As written in the source text. */
  raw: string;
  /** Lower-cased. */
  norm: string;
  /** norm with a plural "s" removed — the "same wording" level. */
  plural: string;
  /** Spelling-canonical, inflection-stripped — the "same word family" level. */
  stem: string;
  start: number;
  end: number;
  /** First token of its line. */
  lineStart: boolean;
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

const TOKEN_RE = /[\p{L}\p{N}]+(?:[.&][\p{L}\p{N}]+)*[+#]*/gu;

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
const NO_INFLECT = new Set(["marketing", "engineering", "accounting", "banking", "nursing", "advertising", "consulting", "branding", "building", "meeting", "housing", "clothing", "spring", "string", "during", "morning", "evening", "ceiling", "something", "anything", "nothing", "everything", "being", "king", "ring", "bring", "thing", "sing", "wing", "bookkeeping", "learning", "training", "pricing", "staffing", "writing", "rating", "setting", "listing", "hearing", "painting", "united", "limited", "need", "speed", "seed", "feed", "indeed", "exceed", "proceed", "succeed", "embed", "shed", "bed", "red", "led", "med", "hundred", "sacred", "kindred", "watershed", "naked", "wicked", "rugged"]);

function undouble(s: string): string {
  return /([b-df-hj-np-tv-z])\1$/.test(s) && !/(ll|ss|ff|zz)$/.test(s) ? s.slice(0, -1) : s.replace(/ll$/, "l");
}

/** Conservative stem: spelling-canonical, plural/-ing/-ed stripped. */
export function stem(token: string): string {
  let t = token;
  if (/[^a-z]/.test(t)) return t;
  if (SPELLING[t]) t = SPELLING[t];
  t = t.replace(ISE_RE, "$1iz$2");
  t = pluralStem(t);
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

export function tokenizeDetailed(text: string): Tok[] {
  const src = text.normalize("NFKC").replace(/[‘’]/g, "'").replace(/[‐-―−]/g, "-");
  const out: Tok[] = [];
  let prevEnd = 0;
  for (const m of src.matchAll(TOKEN_RE)) {
    const start = m.index ?? 0;
    let raw = m[0];
    const gap = src.slice(prevEnd, start);
    const lineStart = out.length === 0 || gap.includes("\n");
    // possessive: "bachelor's" -> "bachelor" + (dropped "s")
    if (raw.toLowerCase() === "s" && src[start - 1] === "'" && out.length > 0 && out[out.length - 1].end === start - 1) {
      prevEnd = start + raw.length;
      continue;
    }
    let norm = raw.toLowerCase();
    // ".NET" / "ASP.NET": name the token unambiguously.
    if (norm === "net" && src[start - 1] === ".") norm = "dotnet";
    else if (norm.endsWith(".net") && norm.length > 4) {
      const head = raw.slice(0, -4);
      const headNorm = head.toLowerCase();
      out.push({ raw: head, norm: headNorm, plural: pluralStem(headNorm), stem: stem(headNorm), start, end: start + head.length, lineStart });
      raw = raw.slice(-4);
      out.push({ raw, norm: "dotnet", plural: "dotnet", stem: "dotnet", start: start + head.length, end: start + m[0].length, lineStart: false });
      prevEnd = start + m[0].length;
      continue;
    }
    out.push({ raw, norm, plural: pluralStem(norm), stem: stem(norm), start, end: start + raw.length, lineStart });
    prevEnd = start + raw.length;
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
