/**
 * Domain model for Applicable — the single source of truth shared by the
 * AI pipeline, the ATS engine, the design/render engine, exporters and the UI.
 *
 * Every schema uses defaults so partially-filled data (older saves, LLM
 * output, hand-edited JSON) can always be normalised with `schema.parse()`.
 */
import { z } from "zod";

/* ------------------------------------------------------------------ */
/* Section keys                                                        */
/* ------------------------------------------------------------------ */

/** Built-in section kinds of a CV, in conventional order. */
export const SECTION_KINDS = [
  "summary",
  "experience",
  "education",
  "skills",
  "projects",
  "certifications",
  "languages",
] as const;
export type SectionKind = (typeof SECTION_KINDS)[number];

/** A section key is a built-in kind or `custom:<customSectionId>`. */
export type SectionKey = SectionKind | `custom:${string}`;

export const sectionKeySchema = z.custom<SectionKey>(
  (v) =>
    typeof v === "string" &&
    ((SECTION_KINDS as readonly string[]).includes(v) || /^custom:.+/.test(v)),
  "invalid section key",
);

/**
 * ATS-standard section headings. Parsers key on these exact phrases, so they
 * are the defaults; a design or the user may override them per document.
 */
export const STANDARD_SECTION_TITLES: Record<SectionKind, string> = {
  summary: "Professional Summary",
  experience: "Work Experience",
  education: "Education",
  skills: "Skills",
  projects: "Projects",
  certifications: "Certifications",
  languages: "Languages",
};

/* ------------------------------------------------------------------ */
/* CV building blocks                                                  */
/* ------------------------------------------------------------------ */

export const linkSchema = z.object({
  /** e.g. "LinkedIn", "GitHub", "Portfolio" */
  label: z.string().default(""),
  url: z.string().default(""),
});
export type ProfileLink = z.infer<typeof linkSchema>;

export const contactSchema = z.object({
  fullName: z.string().default(""),
  /** Professional title shown under the name, e.g. "Senior Data Analyst". */
  headline: z.string().default(""),
  email: z.string().default(""),
  phone: z.string().default(""),
  /** "City, Country" */
  location: z.string().default(""),
  links: z.array(linkSchema).default([]),
  /** Optional photo as a data URL. Never sent to the AI. */
  photo: z.string().optional(),
});
export type ContactInfo = z.infer<typeof contactSchema>;

export const experienceSchema = z.object({
  id: z.string(),
  title: z.string().default(""),
  company: z.string().default(""),
  location: z.string().default(""),
  /** Free text, conventionally "MMM YYYY" (e.g. "Mar 2021") or "YYYY". */
  startDate: z.string().default(""),
  /** Same format as startDate, or "Present". */
  endDate: z.string().default(""),
  /** Optional one-line context under the role (scope, team, product). */
  description: z.string().default(""),
  bullets: z.array(z.string()).default([]),
});
export type ExperienceItem = z.infer<typeof experienceSchema>;

export const educationSchema = z.object({
  id: z.string(),
  /** e.g. "BSc", "Master of Business Administration" */
  degree: z.string().default(""),
  /** e.g. "Computer Science" */
  field: z.string().default(""),
  institution: z.string().default(""),
  location: z.string().default(""),
  startDate: z.string().default(""),
  endDate: z.string().default(""),
  /** GPA, honours, thesis, relevant coursework… one item per line. */
  details: z.array(z.string()).default([]),
});
export type EducationItem = z.infer<typeof educationSchema>;

export const skillGroupSchema = z.object({
  id: z.string(),
  /** Group label, e.g. "Languages", "Cloud & DevOps". May be "" (ungrouped). */
  name: z.string().default(""),
  skills: z.array(z.string()).default([]),
});
export type SkillGroup = z.infer<typeof skillGroupSchema>;

