/**
 * The drafting pipeline. Each step asks the model only for judgement and
 * rewritable text, then code verifies the answer against the source material:
 *   keywords must literally be in the posting, "supported" needs a real quote,
 *   facts are merged from the profile (never from the model), and every draft
 *   is checked for unverified numbers, unsupported skills and gap keywords.
 */
import type {
  CoverLetterRequest,
  CoverLetterResponse,
  DesignAnalyzeResponse,
  ProfileParseResponse,
  RewriteRequest,
  RewriteResponse,
  TailorRequest,
  TailorResponse,
} from "@/lib/api-types";
import {
  checkCoverLetterIntegrity,
  checkIntegrity,
  countWords,
  coverLetterBody,
  dateKey,
  extractNumbers,
  finalizeKeywords,
  findKeyword,
  gapKeywords,
  matchProfileKeywords,
  mergeMatches,
  profileToPlainText,
  scoreResume,
  tokenize,
  usableKeywords,
} from "@/lib/ats";
import { resumeLocations } from "@/lib/ats/locations";
import { wordLength } from "@/lib/ats/normalize";
import { contrastRatio, readableOn } from "@/lib/design/color";
import { normalizeDesignSpec } from "@/lib/design/spec";
import { analysisText } from "@/lib/job-text";
import type { PdfLayoutHints } from "@/lib/ingest/pdf";
import { defaultSectionOrder, emptyCoverLetter, emptyProfile, newId } from "@/lib/resume";
import {
  jobAnalysisSchema,
  SECTION_KINDS,
  type AtsReport,
  type CoverLetter,
  type IntegrityFlag,
  type JobAnalysis,
  type JobKeyword,
  type KeywordMatch,
  type MasterProfile,
  type ResumeDoc,
  type SectionKey,
} from "@/lib/types";
import { isPlaceholder, redactContacts, withoutContacts } from "@/lib/privacy";
import { AiError, type Llm, type LlmRequest, type UserBlock } from "./llm";
import {
  ANALYZE_JOB_SYSTEM,
  AUDIT_SYSTEM,
  LETTER_AUDIT_SYSTEM,
  MATCH_SYSTEM,
  PARSE_PROFILE_SYSTEM,
  REVISE_NOTE,
  REWRITE_SYSTEM,
  analyzeJobUser,
  coverSystem,
  coverWordRange,
  designSystem,
  fence,
  json,
  matchUser,
  parseProfileUser,
  tailorSystem,
} from "./prompts";
import { auditOut, coverOut, designOut, jobAnalysisOut, matchOut, profileOut, rewriteOut, tailorOut, type AuditOut, type CoverOut, type TailorOut } from "./schemas";

export interface StepContext {
  llm: Llm;
  signal?: AbortSignal;
  progress?: (stage: string, message: string) => void;
  now?: Date;
  /** Epoch ms by which the whole step must have answered (the route's time limit minus a margin). */
  deadline?: number;
  /** Clock used for the time budget; tests replace it. */
  clock?: () => number;
}

/** Time kept back after the last model call to finish and send the result. */
const RETURN_MARGIN_MS = 5_000;
const MIN_CALL_MS = 15_000;

const clockOf = (ctx: StepContext) => ctx.clock ?? Date.now;
function timeLeft(ctx: StepContext): number {
  return ctx.deadline === undefined ? Infinity : ctx.deadline - clockOf(ctx)() - RETURN_MARGIN_MS;
}
/** Whether an optional step that is expected to take `ms` still fits in the budget. */
const hasTime = (ctx: StepContext, ms: number) => timeLeft(ctx) >= Math.max(ms, MIN_CALL_MS);

/** One model call within the step's time budget. */
async function ask<T>(ctx: StepContext, req: Omit<LlmRequest<T>, "signal" | "timeoutMs">): Promise<T> {
  const left = timeLeft(ctx);
  if (left < MIN_CALL_MS) throw new AiError("timeout", "The AI took too long to answer. Please try again.");
  return ctx.llm.generate({ ...req, signal: ctx.signal, timeoutMs: Number.isFinite(left) ? Math.round(left) : undefined });
}

/** Runs a call and reports how long it took. */
async function timed<T>(ctx: StepContext, run: () => Promise<T>): Promise<{ value: T; ms: number }> {
  const start = clockOf(ctx)();
  const value = await run();
  return { value, ms: clockOf(ctx)() - start };
}

const MAX_JOB_CHARS = 40_000;
const MAX_CV_CHARS = 60_000;

const say = (ctx: StepContext, stage: string, message: string) => ctx.progress?.(stage, message);

/** One line of plain text: no markdown, bullet characters or stray whitespace. */
export function cleanLine(value: string): string {
  return value
    .replace(/[\r\n\t]+/g, " ")
    .replace(/^\s*(?:[-–—•·▪■●○*]|\d+[.)])\s+/, "")
    .replace(/\*\*(.+?)\*\*/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\s{2,}/g, " ")
    .trim();
}
const cleanList = (items: string[]) => items.map(cleanLine).filter(Boolean);

const squash = (s: string) => s.normalize("NFKC").replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/\s+/g, " ").trim().toLowerCase();

/* ------------------------------------------------------------------ */
/* 1. Job analysis                                                     */
/* ------------------------------------------------------------------ */

export async function analyzeJob(ctx: StepContext, input: { text: string; url?: string }): Promise<JobAnalysis> {
  let text = input.text.replace(/\r\n?/g, "\n").trim();
  if (text.length < 80) {
    throw new AiError("bad_request", "That is too short to be a job description. Paste the full text of the posting.");
  }
  const warnings: string[] = [];
  if (text.length > MAX_JOB_CHARS) {
    text = text.slice(0, MAX_JOB_CHARS);
    warnings.push("The posting is very long, so only the first part was analysed.");
  }
  say(ctx, "analyze", "Reading the job posting");
  const out = await ask(ctx, {
    step: "analyze-job",
    system: ANALYZE_JOB_SYSTEM,
    user: [{ type: "text", text: analyzeJobUser(text, input.url) }],
    schema: jobAnalysisOut,
    effort: "medium",
    maxTokens: 32000,
  });
  say(ctx, "keywords", "Verifying keywords against the posting");
  const keywords = finalizeKeywords(out.keywords, text, { title: out.title });
  if (!out.isJobPosting) warnings.push("This does not look like a job posting. Check that the full description was pasted.");
  else if (text.length < 500) warnings.push("The posting is short, so the keyword list may be incomplete. Paste the full description if there is more.");
  if (out.isJobPosting && keywords.length < 6) warnings.push("Only a few keywords could be confirmed in the text. The posting may be vague or incomplete.");
  const { isJobPosting: _isJobPosting, keywords: _raw, ...rest } = out;
  return jobAnalysisSchema.parse({
    ...rest,
    title: cleanLine(out.title),
    company: cleanLine(out.company),
    responsibilities: cleanList(out.responsibilities).slice(0, 8),
    mustHaves: cleanList(out.mustHaves).slice(0, 8),
    niceToHaves: cleanList(out.niceToHaves).slice(0, 8),
    companyValues: cleanList(out.companyValues).slice(0, 8),
    language: (out.language || "en").trim().toLowerCase().slice(0, 5),
    keywords,
    warnings,
  });
}

