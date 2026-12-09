/**
 * HTML -> clean text, and job posting extraction from a fetched page.
 *
 * Extraction order: schema.org JobPosting JSON-LD (what job boards publish
 * for search engines, so by far the most reliable), then Mozilla Readability,
 * then a largest-relevant-block heuristic. A strategy whose result is too
 * thin hands over to the next one.
 */
import { Readability } from "@mozilla/readability";
import { parseHTML } from "linkedom";

/* ------------------------------------------------------------------ */
/* htmlToText                                                          */
/* ------------------------------------------------------------------ */

const ELEMENT_NODE = 1;
const TEXT_NODE = 3;

const DROPPED_TAGS = new Set([
  "SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "HEAD", "NAV", "FOOTER", "SVG", "CANVAS", "IFRAME", "OBJECT",
  "EMBED", "BUTTON", "SELECT", "TEXTAREA", "INPUT", "DIALOG", "AUDIO", "VIDEO", "IMG", "PICTURE", "MAP", "DATALIST",
]);
/** Separated from their surroundings by a blank line. */
const PARAGRAPH_TAGS = new Set(["P", "H1", "H2", "H3", "H4", "H5", "H6", "BLOCKQUOTE", "PRE", "TABLE", "HR", "DL"]);
/** Start on their own line. */
const LINE_TAGS = new Set([
  "DIV", "SECTION", "ARTICLE", "MAIN", "ASIDE", "HEADER", "TR", "DT", "DD", "ADDRESS", "FIGURE", "FIGCAPTION",
  "DETAILS", "SUMMARY", "FIELDSET", "LEGEND", "CAPTION", "FORM",
]);

const INVISIBLE_CHARS = /[​-‍⁠﻿­]/g;
const HIDDEN_STYLE = /display\s*:\s*none|visibility\s*:\s*hidden/i;

/**
 * Collects the text in parts. It never inspects the text built so far (V8
 * would flatten the whole string on each look, which made long pages take
 * quadratic time); it tracks the trailing newlines itself instead.
 */
class TextBuilder {
  private parts: string[] = [];
  /** Newlines at the end of the text so far. */
  private trailing = 0;
  private breaks = 0;
  private space = false;
  private prefix = "";

  private append(text: string): void {
    if (!text) return;
    this.parts.push(text);
    let end = text.length;
    while (end > 0 && text.charCodeAt(end - 1) === 10) end--;
    this.trailing = end === 0 ? this.trailing + text.length : text.length - end;
  }

  /** Requests at least `count` newlines before the next text. */
  breakLine(count: 1 | 2): void {
    if (count > this.breaks) this.breaks = count;
    this.space = false;
  }

  wordGap(): void {
    this.space = true;
  }

  /** Text to put in front of the next write (a list bullet); dropped if nothing follows. */
  setPrefix(prefix: string): void {
    this.prefix = prefix;
  }

  hardBreak(): void {
    if (this.parts.length > 0) this.append("\n");
    this.space = false;
  }

  write(text: string): void {
    if (this.parts.length > 0) {
      const trailing = Math.min(this.trailing, 2);
      if (this.breaks > trailing) this.append("\n".repeat(this.breaks - trailing));
      else if (this.space && trailing === 0 && this.breaks === 0) this.append(" ");
    }
    this.append(this.prefix + text);
    this.breaks = 0;
    this.space = false;
    this.prefix = "";
  }