export const projectSchema = z.object({
  id: z.string(),
  name: z.string().default(""),
  role: z.string().default(""),
  url: z.string().default(""),
  startDate: z.string().default(""),
  endDate: z.string().default(""),
  description: z.string().default(""),
  bullets: z.array(z.string()).default([]),
  technologies: z.array(z.string()).default([]),
});
export type ProjectItem = z.infer<typeof projectSchema>;

export const certificationSchema = z.object({
  id: z.string(),
  name: z.string().default(""),
  issuer: z.string().default(""),
  date: z.string().default(""),
  credentialId: z.string().default(""),
  url: z.string().default(""),
});
export type CertificationItem = z.infer<typeof certificationSchema>;

export const languageSchema = z.object({
  id: z.string(),
  language: z.string().default(""),
  /** e.g. "Native", "Fluent (C1)", "Professional working proficiency" */
  proficiency: z.string().default(""),
});
export type LanguageItem = z.infer<typeof languageSchema>;

export const customItemSchema = z.object({
  id: z.string(),
  heading: z.string().default(""),
  subheading: z.string().default(""),
  date: z.string().default(""),
  bullets: z.array(z.string()).default([]),
});
export type CustomItem = z.infer<typeof customItemSchema>;

/** Awards, publications, volunteering, references, … */
export const customSectionSchema = z.object({
  id: z.string(),
  title: z.string().default(""),
  items: z.array(customItemSchema).default([]),
});
export type CustomSection = z.infer<typeof customSectionSchema>;

/** Content shared by the master profile and a tailored CV. */
const resumeContentShape = {
  contact: contactSchema.default(() => contactSchema.parse({})),
  summary: z.string().default(""),
  experience: z.array(experienceSchema).default([]),
  education: z.array(educationSchema).default([]),
  skills: z.array(skillGroupSchema).default([]),
  projects: z.array(projectSchema).default([]),
  certifications: z.array(certificationSchema).default([]),
  languages: z.array(languageSchema).default([]),
  custom: z.array(customSectionSchema).default([]),
};

/* ------------------------------------------------------------------ */
/* Master profile — the candidate's verified facts                     */
/* ------------------------------------------------------------------ */

/**
 * The candidate's source-of-truth career record. The AI may only state things
 * that are supported by this object: it rephrases, reorders and emphasises,
 * it never invents employers, titles, dates, degrees, skills or numbers.
 */
export const masterProfileSchema = z.object({
  ...resumeContentShape,
  /**
   * Skills/keywords the user explicitly confirmed they have ("I have this")
   * even though their CV text does not mention them. Treated as verified.
   */
  confirmedSkills: z.array(z.string()).default([]),
  /** Free-text extra facts the AI may draw on (achievements, context, goals). */
  additionalFacts: z.string().default(""),
  /** Original CV text as imported, kept for traceability and integrity checks. */
  rawText: z.string().default(""),
  updatedAt: z.string().default(""),
});
export type MasterProfile = z.infer<typeof masterProfileSchema>;

/* ------------------------------------------------------------------ */
/* Tailored CV document                                                */
/* ------------------------------------------------------------------ */

export const resumeDocSchema = z.object({
  ...resumeContentShape,
  /** Render order of sections. Sections not listed are not rendered. */
  sectionOrder: z.array(sectionKeySchema).default([...SECTION_KINDS]),
  /** Sections kept in the document but hidden from output. */
  hiddenSections: z.array(sectionKeySchema).default([]),
  /** Per-document heading overrides; falls back to STANDARD_SECTION_TITLES. */
  sectionTitles: z.record(z.string(), z.string()).default({}),
});
export type ResumeDoc = z.infer<typeof resumeDocSchema>;

/* ------------------------------------------------------------------ */
/* Cover letter                                                        */
/* ------------------------------------------------------------------ */