/* ------------------------------------------------------------------ */
/* 2. Profile import                                                   */
/* ------------------------------------------------------------------ */

export async function parseProfile(
  ctx: StepContext,
  input: { text: string; filename?: string; pdfBase64?: string; warnings?: string[] },
): Promise<ProfileParseResponse> {
  const warnings = [...(input.warnings ?? [])];
  let text = input.text.replace(/\r\n?/g, "\n").trim();
  if (text.length < 60 && !input.pdfBase64) {
    throw new AiError("bad_request", "There is not enough text here to build a profile. Upload your CV or paste its full text.");
  }
  if (text.length > MAX_CV_CHARS) {
    text = text.slice(0, MAX_CV_CHARS);
    warnings.push("The CV is very long, so only the first part was imported.");
  }
  say(ctx, "parse", "Reading your CV");
  // Email and phone are read here, in code, and never reach the model. (A
  // scanned PDF has to be sent as pages; the screen says so before upload.)
  const redacted = redactContacts(text);
  const user: UserBlock[] = [{ type: "text", text: parseProfileUser(redacted.text, input.filename ?? "cv", !!input.pdfBase64) }];
  if (input.pdfBase64) user.push({ type: "pdf", base64: input.pdfBase64 });
  const out = await ask(ctx, {
    step: "parse-profile",
    system: PARSE_PROFILE_SYSTEM,
    user,
    schema: profileOut,
    effort: "medium",
    maxTokens: 64000,
  });
  const modelValue = (value: string) => (isPlaceholder(value) ? "" : value.trim());
  say(ctx, "structure", "Organising your experience");
  const profile: MasterProfile = {
    ...emptyProfile(),
    contact: {
      fullName: cleanLine(out.contact.fullName),
      headline: cleanLine(out.contact.headline),
      email: redacted.emails[0] ?? modelValue(out.contact.email),
      phone: redacted.phones[0] ?? modelValue(out.contact.phone),
      location: cleanLine(out.contact.location),
      links: out.contact.links.map((l) => ({ label: cleanLine(l.label), url: l.url.trim() })).filter((l) => l.url || l.label),
    },
    summary: out.summary.replace(/\s+/g, " ").trim(),
    experience: out.experience.map((x) => ({ id: newId("exp"), title: cleanLine(x.title), company: cleanLine(x.company), location: cleanLine(x.location), startDate: cleanLine(x.startDate), endDate: cleanLine(x.endDate), description: x.description.replace(/\s+/g, " ").trim(), bullets: cleanList(x.bullets) })),
    education: out.education.map((x) => ({ id: newId("edu"), degree: cleanLine(x.degree), field: cleanLine(x.field), institution: cleanLine(x.institution), location: cleanLine(x.location), startDate: cleanLine(x.startDate), endDate: cleanLine(x.endDate), details: cleanList(x.details) })),
    skills: out.skills.map((g) => ({ id: newId("skill"), name: cleanLine(g.name), skills: cleanList(g.skills) })).filter((g) => g.skills.length),
    projects: out.projects.map((p) => ({ id: newId("proj"), name: cleanLine(p.name), role: cleanLine(p.role), url: p.url.trim(), startDate: cleanLine(p.startDate), endDate: cleanLine(p.endDate), description: p.description.replace(/\s+/g, " ").trim(), bullets: cleanList(p.bullets), technologies: cleanList(p.technologies) })),
    certifications: out.certifications.map((c) => ({ id: newId("cert"), name: cleanLine(c.name), issuer: cleanLine(c.issuer), date: cleanLine(c.date), credentialId: c.credentialId.trim(), url: c.url.trim() })).filter((c) => c.name),
    languages: out.languages.map((l) => ({ id: newId("lang"), language: cleanLine(l.language), proficiency: cleanLine(l.proficiency) })).filter((l) => l.language),
    custom: out.custom
      .map((s) => ({ id: newId("sec"), title: cleanLine(s.title), items: s.items.map((i) => ({ id: newId("item"), heading: cleanLine(i.heading), subheading: cleanLine(i.subheading), date: cleanLine(i.date), bullets: cleanList(i.bullets) })) }))
      .filter((s) => s.items.length),
    rawText: text,
    updatedAt: (ctx.now ?? new Date()).toISOString(),
  };

  // Fidelity check: the import must transcribe, not rewrite.
  if (text.length > 200) {
    const source = new Set(tokenize(text));
    const bullets = [...profile.experience.flatMap((x) => x.bullets), ...profile.projects.flatMap((p) => p.bullets)];
    const drifted = bullets.filter((b) => {
      const toks = tokenize(b);
      return toks.length >= 4 && toks.filter((t) => source.has(t)).length / toks.length < 0.8;
    });
    if (bullets.length > 0 && drifted.length / bullets.length > 0.15) {
      warnings.push("Some lines may not match your original CV word for word. Please review the imported experience.");
    }
  }
  if (!profile.contact.fullName) warnings.push("Your name could not be found. Add it under Contact.");
  if (profile.experience.length === 0) warnings.push("No work experience was found. Add your roles if the CV has them.");
  if (profile.experience.some((x) => !x.startDate)) warnings.push("Some roles have no dates. Add them so your years of experience can be worked out.");
  return { profile, warnings: [...new Set([...warnings, ...cleanList(out.warnings)])].slice(0, 8) };
}

/* ------------------------------------------------------------------ */
/* 3. Keyword matching                                                 */
/* ------------------------------------------------------------------ */

/** Named things must be named in the profile: never upgraded by judgement. */
const LITERAL_ONLY = new Set(["tool", "certification", "language"]);

export async function matchKeywords(ctx: StepContext, input: { profile: MasterProfile; analysis: JobAnalysis }): Promise<KeywordMatch[]> {
  const { profile, analysis } = input;
  say(ctx, "match", "Comparing your profile with the job's keywords");
  const deterministic = matchProfileKeywords(profile, analysis.keywords);
  const missing = new Set(deterministic.filter((m) => m.status === "missing").map((m) => m.keywordId));
  const candidates = analysis.keywords.filter((k) => missing.has(k.id) && !LITERAL_ONLY.has(k.category));
  if (candidates.length === 0) return deterministic;
  say(ctx, "evidence", "Looking for evidence of the remaining requirements");
  const out = await ask(ctx, {
    step: "match-keywords",
    system: MATCH_SYSTEM,
    user: [
      {
        type: "text",
        text: matchUser(
          withoutContacts(profileToPlainText({ ...profile, rawText: "" })),
          candidates.map((k) => ({ keywordId: k.id, term: k.term, category: k.category, fromPosting: k.evidence })),
        ),
      },
    ],
    schema: matchOut,
    effort: "medium",
    maxTokens: 24000,
  });
  const allowed = new Set(candidates.map((k) => k.id));
  const ai: KeywordMatch[] = out.matches
    .filter((m) => m.supported && allowed.has(m.keywordId))
    .map((m) => ({ keywordId: m.keywordId, status: "supported", evidence: m.quote }));
  return mergeMatches(deterministic, ai, profile);
}

