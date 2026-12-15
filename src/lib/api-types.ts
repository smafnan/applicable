/**
 * Wire contract between the dashboard (browser) and the API routes.
 *
 * AI routes answer with newline-delimited JSON (one StreamEvent per line) so
 * long generations keep the connection alive and the UI can show progress.
 * `/api/status` and `/api/job/fetch` answer with plain JSON.
 */
import type {
  AuditState,
  CoverLetter,
  GenerationOptions,
  IntegrityFlag,
  JobAnalysis,
  KeywordMatch,
  MasterProfile,
  ResumeDoc,
} from "./types";
import type { DesignSpec } from "./design/spec";

/* ---------------- request headers ---------------- */

/** User's own Claude API key (BYOK); overrides the server key when present. */
export const HEADER_API_KEY = "x-anthropic-key";
/** Access code for deployments that set APP_ACCESS_CODE. */
export const HEADER_ACCESS_CODE = "x-access-code";
/** Model id (must be one of AI_MODELS). */
export const HEADER_MODEL = "x-ai-model";
/** Engine choice (one of ENGINE_CHOICES); "auto" when absent. */
export const HEADER_ENGINE = "x-ai-engine";
/** Ollama model tag for the local engine; it must be installed. */
export const HEADER_LOCAL_MODEL = "x-ai-local-model";
/** Codex model id for the ChatGPT plan engine; it must be in Codex's own list. */
export const HEADER_GPT_MODEL = "x-ai-gpt-model";

/* ---------------- errors + stream events ---------------- */

export type ApiErrorCode =
  | "no_api_key" // no engine is set up: no plan or Google account signed in, no key, no local model
  | "engine_unavailable" // the chosen engine cannot run: not installed, signed out, not running, or not on this server
  | "invalid_api_key"
  | "access_denied" // missing/wrong access code
  | "rate_limited"
  | "overloaded"
  | "bad_request" // invalid input from the client
  | "refused" // the model declined the request
  | "truncated" // the model ran out of output room
  | "fetch_failed" // could not retrieve the job posting URL
  | "unsupported_file"
  | "too_large"
  | "timeout"
  | "internal";

export interface ApiErrorBody {
  code: ApiErrorCode;
  /** Safe to show to the user. */
  message: string;
}

export type StreamEvent<T> =
  | { type: "progress"; stage: string; message: string }
  | { type: "result"; data: T }
  | ({ type: "error" } & ApiErrorBody);

/** Error thrown by the browser API client. */
export class ApiError extends Error {
  code: ApiErrorCode;
  constructor(code: ApiErrorCode, message: string) {
    super(message);
    this.name = "ApiError";
    this.code = code;
  }
}

/* ---------------- GET /api/status ---------------- */

export interface LocalModelInfo {
  /** Ollama tag, e.g. "qwen3:14b". */
  name: string;
  sizeBytes: number;
  /** e.g. "8.3B"; empty when Ollama does not say. */
  parameters: string;
  /** The model can read images (design samples). */
  vision: boolean;
}

/** How much of the Claude plan's allowance is used, as last reported by Claude Code. */
export interface PlanUsage {
  /** Share of the 5-hour window used, 0 to 1. */
  session: number | null;
  /** Share of the weekly window used, 0 to 1. */
  week: number | null;
  /** When the 5-hour window resets (ms since 1970). */
  sessionResetsAt: number | null;
}

/** A model the signed-in ChatGPT plan offers through Codex. */
export interface GptModelInfo {
  /** Codex's id, e.g. "gpt-6.2-sol". */
  id: string;
  /** e.g. "GPT-6.2-Sol". */
  name: string;
}

/** The engines that run on the computer the app runs on. */
export interface LocalEnginesStatus {
  claudePlan: {
    /** Claude Code is installed on this computer. */
    installed: boolean;
    signedIn: boolean;
    /** e.g. "max" or "pro"; null when unknown. */
    plan: string | null;
    usage: PlanUsage | null;
  };
  chatgptPlan: {
    /** Codex is installed on this computer. */
    installed: boolean;
    /** Signed in with a ChatGPT account (an API-key login does not count). */
    signedIn: boolean;
    /** The models the plan offers, most recommended first. */
    models: GptModelInfo[];
  };
  geminiPlan: {
    /** Google's Gemini program is installed on this computer. */
    installed: boolean;
    /** Set to sign in with Google, with an account signed in (an API key does not count). */
    signedIn: boolean;
  };
  ollama: {
    running: boolean;
    models: LocalModelInfo[];
    /** The model used when Settings names none. */
    defaultModel: string | null;
  };
}