export const coverLetterSchema = z.object({
  /** Human-readable date, e.g. "8 December 2026". */
  date: z.string().default(""),
  recipientName: z.string().default(""),
  recipientTitle: z.string().default(""),
  company: z.string().default(""),
  companyAddress: z.string().default(""),
  /** e.g. "Application for Senior Data Analyst" (may be ""). */
  subject: z.string().default(""),
  /** e.g. "Dear Hiring Manager," */
  greeting: z.string().default(""),
  /** Body paragraphs in order. */
  paragraphs: z.array(z.string()).default([]),
  /** e.g. "Sincerely," */
  closing: z.string().default(""),
  /** Usually the candidate's full name. */
  signature: z.string().default(""),
});
export type CoverLetter = z.infer<typeof coverLetterSchema>;

/* ------------------------------------------------------------------ */
/* Job posting + analysis                                              */
/* ------------------------------------------------------------------ */

export const jobPostingSchema = z.object({
  url: z.string().default(""),
  /** The job description text the analysis was run on. */
  rawText: z.string().default(""),
  source: z.enum(["url", "paste"]).default("paste"),
  fetchedAt: z.string().default(""),
});
export type JobPosting = z.infer<typeof jobPostingSchema>;

export const KEYWORD_CATEGORIES = [
  "hard_skill", // technical/professional skill: "financial modelling", "SQL"
  "tool", // named software/platform/technology: "Salesforce", "Kubernetes"
  "methodology", // framework/process: "Agile", "Six Sigma", "A/B testing"
  "domain", // industry/domain knowledge: "B2B SaaS", "IFRS"
  "certification", // licences & certifications: "PMP", "CPA"
  "qualification", // degree/experience requirement: "Bachelor's degree"
  "soft_skill", // interpersonal: "stakeholder management"
  "language", // spoken language: "German"
  "responsibility", // core duty phrase worth mirroring: "budget ownership"
] as const;
export type KeywordCategory = (typeof KEYWORD_CATEGORIES)[number];

/** must = required/repeated/core; preferred = "nice to have"; bonus = minor. */
export const KEYWORD_IMPORTANCE = ["must", "preferred", "bonus"] as const;
export type KeywordImportance = (typeof KEYWORD_IMPORTANCE)[number];

export const jobKeywordSchema = z.object({
  id: z.string(),
  /** Canonical phrasing exactly as the job description writes it. */
  term: z.string(),
  /**
   * Other surface forms an ATS/recruiter search would accept: acronym and
   * long form, common synonym, alternate spelling ("JS", "Javascript").
   */
  variants: z.array(z.string()).default([]),
  category: z.enum(KEYWORD_CATEGORIES).default("hard_skill"),
  importance: z.enum(KEYWORD_IMPORTANCE).default("preferred"),
  /** 1–10, computed deterministically from importance, frequency, position. */
  weight: z.number().default(5),
  /** Deterministic count of term+variants in the job description. */
  frequency: z.number().default(1),
  /** Short verbatim quote from the job description that shows the keyword. */
  evidence: z.string().default(""),
});
export type JobKeyword = z.infer<typeof jobKeywordSchema>;

export const jobAnalysisSchema = z.object({
  title: z.string().default(""),
  company: z.string().default(""),
  location: z.string().default(""),
  workMode: z.enum(["onsite", "hybrid", "remote", "unspecified"]).default("unspecified"),
  /** e.g. "Senior", "Mid-level", "Entry-level", "Lead", "Director" */
  seniority: z.string().default(""),
  employmentType: z.string().default(""),
  /** 2–3 sentence plain-language summary of the role. */
  summary: z.string().default(""),
  responsibilities: z.array(z.string()).default([]),
  mustHaves: z.array(z.string()).default([]),
  niceToHaves: z.array(z.string()).default([]),
  /** e.g. "5+ years" or "". */
  yearsExperience: z.string().default(""),
  /** Required education, e.g. "Bachelor's degree in Finance or related". */
  education: z.string().default(""),
  keywords: z.array(jobKeywordSchema).default([]),
  /** What the posting reveals about the employer (never external research). */
  companyValues: z.array(z.string()).default([]),
  companyAbout: z.string().default(""),
  /** Named hiring contact if the posting gives one, else "". */
  hiringContact: z.string().default(""),
  /** BCP-47-ish language of the posting, e.g. "en", "de". */
  language: z.string().default("en"),
  /** "us" | "uk" spelling convention detected in the posting (for English). */
  spelling: z.enum(["us", "uk", "unknown"]).default("unknown"),
  /** Problems with the input: truncated text, not a job posting, etc. */
  warnings: z.array(z.string()).default([]),
});
export type JobAnalysis = z.infer<typeof jobAnalysisSchema>;