/* ------------------------------------------------------------------ */
/* 4. Tailored CV                                                      */
/* ------------------------------------------------------------------ */

/**
 * A date field as a month count. Read with dateKey, so "heute", "aktuell",
 * "März 2019" and "févr. 2020" count the same here as in the integrity rules.
 */
function monthIndex(date: string, now: Date, isEnd: boolean): number | null {
  const key = dateKey(date);
  if (key === "present") return now.getFullYear() * 12 + now.getMonth();
  const m = key.match(/^((?:19|20)\d{2})(?:-(\d{1,2}))?$/);
  if (!m) return null;
  return +m[1] * 12 + (m[2] ? +m[2] - 1 : isEnd ? 11 : 0);
}

/** Years of work experience from the profile's dated roles, overlaps counted once. */
export function careerYears(profile: Pick<MasterProfile, "experience">, now = new Date()): number {
  const spans: Array<[number, number]> = [];
  for (const x of profile.experience) {
    const start = monthIndex(x.startDate, now, false);
    if (start === null) continue;
    const end = monthIndex(x.endDate, now, true) ?? (x.endDate.trim() ? start : now.getFullYear() * 12 + now.getMonth());
    if (end >= start) spans.push([start, end]);
  }
  spans.sort((a, b) => a[0] - b[0]);
  let months = 0;
  let cursor = -Infinity;
  for (const [s, e] of spans) {
    const from = Math.max(s, cursor + 1);
    if (e >= from) months += e - from + 1;
    cursor = Math.max(cursor, e);
  }
  return Math.floor(months / 12);
}

const YEARS_STATED = /(\d{1,2})\s?\+?\s?(?:years?|yrs?|jahren?|ans|années?|años?|anni|jaar|jaren|anos?)(?!\p{L})/giu;

/** The numbers of years a text states: "8 years of experience" gives [8]. */
const statedYears = (text: string) => [...text.matchAll(YEARS_STATED)].map((m) => +m[1]);

/**
 * A note for the candidate when the CV states more years of experience than
 * their own profile does. The CV's figure comes from the role dates
 * (careerYears). That is right when the profile's sentence is a few years old,
 * and wrong when the candidate counts only part of their career on purpose, so
 * the choice is put to them.
 */
export function tenureNote(profile: MasterProfile, resume: ResumeDoc, now: Date): string | null {
  const dated = careerYears(profile, now);
  const own = statedYears(`${profile.contact.headline}\n${profile.summary}`);
  if (dated <= 0 || own.length === 0) return null;
  const most = Math.max(...own);
  const drafted = Math.max(0, ...statedYears(`${resume.contact.headline}\n${resume.summary}`));
  if (drafted <= most) return null;
  return `Your profile says ${most} years of experience; your role dates add up to ${dated}, and the CV says ${drafted}. Change the summary if you want your own figure.`;
}

function profileForModel(profile: MasterProfile) {
  return {
    currentHeadline: profile.contact.headline,
    location: profile.contact.location,
    summary: profile.summary,
    experience: profile.experience,
    education: profile.education,
    skills: profile.skills.map((g) => ({ name: g.name, skills: g.skills })),
    projects: profile.projects,
    certifications: profile.certifications.map((c) => ({ id: c.id, name: c.name, issuer: c.issuer, date: c.date })),
    languages: profile.languages.map((l) => ({ language: l.language, proficiency: l.proficiency })),
    customSections: profile.custom,
    skillsConfirmedByCandidate: profile.confirmedSkills,
    additionalFacts: profile.additionalFacts,
  };
}

/** The profile as the model sees it: no contact details, no photo, no raw CV text. */
const profileJson = (profile: MasterProfile) => withoutContacts(json(profileForModel(profile)));

function jobBrief(analysis: JobAnalysis) {
  return {
    title: analysis.title,
    company: analysis.company,
    seniority: analysis.seniority,
    summary: analysis.summary,
    responsibilities: analysis.responsibilities,
    mustHaves: analysis.mustHaves,
    niceToHaves: analysis.niceToHaves,
    yearsExperience: analysis.yearsExperience,
    education: analysis.education,
    aboutEmployer: analysis.companyAbout,
    employerValues: analysis.companyValues,
    hiringContact: analysis.hiringContact,
  };
}

function keywordBrief(keywords: JobKeyword[], matches: KeywordMatch[]) {
  const byId = new Map(matches.map((m) => [m.keywordId, m]));
  const use = usableKeywords(keywords, matches).map((k) => {
    const m = byId.get(k.id);
    return {
      term: k.term,
      importance: k.importance,
      category: k.category,
      evidence:
        m?.status === "variant"
          ? `worded differently in the profile: "${m.evidence}"`
          : m?.status === "supported"
            ? `demonstrated by: "${m.evidence}"`
            : "named in the profile",
    };
  });
  const never = gapKeywords(keywords, matches).map((k) => (k.variants.length ? `${k.term} (also: ${k.variants.slice(0, 4).join(", ")})` : k.term));
  return { use, never };
}

function factsBlock(profile: MasterProfile, now: Date): string {
  const years = careerYears(profile, now);
  const current = profile.experience[0];
  return `<facts>\n${json({
    totalYearsOfExperience: years > 0 ? years : "unknown (do not state a number of years)",
    mostRecentTitle: current?.title ?? "",
    today: now.toISOString().slice(0, 10),
  })}\n</facts>`;
}

function tailorUser(req: TailorRequest, now: Date): string {
  const focus = req.options.focus.trim();
  return [
    `<job>\n${json(jobBrief(req.analysis))}\n</job>`,
    `<keywords>\n${json(keywordBrief(req.analysis.keywords, req.matches))}\n</keywords>`,
    fence("candidate_profile", profileJson(req.profile)),
    factsBlock(req.profile, now),
    focus ? `${fence("candidate_request", focus)}\nThe candidate asks for this emphasis. Follow it where it does not conflict with rule 1.` : "",
    "Tailor the CV for this job.",
  ]
    .filter(Boolean)
    .join("\n\n");
}

/** Merge the model's text onto the profile's facts. Facts never come from the model. */
/** Letters and digits only, for comparing two lines of a CV. */
const lettersOnly = (s: string) => squash(s).replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/** Words that only join two statements. */
const JOINERS = new Set(["and", "also", "then", "while", "plus"]);

/**
 * True when a role's intro line says nothing its bullets do not: it repeats
 * one of them, or strings several together. Printed above the same bullets it
 * would only make the role longer.
 */