  toString(): string {
    return this.parts
      .join("")
      .split("\n")
      .map((line) => line.trimEnd())
      .join("\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  }
}

interface WalkState {
  listDepth: number;
  inPre: boolean;
  /** Text length of the whole tree, for judging whether a <form> wraps the page. */
  rootTextLength: number;
}

function isHidden(el: Element): boolean {
  return (
    el.hasAttribute("hidden") ||
    el.getAttribute("aria-hidden") === "true" ||
    HIDDEN_STYLE.test(el.getAttribute("style") ?? "")
  );
}

function walkChildren(node: Node, out: TextBuilder, state: WalkState): void {
  for (const child of Array.from(node.childNodes)) walk(child, out, state);
}

function walk(node: Node, out: TextBuilder, state: WalkState): void {
  if (node.nodeType === TEXT_NODE) {
    const raw = (node.textContent ?? "").replace(INVISIBLE_CHARS, "");
    if (state.inPre) {
      if (raw) out.write(raw.replace(/\r\n?/g, "\n"));
      return;
    }
    const collapsed = raw.replace(/\s+/g, " ");
    if (!collapsed) return;
    if (collapsed.startsWith(" ")) out.wordGap();
    const text = collapsed.trim();
    if (text) out.write(text);
    if (collapsed.endsWith(" ")) out.wordGap();
    return;
  }
  if (node.nodeType !== ELEMENT_NODE) return;

  const el = node as Element;
  const tag = el.tagName.toUpperCase();
  if (DROPPED_TAGS.has(tag) || isHidden(el)) return;

  const paragraph = state.listDepth > 0 ? 1 : 2;
  switch (tag) {
    case "BR":
      out.hardBreak();
      return;
    case "FORM":
      // Application and search forms are noise, but some sites (ASP.NET)
      // wrap the entire page in one form: keep a form that holds most of the text.
      if ((el.textContent ?? "").length < state.rootTextLength * 0.5) return;
      break;
    case "UL":
    case "OL": {
      out.breakLine(paragraph);
      walkChildren(el, out, { ...state, listDepth: state.listDepth + 1 });
      out.breakLine(paragraph);
      return;
    }
    case "LI": {
      out.breakLine(1);
      out.setPrefix(`${"  ".repeat(Math.max(0, state.listDepth - 1))}• `);
      walkChildren(el, out, { ...state, listDepth: Math.max(1, state.listDepth) });
      out.setPrefix("");
      out.breakLine(1);
      return;
    }
    case "TD":
    case "TH":
      out.wordGap();
      walkChildren(el, out, state);
      out.wordGap();
      return;
    case "PRE":
      out.breakLine(paragraph);
      walkChildren(el, out, { ...state, inPre: true });
      out.breakLine(paragraph);
      return;
  }

  const breaks = PARAGRAPH_TAGS.has(tag) ? paragraph : LINE_TAGS.has(tag) ? 1 : 0;
  if (breaks) out.breakLine(breaks);
  walkChildren(el, out, state);
  if (breaks) out.breakLine(breaks);
}

function renderNode(root: Node): string {
  const out = new TextBuilder();
  walkChildren(root, out, { listDepth: 0, inPre: false, rootTextLength: (root.textContent ?? "").length });
  return out.toString();
}

function parseDocument(html: string): Document {
  // linkedom does not synthesise <html>/<body> around a fragment.
  const complete = /<(html|body)[\s>]/i.test(html) ? html : `<!doctype html><html><body>${html}</body></html>`;
  return parseHTML(complete).document;
}

/**
 * Block-aware HTML to text: paragraphs and headings on their own lines, list
 * items as "• item", <br> as a newline, entities decoded, and scripts,
 * styles, navigation, footers and forms dropped.
 */
export function htmlToText(html: string): string {
  if (!html.trim()) return "";
  const doc = parseDocument(html);
  return renderNode(doc.documentElement ?? doc);
}

/* ------------------------------------------------------------------ */
/* small text helpers                                                  */
/* ------------------------------------------------------------------ */

type Json = Record<string, unknown>;

function isRecord(value: unknown): value is Json {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const REAL_TAG = /<\/?[a-z][a-z0-9]*(\s[^<>]*)?\/?>/i;
const ESCAPED_TAG = /&(amp;)?lt;\/?[a-z]/i;
const BASIC_ENTITIES: Record<string, string> = { lt: "<", gt: ">", amp: "&", quot: '"', apos: "'", "#39": "'", "#x27": "'" };

/** Turns entity-escaped markup (`&lt;p&gt;`) back into markup. */
function unescapeMarkup(value: string): string {
  return value.replace(/&(lt|gt|amp|quot|apos|#39|#x27);/gi, (_, name: string) => BASIC_ENTITIES[name.toLowerCase()]);
}

function normalizePlainText(value: string): string {
  return value
    .replace(INVISIBLE_CHARS, "")
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.replace(/\s+/g, " ").trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Text of a string that may be HTML, entity-escaped HTML, or plain text. */
function richText(value: string): string {
  let text = value;
  for (let i = 0; i < 2 && !REAL_TAG.test(text) && ESCAPED_TAG.test(text); i++) text = unescapeMarkup(text);
  if (REAL_TAG.test(text)) return htmlToText(text);
  // Plain text: keep its line breaks, but still decode entities such as &amp;.
  return normalizePlainText(
    /&[a-z#][a-z0-9]*;/i.test(text)
      ? text.split("\n").map((line) => htmlToText(line.replace(/</g, "&lt;"))).join("\n")
      : text,
  );
}

function inlineText(value: unknown): string {
  return typeof value === "string" ? richText(value).replace(/\s+/g, " ").trim() : "";
}

/** A display name from a string, a `{ name }` object, or a list of either. */
function nameOf(value: unknown, depth = 0): string {
  if (typeof value === "string") return inlineText(value);
  if (depth > 3) return "";
  if (Array.isArray(value)) {
    for (const item of value) {
      const name = nameOf(item, depth + 1);
      if (name) return name;
    }
    return "";
  }
  if (isRecord(value)) return nameOf(value.name ?? value["@value"], depth + 1);
  return "";
}

function unique(values: string[]): string[] {
  const seen = new Set<string>();
  return values.filter((v) => {
    const key = v.toLowerCase();
    if (!v || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function squash(value: string): string {
  return value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

/* ------------------------------------------------------------------ */
/* JSON-LD JobPosting                                                  */
/* ------------------------------------------------------------------ */

/** JSON.parse that also accepts raw newlines/tabs inside strings and trailing commas. */
export function parseJsonLenient(raw: string): unknown {
  const text = raw
    .trim()
    .replace(/^<!--/, "")
    .replace(/-->$/, "")
    .replace(/^\/\/\s*<!\[CDATA\[/, "")
    .replace(/\/\/\s*\]\]>$/, "")
    .trim();
  if (!text) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    // fall through to the repair pass
  }
  // One linear pass. A comma followed only by whitespace before a closing
  // bracket is dropped together with that whitespace.
  const out: string[] = [];
  let pendingComma = -1; // index in `out` of a comma that may turn out to be trailing
  let inString = false;
  let escaped = false;
  for (const ch of text) {
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
      out.push(ch === "\n" ? "\\n" : ch === "\r" ? "\\r" : ch === "\t" ? "\\t" : ch);
      continue;
    }
    if (ch === "}" || ch === "]") {
      if (pendingComma >= 0) out.length = pendingComma;
      pendingComma = -1;
    } else if (ch === ",") {
      pendingComma = out.length;
    } else if (!/\s/.test(ch)) {
      pendingComma = -1;
    }
    if (ch === '"') inString = true;
    out.push(ch);
  }
  try {
    return JSON.parse(out.join(""));
  } catch {
    return undefined;
  }
}

function isJobPostingType(type: unknown): boolean {
  const types = Array.isArray(type) ? type : [type];
  return types.some(
    (t) => typeof t === "string" && t.replace(/^(https?:\/\/schema\.org\/|schema:)/i, "").toLowerCase() === "jobposting",
  );
}

function collectJobPostings(value: unknown, found: Json[], depth = 0): void {
  if (depth > 8) return;
  if (Array.isArray(value)) {
    for (const item of value) collectJobPostings(item, found, depth + 1);
  } else if (isRecord(value)) {
    if (isJobPostingType(value["@type"])) {
      found.push(value);
      return;
    }
    for (const child of Object.values(value)) {
      if (typeof child === "object" && child !== null) collectJobPostings(child, found, depth + 1);
    }
  }
}

function placeToString(place: unknown): string {
  if (typeof place === "string") return inlineText(place);
  if (!isRecord(place)) return "";
  const address = place.address;
  if (typeof address === "string") return inlineText(address);
  if (isRecord(address)) {
    const parts = unique([address.addressLocality, address.addressRegion, address.addressCountry].map((p) => nameOf(p)));
    if (parts.length > 0) return parts.join(", ");
  }
  return nameOf(place.name);
}

function asList(value: unknown): unknown[] {
  return value === undefined || value === null ? [] : Array.isArray(value) ? value : [value];
}

function jobLocation(posting: Json): string {
  const places = unique(asList(posting.jobLocation).map(placeToString));
  const shown = places.length > 4 ? [...places.slice(0, 4), `+${places.length - 4} more`] : places;
  const remote = asList(posting.jobLocationType).some((t) => typeof t === "string" && /telecommute|remote/i.test(t));
  if (!remote) return shown.join(" / ");
  if (shown.length > 0) return `${shown.join(" / ")} (Remote)`;
  const regions = unique(asList(posting.applicantLocationRequirements).map((r) => nameOf(r)));
  return regions.length > 0 ? `Remote (${regions.join(", ")})` : "Remote";
}

/** Text of a requirement-style field: a string, a list, or a typed object. */
function requirementText(value: unknown, depth = 0): string {
  if (typeof value === "string") return richText(value);
  if (depth > 3) return "";
  if (Array.isArray(value)) {
    const items = value.map((v) => requirementText(v, depth + 1)).filter(Boolean);
    return items.length > 1 ? items.map((item) => (item.includes("\n") ? item : `• ${item}`)).join("\n") : (items[0] ?? "");
  }
  if (!isRecord(value)) return "";
  const months = Number(value.monthsOfExperience);
  if (Number.isFinite(months) && months > 0) {
    const amount = months % 12 === 0 ? `${months / 12} year${months === 12 ? "" : "s"}` : `${months} months`;
    const rest = requirementText(value.description, depth + 1);
    return rest ? `${amount} of experience. ${rest}` : `${amount} of experience`;
  }
  return requirementText(value.description ?? value.credentialCategory ?? value.name, depth + 1);
}

const EXTRA_SECTIONS: ReadonlyArray<[field: string, heading: string]> = [
  ["responsibilities", "Responsibilities"],
  ["qualifications", "Qualifications"],
  ["skills", "Skills"],
  ["experienceRequirements", "Experience requirements"],
  ["educationRequirements", "Education requirements"],
];

interface PostingData {
  title: string;
  company: string;
  location: string;
  body: string;
}

function readPosting(posting: Json): PostingData {
  let body = typeof posting.description === "string" ? richText(posting.description) : "";
  const known = squash(body);
  for (const [field, heading] of EXTRA_SECTIONS) {
    const section = requirementText(posting[field]);
    // Many sites repeat these fields inside the description; add only what is new.
    if (section && !known.includes(squash(section).slice(0, 80))) {
      body += `${body ? "\n\n" : ""}${heading}\n${section}`;
    }
  }
  return {
    title: nameOf(posting.title) || nameOf(posting.name),
    company: nameOf(posting.hiringOrganization),
    location: jobLocation(posting),
    body,
  };
}

/** A JobPosting block is a few KB to a few hundred KB; anything larger is not one worth reading. */
const MAX_JSON_LD_CHARS = 1_000_000;

function findJobPostings(doc: Document): PostingData[] {
  const postings: Json[] = [];
  for (const script of Array.from(doc.querySelectorAll("script"))) {
    if (!(script.getAttribute("type") ?? "").toLowerCase().includes("ld+json")) continue;
    const json = script.textContent ?? "";
    if (json.length > MAX_JSON_LD_CHARS) continue;
    collectJobPostings(parseJsonLenient(json), postings);
  }
  return postings.map(readPosting);
}

/* ------------------------------------------------------------------ */
/* page metadata                                                       */
/* ------------------------------------------------------------------ */

const JOB_SITE_NAME =
  /^(linkedin|indeed|glassdoor|monster|ziprecruiter|stepstone|xing|greenhouse|lever|workable|smartrecruiters|ashby|workday|jobvite|icims|bamboohr|recruitee|teamtailor|personio|wellfound|otta|jobs?|careers?|job board|career site)$/i;
const TITLE_SEPARATOR = /\s+[|–—·•]\s+|\s+-\s+|\s*::\s*/;

interface PageMeta {
  title: string;
  company: string;
  location: string;
}

/**
 * Real page titles and site names are well under this; the cap keeps every
 * pattern run on them cheap, whatever a page puts in its <title>.
 */
const MAX_META_CHARS = 300;

function oneLine(value: string): string {
  return value.replace(/\s+/g, " ").trim().slice(0, MAX_META_CHARS).trim();
}

function metaContent(doc: Document, selectors: string[]): string {
  for (const selector of selectors) {
    const content = doc.querySelector(selector)?.getAttribute("content");
    if (content?.trim()) return oneLine(content);
  }
  return "";
}

/** "Acme hiring Data Analyst in Berlin, Germany | LinkedIn" -> its parts; null for any other title. */
export function parseLinkedInTitle(pageTitle: string): PageMeta | null {
  // Separate searches for fixed words run in linear time, unlike one pattern with three lazy groups.
  // They are case-insensitive regex searches rather than indexOf on a lower-cased copy, whose
  // positions can differ from the original's ("İ" lower-cases to two characters).
  const suffix = / \| linkedin$/i.exec(pageTitle);
  if (!suffix) return null;
  const rest = pageTitle.slice(0, suffix.index);
  // Company before the first " hiring " (at least one character in), location after the first " in " that follows the title.
  const hiring = / hiring /gi;
  hiring.lastIndex = 1;
  const hiringAt = hiring.exec(rest)?.index;
  if (hiringAt === undefined) return null;
  const titleAt = hiringAt + " hiring ".length;
  const inWord = / in /gi;
  inWord.lastIndex = titleAt + 1;
  const inAt = inWord.exec(rest)?.index;
  if (inAt === undefined || inAt + " in ".length >= rest.length) return null;
  return { company: rest.slice(0, hiringAt), title: rest.slice(titleAt, inAt), location: rest.slice(inAt + " in ".length) };
}

function readPageMeta(doc: Document): PageMeta {
  const pageTitle =
    metaContent(doc, ['meta[property="og:title"]', 'meta[name="twitter:title"]']) || oneLine(doc.querySelector("title")?.textContent ?? "");
  const siteName = metaContent(doc, ['meta[property="og:site_name"]', 'meta[name="application-name"]']);
  const siteCompany = JOB_SITE_NAME.test(siteName) ? "" : siteName.replace(/\s*[-|–]?\s*(careers?|jobs?)$/i, "").trim();

  const linkedIn = parseLinkedInTitle(pageTitle);
  if (linkedIn) return linkedIn;
  const application = /^Job Application for (.+?) at (.+)$/i.exec(pageTitle);
  if (application) return { title: application[1], company: application[2], location: "" };

  const headings = Array.from(doc.querySelectorAll("h1"))
    .map((h) => (h.textContent ?? "").replace(/\s+/g, " ").trim())
    .filter(Boolean);
  const h1 = headings.length === 1 && headings[0].length <= 150 ? headings[0] : "";
  // An <h1> that the page title repeats is the job title itself, without site decoration.
  if (h1 && squash(pageTitle).includes(squash(h1))) return { title: h1, company: siteCompany, location: "" };

  const segments = pageTitle
    .split(TITLE_SEPARATOR)
    .map((s) => s.trim())
    .filter((s) => s && s.toLowerCase() !== siteName.toLowerCase() && !JOB_SITE_NAME.test(s));
  return { title: segments[0] ?? h1, company: siteCompany, location: "" };
}

/* ------------------------------------------------------------------ */
/* Readability + block heuristic                                       */
/* ------------------------------------------------------------------ */

function readabilityText(html: string): string {
  try {
    // Readability rewrites the document it is given, so it gets its own copy.
    const article = new Readability<Node>(parseDocument(html), { serializer: (node) => node }).parse();
    return article?.content ? renderNode(article.content) : "";
  } catch {
    return "";
  }
}

const DESCRIPTION_MARKER = /descri|job-?details|job-?content|job-?body|posting-?body|vacancy-?text/;
const JOB_MARKER = /job|posting|vacanc|position|career/;

function longestRendered(elements: Element[]): string {
  // Rendering is the expensive part; raw text length is a good enough pre-sort.
  const largest = elements
    .map((el) => ({ el, size: (el.textContent ?? "").length }))
    .sort((a, b) => b.size - a.size)
    .slice(0, 3);
  let best = "";
  for (const { el } of largest) {
    const text = renderNode(el);
    if (text.length > best.length) best = text;
  }
  return best;
}

function largestBlockText(doc: Document, bodyText: string): string {
  const described: Element[] = [];
  const landmarks: Element[] = [];
  const jobLike: Element[] = [];
  for (const el of Array.from(doc.body?.querySelectorAll("*") ?? [])) {
    const tag = el.tagName.toUpperCase();
    if (DROPPED_TAGS.has(tag)) continue;
    const marker = `${el.id} ${el.getAttribute("class") ?? ""} ${el.getAttribute("data-testid") ?? ""}`.toLowerCase();
    if (DESCRIPTION_MARKER.test(marker) || el.getAttribute("itemprop") === "description") described.push(el);
    else if (tag === "MAIN" || tag === "ARTICLE" || el.getAttribute("role") === "main") landmarks.push(el);
    else if (JOB_MARKER.test(marker)) jobLike.push(el);
  }
  for (const tier of [described, landmarks, jobLike]) {
    const text = longestRendered(tier);
    if (text.length >= MIN_JOB_TEXT_LENGTH) return text;
  }
  return bodyText;
}

/* ------------------------------------------------------------------ */
/* warnings                                                            */
/* ------------------------------------------------------------------ */

const PASTE_INSTEAD = "Open the posting in your browser and paste the job description text instead.";
const LOGIN_PATH = /\/(authwall|login|log-in|signin|sign-in|signup|checkpoint|sso)(\/|\?|$)|\/uas\/login/i;
const LOGIN_PHRASE =
  /(sign|log)[\s-]?in to (view|see|continue|apply|access)|join (linkedin|now) to|please (sign|log)[\s-]?in|you must be (signed|logged) in|create an account to (view|see|continue)/i;
const BOT_BLOCK =
  /captcha|are you a (human|robot)|verify (that )?you('re| are) (a )?human|unusual traffic|access denied|attention required|just a moment|checking your browser|pardon our interruption|cf-chl|px-captcha|datadome|incapsula|request blocked/i;

/** Explains an empty or thin result; null when no specific cause is recognisable. */
function diagnoseThinPage(doc: Document, html: string, url: string, bodyText: string): string | null {
  let path = "";
  try {
    path = new URL(url).pathname;
  } catch {
    // a relative or malformed URL gives no hint
  }
  const head = html.slice(0, 200_000);
  if (LOGIN_PATH.test(path) || LOGIN_PHRASE.test(bodyText) || doc.querySelector('input[type="password"]')) {
    return `This page requires signing in, so the job description could not be read. ${PASTE_INSTEAD}`;
  }
  if (BOT_BLOCK.test(bodyText) || BOT_BLOCK.test(doc.querySelector("title")?.textContent ?? "") || /cf-chl|px-captcha|datadome|g-recaptcha|h-captcha/i.test(head)) {
    return `The site showed a CAPTCHA or bot check instead of the job posting. ${PASTE_INSTEAD}`;
  }
  if (bodyText.length < 200 && doc.querySelector("script")) {
    return `This page builds its content with JavaScript, so the job description is not in the HTML we received. ${PASTE_INSTEAD}`;
  }
  return null;
}

/* ------------------------------------------------------------------ */
/* extractJobFromHtml                                                  */
/* ------------------------------------------------------------------ */

/** Below this, a result is treated as "probably not the whole description". */
export const MIN_JOB_TEXT_LENGTH = 400;

export interface ExtractedJob {
  /** Job description, led by a short title/company/location header when known. */
  text: string;
  title: string;
  company: string;
  location: string;
  source: "json-ld" | "readability" | "text";
  warnings: string[];
}

/**
 * Puts the title, company and location in front of the description unless it
 * already opens with the title, so the text stands on its own when it is the
 * only thing passed on to analysis.
 */
export function composeJobText(job: { title: string; company: string; location: string; body: string }): string {
  const body = job.body.trim();
  if (!body) return "";
  if (!job.title || squash(body.slice(0, 300)).includes(squash(job.title))) return body;
  const header = [job.title, job.company && `Company: ${job.company}`, job.location && `Location: ${job.location}`];
  return `${header.filter(Boolean).join("\n")}\n\n${body}`;
}

/**
 * Extracts the job posting from a fetched page. Never throws: when nothing
 * usable is found, `text` is short or empty and `warnings` says why.
 */
export function extractJobFromHtml(html: string, url: string): ExtractedJob {
  const doc = parseDocument(html);
  const warnings: string[] = [];

  const postings = findJobPostings(doc);
  // A listing page can carry many postings; the fullest one is the best guess.
  const posting = postings.reduce<PostingData | null>((a, b) => (a && a.body.length >= b.body.length ? a : b), null);
  const meta = readPageMeta(doc);
  const title = posting?.title || meta.title;
  const company = posting?.company || meta.company;
  const location = posting?.location || meta.location;

  let body = posting?.body ?? "";
  let source: ExtractedJob["source"] = "json-ld";
  let bodyText = "";
  if (body.length < MIN_JOB_TEXT_LENGTH) {
    bodyText = renderNode(doc.documentElement ?? doc);
    const fallbacks: Array<[ExtractedJob["source"], () => string]> = [
      ["readability", () => readabilityText(html)],
      ["text", () => largestBlockText(doc, bodyText)],
    ];
    for (const [name, extract] of fallbacks) {
      const text = extract();
      if (text.length > body.length) {
        body = text;
        source = name;
      }
      if (body.length >= MIN_JOB_TEXT_LENGTH) break;
    }
    if (!body) source = "text";
  }

  if (body.length < MIN_JOB_TEXT_LENGTH) {
    warnings.push(
      diagnoseThinPage(doc, html, url, bodyText) ??
        (body
          ? `Only ${body.length} characters of text were found on this page, which is too little for a full job description. ${PASTE_INSTEAD}`
          : `No readable job description was found on this page. ${PASTE_INSTEAD}`),
    );
  } else if (source === "json-ld" && postings.length > 1) {
    warnings.push(
      `This page lists ${postings.length} jobs; "${title}" was used. If that is not the one you meant, open the single posting or paste its description.`,
    );
  }

  return { text: composeJobText({ title, company, location, body }), title, company, location, source, warnings };
}