/* ------------------------------------------------------------------ */
/* Keyword matching (profile ↔ job)                                    */
/* ------------------------------------------------------------------ */

/**
 * exact     – the JD phrasing appears verbatim in the profile
 * variant   – a variant/synonym/acronym form appears in the profile
 * supported – not written literally, but the profile clearly demonstrates it
 *             (semantic judgement by the AI, always with quoted evidence)
 * missing   – no support in the profile: a gap. Never written into the CV
 *             unless the user confirms they have it.
 */
export const MATCH_STATUSES = ["exact", "variant", "supported", "missing"] as const;
export type MatchStatus = (typeof MATCH_STATUSES)[number];

export const keywordMatchSchema = z.object({
  keywordId: z.string(),
  status: z.enum(MATCH_STATUSES),
  /** Where the support comes from: quote/snippet from the profile, or "". */
  evidence: z.string().default(""),
});
export type KeywordMatch = z.infer<typeof keywordMatchSchema>;

/* ------------------------------------------------------------------ */
/* ATS scoring report (deterministic)                                  */
/* ------------------------------------------------------------------ */

export const RESUME_ZONES = [
  "headline",
  "summary",
  "skills",
  "experience",
  "education",
  "projects",
  "certifications",
  "other",
] as const;
export type ResumeZone = (typeof RESUME_ZONES)[number];

export interface KeywordCoverage {
  keywordId: string;
  term: string;
  category: KeywordCategory;
  importance: KeywordImportance;
  weight: number;
  found: boolean;
  /** exact = JD phrasing present; variant = only a variant form present. */
  matchType: "exact" | "variant" | "none";
  /** Total occurrences (term + variants) in the CV. */
  count: number;
  zones: ResumeZone[];
}

export type AtsCategory = "keywords" | "placement" | "format" | "content";

export interface AtsCheck {
  id: string;
  category: AtsCategory;
  label: string;
  status: "pass" | "warn" | "fail";
  /** One-sentence explanation shown to the user, specific and actionable. */
  detail: string;
  /** 0..1 achieved fraction of this check. */
  score: number;
  /** Relative weight of this check inside its category. */
  weight: number;
}

export interface AtsReport {
  /** 0–100 overall. */
  score: number;
  /** 0–100 per category. */
  breakdown: Record<AtsCategory, number>;
  coverage: KeywordCoverage[];
  checks: AtsCheck[];
  /** Highest-impact next actions, most valuable first. */
  suggestions: string[];
  stats: {
    wordCount: number;
    bulletCount: number;
    quantifiedBullets: number;
    mustTotal: number;
    mustCovered: number;
    preferredTotal: number;
    preferredCovered: number;
  };
}

/* ------------------------------------------------------------------ */
/* Integrity (truthfulness) flags                                      */
/* ------------------------------------------------------------------ */

export const integrityFlagSchema = z.object({
  id: z.string(),
  severity: z.enum(["high", "medium", "low"]),
  type: z.enum([
    "unverified_metric", // a number/percentage not found in the profile
    "unsupported_skill", // a skill/tool not present or confirmed in the profile
    "unsupported_claim", // a statement the profile does not back up
    "changed_fact", // employer/title/date/degree differs from the profile
  ]),
  /** Human-readable place, e.g. "Work Experience › Acme Corp › bullet 2". */
  location: z.string().default(""),
  /** The offending text. */
  text: z.string().default(""),
  reason: z.string().default(""),
  suggestion: z.string().default(""),
  /** deterministic = rule engine; ai = audit pass. */
  source: z.enum(["deterministic", "ai"]).default("deterministic"),
  /** User acknowledged/dismissed the flag. */
  dismissed: z.boolean().default(false),
  /**
   * The document the flag was found in. Set by the checks themselves, since a
   * CV section may be called "Cover letter" too. Flags stored before it was
   * recorded have none and are filed by their location (see isLetterFlag).
   */
  doc: z.enum(["resume", "letter"]).optional().catch(undefined),
});
export type IntegrityFlag = z.infer<typeof integrityFlagSchema>;