export function repeatsBullets(description: string, bullets: string[]): boolean {
  const intro = lettersOnly(description);
  const lines = bullets.map(lettersOnly).filter(Boolean);
  if (!intro || lines.length === 0) return false;
  let rest = ` ${intro} `;
  // Longest first, so a bullet is not broken up by a shorter one inside it.
  for (const line of [...lines].sort((x, y) => y.length - x.length)) rest = rest.split(` ${line} `).join(" | ");
  // What is left around the repeated bullets must be joining words or a piece of another bullet.
  return rest.split("|").every((piece) => {
    const words = piece.split(" ").filter(Boolean);
    while (words.length && JOINERS.has(words[0])) words.shift();
    while (words.length && JOINERS.has(words[words.length - 1])) words.pop();
    return words.length === 0 || lines.some((line) => ` ${line} `.includes(` ${words.join(" ")} `));
  });
}

/** The intro line of a role or project, left out when it only repeats the bullets under it. */
const introLine = (description: string, bullets: string[]) => {
  const line = description.replace(/\s+/g, " ").trim();
  return repeatsBullets(line, bullets) ? "" : line;
};

export function applyTailoring(req: TailorRequest, out: TailorOut): { resume: ResumeDoc; notes: string[] } {
  const { profile, analysis, matches } = req;
  const notes: string[] = [];
  const gaps = gapKeywords(analysis.keywords, matches);
  const isGap = (text: string) => gaps.some((k) => findKeyword(text, k).count > 0 && findKeyword(profileToPlainText(profile), k).count === 0);

  const exp = new Map(out.experience.map((x) => [x.id, x]));
  const edu = new Map(out.education.map((x) => [x.id, x]));
  const proj = new Map(out.projects.map((x) => [x.id, x]));
  const custom = new Map(out.customSections.map((x) => [x.id, x]));

  const removed: string[] = [];
  const seen = new Set<string>();
  const skills = out.skills
    .map((g) => ({
      id: newId("skill"),
      name: cleanLine(g.name),
      skills: cleanList(g.skills).filter((s) => {
        const key = s.toLowerCase();
        if (seen.has(key)) return false;
        seen.add(key);
        if (isGap(s)) {
          removed.push(s);
          return false;
        }
        return true;
      }),
    }))
    .filter((g) => g.skills.length > 0);
  if (removed.length) notes.push(`Left out ${removed.map((s) => `“${s}”`).join(", ")}: the posting asks for ${removed.length === 1 ? "it" : "them"}, but your profile does not show ${removed.length === 1 ? "it" : "them"}.`);

  const certOrder = out.certificationIds.filter((id) => profile.certifications.some((c) => c.id === id));
  const certifications = certOrder.length
    ? certOrder.map((id) => profile.certifications.find((c) => c.id === id)!)
    : profile.certifications;

  const hidden: SectionKey[] = [];
  const customSections = profile.custom.map((s) => {
    const o = custom.get(s.id);
    if (!o || !o.include) {
      hidden.push(`custom:${s.id}`);
      return s;
    }
    const items = new Map(o.items.map((i) => [i.id, i]));
    const kept = s.items
      .filter((i) => items.get(i.id)?.include !== false)
      .map((i) => {
        const oi = items.get(i.id);
        return oi && oi.bullets.length ? { ...i, bullets: cleanList(oi.bullets) } : i;
      });
    return { ...s, items: kept.length ? kept : s.items };
  });

  const resume: ResumeDoc = {
    contact: { ...profile.contact, headline: cleanLine(out.headline) || profile.contact.headline },
    summary: out.summary.replace(/\s+/g, " ").trim() || profile.summary,
    experience: profile.experience.map((p) => {
      const o = exp.get(p.id);
      if (!o) return p;
      const bullets = cleanList(o.bullets);
      return { ...p, description: introLine(o.description, bullets), bullets };
    }),
    education: profile.education.map((p) => {
      const o = edu.get(p.id);
      return o ? { ...p, details: cleanList(o.details) } : p;
    }),
    skills: skills.length ? skills : profile.skills,
    projects: profile.projects
      .filter((p) => proj.get(p.id)?.include)
      .map((p) => {
        const o = proj.get(p.id)!;
        const tech = cleanList(o.technologies).filter((t) => !isGap(t));
        const bullets = cleanList(o.bullets);
        return { ...p, description: introLine(o.description, bullets), bullets, technologies: tech.length ? tech : p.technologies };
      }),
    certifications,
    languages: profile.languages,
    custom: customSections,
    sectionOrder: [],
    hiddenSections: hidden,
    sectionTitles: {},
  };

  const preferred = req.designContent?.sectionOrder.length ? req.designContent.sectionOrder : out.sectionOrder;
  const order: SectionKey[] = [];
  for (const k of [...preferred, ...SECTION_KINDS]) if (!order.includes(k)) order.push(k);
  if (order[0] !== "summary" && !req.designContent?.sectionOrder.length) {
    order.splice(order.indexOf("summary"), 1);
    order.unshift("summary");
  }
  for (const k of defaultSectionOrder(resume)) if (!order.includes(k)) order.push(k);
  resume.sectionOrder = order;
  return { resume, notes: [...cleanList(out.notes), ...notes] };
}

/** The draft as labelled lines, using the same location names as integrity flags (resumeLocations). */
export function resumeForReview(resume: ResumeDoc): string {
  const locs = resumeLocations(resume);
  const lines: string[] = [`Headline: ${resume.contact.headline}`, `Summary: ${resume.summary}`];
  resume.experience.forEach((x, n) => {
    const base = locs.experience[n];
    lines.push(`${base} (${x.title}, ${x.startDate} – ${x.endDate})`);
    if (x.description) lines.push(`${base} › description: ${x.description}`);
    x.bullets.forEach((b, i) => lines.push(`${base} › bullet ${i + 1}: ${b}`));
  });
  resume.projects.forEach((p, n) => {
    const base = locs.projects[n];
    if (p.description) lines.push(`${base} › description: ${p.description}`);
    p.bullets.forEach((b, i) => lines.push(`${base} › bullet ${i + 1}: ${b}`));
    if (p.technologies.length) lines.push(`${base} › technologies: ${p.technologies.join(", ")}`);
  });
  resume.skills.forEach((g, n) => lines.push(`${locs.skills[n]}: ${g.skills.join(", ")}`));
  resume.education.forEach((e, n) => e.details.forEach((d, i) => lines.push(`${locs.education[n]} › detail ${i + 1}: ${d}`)));
  resume.custom.forEach((s, n) => {
    if (resume.hiddenSections.includes(`custom:${s.id}`)) return;
    s.items.forEach((item, m) => {
      const base = locs.custom[n][m];
      if (item.subheading || item.date) lines.push(`${base} (${[item.subheading, item.date].filter(Boolean).join(", ")})`);
      item.bullets.forEach((b, i) => lines.push(`${base} › bullet ${i + 1}: ${b}`));
    });
  });
  return lines.join("\n");
}