/* ---------------- POST /api/engines/sign-in ---------------- */

/** The engines whose own sign-in the app can open on this computer. */
export const SIGN_IN_ENGINES = ["claude-plan", "chatgpt-plan", "gemini-plan"] as const;
export type SignInEngine = (typeof SIGN_IN_ENGINES)[number];

export interface SignInResponse {
  /** A terminal window with the program's own sign-in was opened. */
  opened: boolean;
  /** The command to run by hand when no window could be opened. */
  command: string;
}

export interface StatusResponse {
  /** The server has its own Claude API key configured. */
  serverKey: boolean;
  /** The server key is protected by an access code. */
  accessCodeRequired: boolean;
  defaultModel: string;
  /** Present only when the app runs on the user's own computer. */
  local?: LocalEnginesStatus;
}

/* ---------------- POST /api/job/fetch (JSON) ---------------- */

export interface JobFetchRequest {
  url: string;
}
export interface JobFetchResponse {
  /** Clean job description text. */
  text: string;
  title: string;
  company: string;
  location: string;
  /** How the text was obtained. */
  source: "json-ld" | "readability" | "text";
  finalUrl: string;
  /** e.g. "This page needs a login — paste the description instead." */
  warnings: string[];
}

/* ---------------- POST /api/job/analyze (stream) ---------------- */

export interface JobAnalyzeRequest {
  text: string;
  url?: string;
}
export type JobAnalyzeResponse = JobAnalysis;

/* ---------------- POST /api/profile/parse (stream) ----------------
 * Body: multipart/form-data with a "file" field (PDF, DOCX, TXT, MD)
 *       or application/json { text }.
 */
export interface ProfileParseTextRequest {
  text: string;
}
export interface ProfileParseResponse {
  profile: MasterProfile;
  /** Things the user should double-check after the import. */
  warnings: string[];
}

/* ---------------- POST /api/match (stream) ---------------- */

export interface MatchRequest {
  profile: MasterProfile;
  analysis: JobAnalysis;
}
export interface MatchResponse {
  matches: KeywordMatch[];
}

/* ---------------- POST /api/tailor (stream) ---------------- */

export interface TailorRequest {
  profile: MasterProfile;
  analysis: JobAnalysis;
  matches: KeywordMatch[];
  options: GenerationOptions;
  /** Content conventions of the chosen design (DesignSpec.content), optional. */
  designContent?: DesignSpec["content"];
}
export interface TailorResponse {
  resume: ResumeDoc;
  /** Truthfulness flags for the CV: each has doc "resume". */
  integrity: IntegrityFlag[];
  /** Short notes on what was emphasised/changed and why. */
  notes: string[];
  /** Whether the AI fact-check of the returned CV finished; "incomplete" means only the rule checks ran. */
  audit: AuditState;
}

/* ---------------- POST /api/cover-letter (stream) ---------------- */

export interface CoverLetterRequest {
  profile: MasterProfile;
  analysis: JobAnalysis;
  matches: KeywordMatch[];
  resume: ResumeDoc;
  options: GenerationOptions;
}
export interface CoverLetterResponse {
  coverLetter: CoverLetter;
  /** Truthfulness flags for the letter: each has doc "letter", and its location starts with "Cover letter". */
  integrity: IntegrityFlag[];
  /** Notes for the candidate, e.g. that the AI fact-check did not finish. */
  notes?: string[];
  /** Whether the AI fact-check of the returned letter finished; "incomplete" means only the rule checks ran. */
  audit: AuditState;
}

/* ---------------- POST /api/design/analyze (stream) ----------------
 * Body: multipart/form-data with a "file" field (PDF, PNG, JPG, WEBP):
 * a sample CV whose look should be reproduced.
 */
export interface DesignAnalyzeResponse {
  design: DesignSpec;
  /** What the analyser saw and how it mapped it, for the user to review. */
  observations: string[];
}

/* ---------------- POST /api/rewrite (stream) ---------------- */

export interface RewriteRequest {
  /** The text to improve. */
  text: string;
  kind: "bullet" | "summary" | "paragraph" | "headline";
  /** e.g. "make it more concise", "work in the keyword 'forecasting'". */
  instruction: string;
  /** Target job, so rewrites stay on-keyword. */
  jobTitle: string;
  keywords: string[];
  /**
   * The facts the rewrite must stay within: the relevant part of the master
   * profile (e.g. the original role with its bullets) as plain text.
   */
  factsContext: string;
  language?: string;
}
export interface RewriteResponse {
  /** 2–3 alternative rewrites, best first. */
  options: string[];
}