/* ------------------------------------------------------------------ */
/* Generation options                                                  */
/* ------------------------------------------------------------------ */

export const generationOptionsSchema = z.object({
  tone: z.enum(["professional", "confident", "warm", "direct"]).default("professional"),
  /** Target CV length. auto = 1 page under ~8 years' experience, else 2. */
  resumeLength: z.enum(["auto", "one-page", "two-page"]).default("auto"),
  coverLength: z.enum(["short", "standard", "detailed"]).default("standard"),
  /** "auto" = write in the job posting's language. Otherwise e.g. "en". */
  language: z.string().default("auto"),
  spelling: z.enum(["auto", "us", "uk"]).default("auto"),
  /** Free-form extra instructions from the user for this application. */
  focus: z.string().default(""),
  includeCoverLetter: z.boolean().default(true),
});
export type GenerationOptions = z.infer<typeof generationOptionsSchema>;

/* ------------------------------------------------------------------ */
/* Application — one job, one tailored CV + cover letter               */
/* ------------------------------------------------------------------ */

/**
 * How far along an application is, in the order it usually moves. "draft" and
 * "ready" are before it is sent. "accepted", "rejected" and "withdrawn" end it.
 * An application that has gone quiet keeps its status: that is worked out from
 * its dates (see src/lib/tracker.ts).
 */
export const APPLICATION_STATUSES = [
  "draft",
  "ready",
  "applied",
  "screening",
  "interview",
  "offer",
  "accepted",
  "rejected",
  "withdrawn",
] as const;
export type ApplicationStatus = (typeof APPLICATION_STATUSES)[number];

/** One dated change of status. The list of them is the application's history. */
export const statusChangeSchema = z.object({
  /** When it happened (ISO date and time). */
  at: z.string(),
  status: z.enum(APPLICATION_STATUSES),
  note: z.string().catch("").default(""),
});
export type StatusChange = z.infer<typeof statusChangeSchema>;

/**
 * What the tracker keeps about an application besides its documents. Every
 * field has a default, so applications saved before the tracker existed, and
 * backups made then, load as they are.
 */
export const trackingSchema = z.object({
  /** The day it was sent (YYYY-MM-DD). Null when not sent yet, or sent before the tracker existed and not filled in. */
  appliedOn: z.string().nullable().catch(null).default(null),
  /** Where the posting was found: "LinkedIn", "Referral", "Company site". */
  source: z.string().catch("").default(""),
  /** Who to talk to there, as the user noted it. */
  contact: z.string().catch("").default(""),
  /** Pay as the posting or the recruiter put it. */
  salary: z.string().catch("").default(""),
  /** What to do next, and the day to do it by (YYYY-MM-DD). */
  nextStep: z.string().catch("").default(""),
  nextStepOn: z.string().nullable().catch(null).default(null),
});
export type Tracking = z.infer<typeof trackingSchema>;

/** Whether the AI fact-check of a document finished ("incomplete": only the rule checks ran). */
export const AUDIT_STATES = ["complete", "incomplete"] as const;
export type AuditState = (typeof AUDIT_STATES)[number];