/** The letter as labelled lines, using the same location names as its integrity flags. */
export function letterForReview(letter: CoverLetter): string {
  return letter.paragraphs
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p, i) => `Cover letter › paragraph ${i + 1}: ${p}`)
    .join("\n");
}

function aiFlagId(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return `flag_ai_${(h >>> 0).toString(36)}`;
}

/** Location labels compared loosely: case, spacing and the separator character do not matter. */
const sameLocation = (a: string, b: string) => {
  const norm = (s: string) => squash(s).replace(/\s*(?:›|»|>|\/|\||:)\s*/g, "›");
  return norm(a) === norm(b);
};

/** Shortest quote the own-words rule applies to: a statement, not a stray number or word. */
const OWN_WORDS_MIN = 4;

/**
 * Says whether a finding of the fact-check quotes the candidate's own words:
 * every line of the draft that holds the quote is, as a whole, word for word
 * in their record, and a line under a role or project is in that same entry
 * of the record. Such a finding is the checking model's mistake, not the
 * draft's: all it can say is "the record does not show this", and the record
 * shows exactly this line. Smaller models report lines copied from the record
 * this way quite often.
 *
 * A line the draft has added anything to is not the candidate's own, whichever
 * part of it the finding quotes; nor is a line moved to another employer.
 */
export function ownWords(profile: MasterProfile, resume: ResumeDoc): (quote: string) => boolean {
  const bare = (text: string) => squash(text).replace(/[.;,\s]+$/, "");
  const entryText = (e: { description: string; bullets: string[] }) => squash([e.description, ...e.bullets].join("\n"));
  const whole = squash(profileToPlainText({ ...profile, rawText: "" }));
  const recorded = new Map([...profile.experience, ...profile.projects].map((e) => [e.id, entryText(e)]));
  // Each line of the draft, with the part of the record it has to be found in.
  const lines: Array<{ text: string; record: string }> = [];
  const add = (text: string, record: string) => {
    const line = bare(text);
    if (line) lines.push({ text: line, record });
  };
  for (const e of [...resume.experience, ...resume.projects]) for (const text of [e.description, ...e.bullets]) add(text, recorded.get(e.id) ?? "");
  add(resume.summary, whole);
  add(resume.contact.headline, whole);
  for (const e of resume.education) for (const detail of e.details) add(detail, whole);
  for (const section of resume.custom) for (const item of section.items) for (const bullet of item.bullets) add(bullet, whole);
  return (quote) => {
    const words = bare(quote);
    if (words.split(" ").length < OWN_WORDS_MIN) return false;
    const holding = lines.filter((line) => line.text.includes(words));
    return holding.length > 0 && holding.every((line) => line.record.includes(line.text));
  };
}

/**
 * The audit's findings about one document (`doc`) as flags. `own` tells which
 * quotes are the candidate's own words (ownWords); a letter is prose of its
 * own, so nothing in it is.
 */
function auditFlags(issues: AuditOut["issues"], reviewText: string, existing: IntegrityFlag[], doc: "resume" | "letter", own: (quote: string) => boolean = () => false): IntegrityFlag[] {
  const flat = squash(reviewText);
  const out: IntegrityFlag[] = [];
  for (const issue of issues) {
    const text = issue.text.trim();
    // An issue must point at words that are really in the draft.
    if (text.length < 2 || !flat.includes(squash(text))) continue;
    // And at words the record does not already contain as they stand.
    if (own(text)) continue;
    // Skip it only when the rule engine already flags the same words on the same line.
    if (existing.some((f) => f.type === issue.type && sameLocation(f.location, issue.location) && squash(f.text).includes(squash(text)))) continue;
    if (out.some((f) => f.type === issue.type && squash(f.text) === squash(text))) continue;
    out.push({
      id: aiFlagId(`${issue.type}|${text}`),
      severity: issue.severity,
      type: issue.type,
      location: cleanLine(issue.location),
      text,
      reason: cleanLine(issue.reason),
      suggestion: cleanLine(issue.fix),
      source: "ai",
      dismissed: false,
      doc,
    });
  }
  return out;
}

interface Evaluated {
  resume: ResumeDoc;
  notes: string[];
  flags: IntegrityFlag[];
  report: AtsReport;
}

function evaluate(req: TailorRequest, out: TailorOut, now: Date): Evaluated {
  const { resume, notes } = applyTailoring(req, out);
  const flags = checkIntegrity(resume, req.profile, {
    keywords: req.analysis.keywords,
    matches: req.matches,
    currentYear: now.getFullYear(),
    jobTitle: req.analysis.title,
  });
  const report = scoreResume(resume, req.analysis, { matches: req.matches });
  return { resume, notes, flags, report };
}

function reviewFindings(req: TailorRequest, ev: Evaluated, audit: IntegrityFlag[]): { findings: string[]; serious: boolean } {
  const findings: string[] = [];
  let serious = false;
  for (const f of [...ev.flags, ...audit]) {
    if (f.severity === "low" || f.type === "changed_fact") continue;
    serious = true;
    findings.push(`${f.location}: "${f.text}" — ${f.reason}${f.suggestion && f.source === "ai" ? ` Suggested: ${f.suggestion}` : ""}`);
  }
  const status = new Map(req.matches.map((m) => [m.keywordId, m]));
  const usable = (id: string) => (status.get(id)?.status ?? "missing") !== "missing";
  const unused = ev.report.coverage.filter((c) => !c.found && usable(c.keywordId) && c.importance !== "bonus");
  if (unused.length) {
    if (unused.some((c) => c.importance === "must")) serious = true;
    findings.push(
      `Supported keywords missing from the draft: ${unused
        .map((c) => `"${c.term}"${status.get(c.keywordId)?.evidence ? ` (evidence: "${status.get(c.keywordId)!.evidence}")` : ""}`)
        .join("; ")}.`,
    );
  }
  const reworded = ev.report.coverage.filter((c) => c.matchType === "variant" && usable(c.keywordId) && c.importance !== "bonus");
  if (reworded.length) findings.push(`These keywords appear only in other wording; use the posting's exact wording: ${reworded.map((c) => `"${c.term}"`).join(", ")}.`);
  const notSkills = ev.report.coverage.filter((c) => c.found && c.importance === "must" && ["hard_skill", "tool", "methodology"].includes(c.category) && !c.zones.includes("skills"));
  if (notSkills.length) findings.push(`Must-have skills not listed in the skills section: ${notSkills.map((c) => `"${c.term}"`).join(", ")}.`);
  for (const id of ["kw-stuffing", "ct-summary", "ct-bullets", "ct-verbs", "ct-variety", "ct-fillers"]) {
    const check = ev.report.checks.find((c) => c.id === id);
    if (check && check.status !== "pass") findings.push(`${check.label}: ${check.detail}`);
  }
  return { findings, serious: serious || findings.length >= 3 };
}

const highCount = (flags: IntegrityFlag[]) => flags.filter((f) => f.severity === "high").length;
const seriousCount = (flags: IntegrityFlag[]) => flags.filter((f) => f.severity !== "low").length;

const AUDIT_INCOMPLETE_NOTE =
  "The AI fact-check did not finish, so only the automatic checks of numbers, dates and skills ran. Read the CV against your profile before sending it, or regenerate it.";

/** Estimate for an audit call before one has been timed. */
const AUDIT_ESTIMATE_MS = 60_000;

function auditCvUser(req: TailorRequest, now: Date, reviewText: string): string {
  return [
    fence("candidate_record", profileJson(req.profile)),
    factsBlock(req.profile, now),
    `<supported_keywords>\n${json(keywordBrief(req.analysis.keywords, req.matches).use)}\n</supported_keywords>`,
    fence("tailored_cv", reviewText),
    "Check the tailored CV against the record.",
  ].join("\n\n");
}

/**
 * The AI fact-check of one CV version. Returns null when it could not run
 * (failure or no time left); a failed check is tried once more when there is time.
 */
async function auditResume(ctx: StepContext, req: TailorRequest, now: Date, ev: Evaluated, estimateMs: number): Promise<{ flags: IntegrityFlag[]; ms: number } | null> {
  const reviewText = resumeForReview(ev.resume);
  for (let attempt = 0; attempt < 2; attempt++) {
    if (!hasTime(ctx, attempt === 0 ? Math.min(estimateMs, 30_000) : estimateMs)) return null;
    try {
      const { value, ms } = await timed(ctx, () =>
        ask(ctx, { step: "tailor-audit", system: AUDIT_SYSTEM, user: [{ type: "text", text: auditCvUser(req, now, reviewText) }], schema: auditOut, effort: "medium", maxTokens: 32000 }),
      );
      return { flags: auditFlags(value.issues, reviewText, ev.flags, "resume", ownWords(req.profile, ev.resume)), ms };
    } catch (err) {
      // The deterministic checks still stand; only a cancelled request stops the run.
      if (ctx.signal?.aborted) throw err;
    }
  }
  return null;
}

export async function tailorResume(ctx: StepContext, req: TailorRequest): Promise<TailorResponse> {
  const now = ctx.now ?? new Date();
  const system = tailorSystem(req.options, req.analysis, careerYears(req.profile, now));
  const user = tailorUser(req, now);

  say(ctx, "draft", "Drafting your tailored CV");
  const drafted = await timed(ctx, () => ask(ctx, { step: "tailor-draft", system, user: [{ type: "text", text: user }], schema: tailorOut, effort: "high", maxTokens: 64000 }));
  const draft = drafted.value;
  let best = evaluate(req, draft, now);

  say(ctx, "audit", "Fact-checking every line against your profile");
  const audited = await auditResume(ctx, req, now, best, AUDIT_ESTIMATE_MS);
  let audit = audited?.flags ?? [];
  let auditComplete = audited !== null;
  const auditMs = audited?.ms ?? AUDIT_ESTIMATE_MS;

  const review = reviewFindings(req, best, audit);
  // A revision is a full second draft; it only runs when it can also be fact-checked in time.
  if (review.serious && hasTime(ctx, drafted.ms * 1.2 + auditMs + 10_000)) {
    say(ctx, "revise", "Correcting the draft and strengthening keyword coverage");
    try {
      const revised = await ask(ctx, {
        step: "tailor-revise",
        system,
        user: [
          {
            type: "text",
            text: [user, REVISE_NOTE, `<draft>\n${json(draft)}\n</draft>`, `<review>\n${review.findings.map((f) => `- ${f}`).join("\n")}\n</review>`, "Return the corrected CV."].join("\n\n"),
          },
        ],
        schema: tailorOut,
        effort: "high",
        maxTokens: 64000,
      });
      const next = evaluate(req, revised, now);
      say(ctx, "audit", "Fact-checking the corrected CV");
      const reaudit = await auditResume(ctx, req, now, next, auditMs * 1.2);
      const nextAudit = reaudit?.flags ?? [];
      const before = highCount(best.flags) + highCount(audit);
      const after = highCount(next.flags) + highCount(nextAudit);
      const beforeAll = seriousCount(best.flags) + seriousCount(audit);
      const afterAll = seriousCount(next.flags) + seriousCount(nextAudit);
      const better = after < before || (after === before && (afterAll < beforeAll || (afterAll === beforeAll && next.report.score >= best.report.score)));
      // A revision that could not be fact-checked itself is not allowed to
      // replace a draft whose fact-check found problems: those would be lost.
      if (better && (reaudit !== null || seriousCount(audit) === 0)) {
        best = next;
        audit = nextAudit;
        auditComplete = reaudit !== null;
      }
    } catch (err) {
      if (ctx.signal?.aborted) throw err;
    }
  }

  say(ctx, "score", "Scoring the result");
  const notes = [...best.notes];
  const open = [...best.flags, ...audit].filter((f) => f.severity !== "low").length;
  if (open > 0) notes.push(`${open} line${open === 1 ? "" : "s"} could not be fully verified against your profile. Review the flagged items before sending.`);
  const tenure = tenureNote(req.profile, best.resume, now);
  if (tenure) notes.push(tenure);
  const ordered = [...(auditComplete ? [] : [AUDIT_INCOMPLETE_NOTE]), ...new Set(notes)];
  return { resume: best.resume, integrity: [...best.flags, ...audit], notes: ordered.slice(0, 8) };
}

/* ------------------------------------------------------------------ */
/* 5. Cover letter                                                     */
/* ------------------------------------------------------------------ */

const LETTER_CLICHES = ["i am writing to", "perfect fit", "team player", "hit the ground running", "proven track record", "esteemed", "passionate about", "i believe i", "think outside the box", "to whom it may concern"];

export function letterDate(now: Date, language: string, spelling: string): string {
  const lang = (language || "en").toLowerCase();
  const locale = lang.startsWith("en") ? (spelling === "us" ? "en-US" : "en-GB") : lang;
  try {
    return new Intl.DateTimeFormat(locale, { dateStyle: "long", timeZone: "UTC" }).format(now);
  } catch {
    return new Intl.DateTimeFormat("en-GB", { dateStyle: "long", timeZone: "UTC" }).format(now);
  }
}

function buildLetter(out: CoverOut, req: CoverLetterRequest, now: Date): CoverLetter {
  const lang = req.options.language && req.options.language !== "auto" ? req.options.language : req.analysis.language;
  const spelling = req.options.spelling !== "auto" ? req.options.spelling : req.analysis.spelling;
  return {
    ...emptyCoverLetter(),
    date: letterDate(now, lang, spelling),
    recipientName: cleanLine(out.recipientName),
    recipientTitle: cleanLine(out.recipientTitle),
    company: req.analysis.company,
    companyAddress: "",
    subject: cleanLine(out.subject),
    greeting: cleanLine(out.greeting),
    // A paragraph of under four words is a stray label or sign-off ("closing", "Best regards,"), which small models
    // sometimes put here. wordLength, so a paragraph in Chinese or Japanese is measured by its characters.
    paragraphs: out.paragraphs.map((p) => p.replace(/\s+/g, " ").replace(/\*\*(.+?)\*\*/g, "$1").trim()).filter((p) => wordLength(p) >= 4),
    closing: cleanLine(out.closing),
    signature: req.profile.contact.fullName,
  };
}