export const applicationSchema = z.object({
  id: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
  status: z.enum(APPLICATION_STATUSES).default("draft"),
  job: jobPostingSchema,
  analysis: jobAnalysisSchema,
  matches: z.array(keywordMatchSchema).default([]),
  resume: resumeDocSchema,
  coverLetter: coverLetterSchema.nullable().default(null),
  /** Id of a preset or saved custom design (see src/lib/design). */
  designId: z.string().default(""),
  integrity: z.array(integrityFlagSchema).default([]),
  options: generationOptionsSchema.default(() => generationOptionsSchema.parse({})),
  /** ATS score of the untouched master profile against this job ("before"). */
  baselineScore: z.number().nullable().default(null),
  notes: z.string().default(""),
  /** Whether the AI fact-check finished, per document. Absent for drafts saved before it was recorded (see aiCheckOf). */
  aiCheck: z.object({ resume: z.enum(AUDIT_STATES).optional(), letter: z.enum(AUDIT_STATES).optional() }).default({}),
  /** "tailored": drafted in this app. "logged": sent elsewhere and only tracked here, so it has no documents. */
  origin: z.enum(["tailored", "logged"]).catch("tailored").default("tailored"),
  /** Dated status changes, oldest first. Empty for applications saved before the tracker existed. */
  history: z.array(statusChangeSchema).catch([]).default([]),
  tracking: trackingSchema.catch(() => trackingSchema.parse({})).default(() => trackingSchema.parse({})),
});
export type Application = z.infer<typeof applicationSchema>;

/* ------------------------------------------------------------------ */
/* Settings                                                            */
/* ------------------------------------------------------------------ */

export const AI_MODELS = [
  { id: "claude-opus-5-5", label: "Claude Opus 5.5", note: "Recommended: the best balance for CV writing" },
  { id: "claude-fable-5-2", label: "Claude Fable 5.2", note: "Most capable; slower, and heavier on cost or plan limits" },
  { id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5", note: "Faster and lighter" },
  { id: "claude-haiku-5-5", label: "Claude Haiku 5.5", note: "Fastest and lightest" },
] as const;
export type AiModelId = (typeof AI_MODELS)[number]["id"];
export const DEFAULT_AI_MODEL: AiModelId = "claude-opus-5-5";

/**
 * How the app reaches a model:
 * - "api": the Claude API with an API key (the user's own or the server's).
 * - "claude-plan": the user's Claude subscription, through the Claude Code
 *   program signed in on the computer that runs this app. No API key.
 * - "chatgpt-plan": the user's ChatGPT subscription, through the Codex
 *   program signed in on that computer. No API key.
 * - "gemini-plan": the user's Google account, through the Gemini program
 *   signed in on that computer. No API key.
 * - "local": a model that runs on that computer through Ollama. No account.
 * All but "api" only exist when the app runs on the user's own computer.
 * "Automatic" tries them in this order.
 */
export const AI_ENGINES = ["claude-plan", "chatgpt-plan", "gemini-plan", "api", "local"] as const;
export type AiEngine = (typeof AI_ENGINES)[number];
/** The choice in Settings: one engine, or "auto" for the first one that is ready. */
export const ENGINE_CHOICES = ["auto", ...AI_ENGINES] as const;
export type EngineChoice = (typeof ENGINE_CHOICES)[number];

export const settingsSchema = z.object({
  /** User's own Claude API key (BYOK). Stored only in this browser. */
  apiKey: z.string().default(""),
  /** Access code for deployments that protect the server key. */
  accessCode: z.string().default(""),
  /** Claude model, for the API and for the Claude plan. */
  model: z.string().default(DEFAULT_AI_MODEL),
  engine: z.enum(ENGINE_CHOICES).catch("auto").default("auto"),
  /** Ollama model tag for the local engine; empty lets the server pick an installed one. */
  localModel: z.string().max(200).catch("").default(""),
  /** Codex model id for the ChatGPT plan; empty uses Codex's default. */
  gptModel: z.string().max(100).catch("").default(""),
  defaultDesignId: z.string().default(""),
  pageSize: z.enum(["A4", "Letter"]).default("A4"),
  defaultOptions: generationOptionsSchema.default(() => generationOptionsSchema.parse({})),
});
export type Settings = z.infer<typeof settingsSchema>;