function letterProblems(letter: CoverLetter, req: CoverLetterRequest, flags: IntegrityFlag[]): string[] {
  const problems: string[] = [];
  const body = coverLetterBody(letter);
  const words = countWords(body);
  const [min, max] = coverWordRange(req.options.coverLength);
  if (words < min * 0.9) problems.push(`The letter is ${words} words; it should be ${min} to ${max}.`);
  if (words > max * 1.1) problems.push(`The letter is ${words} words; cut it to ${min} to ${max}.`);
  if (letter.paragraphs.length < 3 || letter.paragraphs.length > 5) problems.push("Use three to five paragraphs.");
  if (req.analysis.title && findKeyword(body, { term: req.analysis.title }).count === 0) problems.push(`Name the role by its exact title: "${req.analysis.title}".`);
  if (req.analysis.company && !squash(body).includes(squash(req.analysis.company))) problems.push(`Name the employer: "${req.analysis.company}".`);
  for (const f of flags) if (f.severity !== "low") problems.push(`${f.location}: "${f.text}" — ${f.reason}`);
  const lower = squash(body);
  const cliches = LETTER_CLICHES.filter((c) => lower.includes(c));
  if (cliches.length) problems.push(`Replace the stock phrases: ${cliches.map((c) => `"${c}"`).join(", ")}.`);
  const top = usableKeywords(req.analysis.keywords, req.matches).filter((k) => k.importance !== "bonus").slice(0, 8);
  const used = top.filter((k) => findKeyword(body, k).count > 0);
  if (top.length >= 4 && used.length < 3) problems.push(`Work in more of the posting's keywords where the evidence supports them: ${top.filter((k) => !used.includes(k)).slice(0, 5).map((k) => `"${k.term}"`).join(", ")}.`);
  return problems;
}

const LETTER_AUDIT_INCOMPLETE_NOTE =
  "The AI fact-check of the cover letter did not finish, so only the automatic checks ran. Read the letter against your profile before sending it.";

export async function writeCoverLetter(ctx: StepContext, req: CoverLetterRequest): Promise<CoverLetterResponse> {
  const now = ctx.now ?? new Date();
  const system = coverSystem(req.options, req.analysis);
  const focus = req.options.focus.trim();
  const user = [
    `<job>\n${json(jobBrief(req.analysis))}\n</job>`,
    `<keywords>\n${json(keywordBrief(req.analysis.keywords, req.matches))}\n</keywords>`,
    fence("tailored_cv", withoutContacts(resumeForReview(req.resume))),
    fence("candidate_profile", profileJson(req.profile)),
    factsBlock(req.profile, now),
    focus ? `${fence("candidate_request", focus)}\nThe candidate asks for this emphasis. Follow it where it does not conflict with the facts.` : "",
    "Write the cover letter.",
  ]
    .filter(Boolean)
    .join("\n\n");
  const postingText = analysisText(req.analysis);
  const check = (letter: CoverLetter) =>
    checkCoverLetterIntegrity(letter, req.profile, {
      keywords: req.analysis.keywords,
      matches: req.matches,
      currentYear: now.getFullYear(),
      jobText: postingText,
      jobTitle: req.analysis.title,
    });

  /** The AI fact-check of one letter version, or null when it could not run. */
  const auditLetter = async (letter: CoverLetter, existing: IntegrityFlag[], estimateMs: number) => {
    const reviewText = letterForReview(letter);
    for (let attempt = 0; attempt < 2; attempt++) {
      if (!hasTime(ctx, attempt === 0 ? Math.min(estimateMs, 30_000) : estimateMs)) return null;
      try {
        const { value, ms } = await timed(ctx, () =>
          ask(ctx, {
            step: "cover-audit",
            system: LETTER_AUDIT_SYSTEM,
            user: [
              {
                type: "text",
                text: [
                  `<job>\n${json(jobBrief(req.analysis))}\n</job>`,
                  fence("candidate_record", profileJson(req.profile)),
                  factsBlock(req.profile, now),
                  fence("cover_letter", reviewText),
                  "Check the cover letter against the record.",
                ].join("\n\n"),
              },
            ],
            schema: auditOut,
            effort: "medium",
            maxTokens: 24000,
          }),
        );
        return { flags: auditFlags(value.issues, reviewText, existing, "letter"), ms };
      } catch (err) {
        if (ctx.signal?.aborted) throw err;
      }
    }
    return null;
  };

  say(ctx, "letter", "Writing your cover letter");
  const drafted = await timed(ctx, () => ask(ctx, { step: "cover-draft", system, user: [{ type: "text", text: user }], schema: coverOut, effort: "high", maxTokens: 32000 }));
  const draft = drafted.value;
  let letter = buildLetter(draft, req, now);
  let flags = check(letter);

  say(ctx, "letter-audit", "Fact-checking the letter against your profile");
  const audited = await auditLetter(letter, flags, AUDIT_ESTIMATE_MS);
  let aiFlags = audited?.flags ?? [];
  let auditComplete = audited !== null;
  const auditMs = audited?.ms ?? AUDIT_ESTIMATE_MS;
  let problems = letterProblems(letter, req, [...flags, ...aiFlags]);

  if (problems.length > 0 && hasTime(ctx, drafted.ms * 1.2 + auditMs + 10_000)) {
    say(ctx, "letter-revise", "Checking facts and tightening the letter");
    try {
      const revised = await ask(ctx, {
        step: "cover-revise",
        system,
        user: [
          {
            type: "text",
            text: [user, `Below are your draft and a review of it. Return the complete corrected letter in the same format, fixing every point and changing nothing else.`, `<draft>\n${json(draft)}\n</draft>`, `<review>\n${problems.map((p) => `- ${p}`).join("\n")}\n</review>`].join("\n\n"),
          },
        ],
        schema: coverOut,
        effort: "medium",
        maxTokens: 32000,
      });
      const next = buildLetter(revised, req, now);
      const nextFlags = check(next);
      say(ctx, "letter-audit", "Fact-checking the corrected letter");
      const reaudit = await auditLetter(next, nextFlags, auditMs * 1.2);
      const nextAi = reaudit?.flags ?? [];
      const nextProblems = letterProblems(next, req, [...nextFlags, ...nextAi]);
      const before = highCount(flags) + highCount(aiFlags);
      const after = highCount(nextFlags) + highCount(nextAi);
      const better = after < before || (after === before && nextProblems.length <= problems.length);
      // A revision that could not be fact-checked itself is not allowed to
      // replace a draft whose fact-check found problems: those would be lost.
      if (better && (reaudit !== null || seriousCount(aiFlags) === 0)) {
        letter = next;
        flags = nextFlags;
        aiFlags = nextAi;
        auditComplete = reaudit !== null;
        problems = nextProblems;
      }
    } catch (err) {
      if (ctx.signal?.aborted) throw err;
    }
  }
  return { coverLetter: letter, integrity: [...flags, ...aiFlags], notes: auditComplete ? [] : [LETTER_AUDIT_INCOMPLETE_NOTE] };
}

/* ------------------------------------------------------------------ */
/* 6. Rewrite one passage                                              */
/* ------------------------------------------------------------------ */

export async function rewriteText(ctx: StepContext, req: RewriteRequest): Promise<RewriteResponse> {
  const text = withoutContacts(req.text.trim());
  if (!text) throw new AiError("bad_request", "There is no text to rewrite.");
  const facts = withoutContacts(req.factsContext.trim());
  say(ctx, "rewrite", "Rewriting");
  const user = [
    fence("original", text, `kind="${req.kind}"`),
    fence("instruction", req.instruction.trim() || "Make it stronger and clearer for this job."),
    req.jobTitle ? `<job_title>${cleanLine(req.jobTitle)}</job_title>` : "",
    req.keywords.length ? `<keywords>\n${json(req.keywords.slice(0, 20))}\n</keywords>` : "",
    fence("facts", facts || text),
    req.language ? `Write in the language with code "${req.language}".` : "Write in the language of the original.",
    "Return three alternatives.",
  ]
    .filter(Boolean)
    .join("\n\n");
  const out = await ask(ctx, { step: "rewrite", system: REWRITE_SYSTEM, user: [{ type: "text", text: user }], schema: rewriteOut, effort: "low", maxTokens: 16000 });
  // A figure counts as known only with the same kind, unit and currency, so a
  // rewrite cannot turn "500 users" into "500 ms" or "$500K" into "€500K".
  const figureKey = (n: ReturnType<typeof extractNumbers>[number]) => `${n.kind}:${n.unit}:${n.currency ?? ""}:${n.value}`;
  const known = new Set(extractNumbers(`${text}\n${facts}`).map(figureKey));
  const clean = (value: string) => (req.kind === "paragraph" || req.kind === "summary" ? value.replace(/\s+/g, " ").trim() : cleanLine(value));
  const options = [...new Set(out.options.map(clean).filter(Boolean))]
    .filter((o) => squash(o) !== squash(text))
    .filter((o) => extractNumbers(o).every((n) => known.has(figureKey(n))));
  if (options.length === 0) {
    throw new AiError("internal", "No rewrite stayed within your facts. Try a different instruction.");
  }
  return { options: options.slice(0, 3) };
}

/* ------------------------------------------------------------------ */
/* 7. Design from a sample CV                                          */
/* ------------------------------------------------------------------ */

export async function analyzeDesign(
  ctx: StepContext,
  input: { base64: string; mediaType: "application/pdf" | "image/png" | "image/jpeg" | "image/webp"; hints?: PdfLayoutHints | null },
): Promise<DesignAnalyzeResponse> {
  say(ctx, "look", "Studying the sample's layout, fonts and colours");
  const hints = input.hints
    ? `\n\nMeasurements read from the PDF file itself (reliable for sizes; font names are the embedded ones and may need mapping to the closest available font):\n${json(input.hints)}`
    : "";
  const user: UserBlock[] = [
    input.mediaType === "application/pdf" ? { type: "pdf", base64: input.base64 } : { type: "image", mediaType: input.mediaType, base64: input.base64 },
    { type: "text", text: `The attached file is a sample CV whose design should be reproduced.${hints}\n\nDescribe its design as the specification.` },
  ];
  const out = await ask(ctx, { step: "analyze-design", system: designSystem(), user, schema: designOut, effort: "high", maxTokens: 32000 });
  say(ctx, "build", "Building the design");

  const sidebar = out.layout !== "single";
  const photo = out.header.photo !== "none";
  const atsNotes: string[] = [];
  if (sidebar) atsNotes.push("Two-column layout: text is exported in reading order, but a few older ATS parsers can still mix columns. Use the Word export for strict application forms.");
  if (photo) atsNotes.push("Photo: fine in regions where photos are customary, but many ATS and US/UK employers prefer none.");
  if (!sidebar && !photo) atsNotes.push("Single column without graphics: safe for every ATS.");

  const design = normalizeDesignSpec({
    id: newId("design"),
    name: cleanLine(out.name) || "Sample design",
    description: cleanLine(out.description),
    source: "sample",
    page: {
      size: input.hints ? (Math.abs(input.hints.pageWidthPt - 612) < 6 ? "Letter" : "A4") : out.pageSize,
      margin: out.marginMm,
    },
    layout: { type: out.layout, sidebarWidth: out.sidebarWidthPercent, ...(sidebar && out.sidebarBlocks.length ? { sidebarBlocks: out.sidebarBlocks } : {}) },
    colors: out.colors,
    fonts: { heading: out.headingFont, body: out.bodyFont, baseSize: out.baseSizePt, lineHeight: out.lineHeight },
    header: {
      align: out.header.align,
      style: out.header.style,
      nameSize: out.header.nameSizePt,
      nameWeight: Number(out.header.nameWeight),
      nameCase: out.header.nameCase,
      nameLetterSpacing: out.header.nameLetterSpacingEm,
      nameColor: out.header.nameColor,
      headlineStyle: out.header.headlineStyle,
      contactLayout: out.header.contactLayout,
      contactSeparator: out.header.contactSeparator,
      contactIcons: out.header.contactIcons,
      photo: out.header.photo,
    },
    sectionHeading: {
      case: out.sectionHeading.case,
      size: out.sectionHeading.sizePt,
      weight: Number(out.sectionHeading.weight),
      letterSpacing: out.sectionHeading.letterSpacingEm,
      color: out.sectionHeading.color,
      decoration: out.sectionHeading.decoration,
      align: out.sectionHeading.align,
    },
    entry: { ...out.entry, titleWeight: Number(out.entry.titleWeight) },
    skills: out.skills,
    spacing: { section: out.sectionSpacingPt, item: out.itemSpacingPt },
    content: {
      sectionOrder: out.sectionOrder,
      sectionTitles: Object.fromEntries(out.sectionTitles.map((t) => [t.section, cleanLine(t.title)]).filter(([, t]) => t)),
    },
    ats: { safety: sidebar && photo ? "low" : sidebar || photo ? "medium" : "high", notes: atsNotes },
  });

  // Whatever the sample looked like, the result has to stay readable.
  const c = design.colors;
  c.text = readableOn(c.pageBg, c.text, 7);
  c.heading = readableOn(c.pageBg, c.heading, 4.5);
  c.muted = readableOn(c.pageBg, c.muted, 4.5);
  c.accent = contrastRatio(c.accent, c.pageBg) >= 3 ? c.accent : c.heading;
  c.sidebarText = readableOn(c.sidebarBg, c.sidebarText, 4.5);
  c.headerText = readableOn(c.headerBg, c.headerText, 4.5);

  return { design, observations: cleanList(out.observations).slice(0, 6) };
}
