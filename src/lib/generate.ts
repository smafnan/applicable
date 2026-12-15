/**
 * Client-side orchestration of a drafting run: tailor the CV, then write the
 * cover letter against the tailored CV. Shared by the new-application wizard
 * and the workspace's "Regenerate".
 */
import type { AiCheck } from "@/lib/ai-check";
import { api, isAbort } from "@/lib/api-client";
import { ApiError, type ApiErrorBody } from "@/lib/api-types";
import { resumeLocations } from "@/lib/ats/locations";
import type { DesignSpec } from "@/lib/design/spec";
import { sameValue } from "@/lib/store";
import type { Application, CoverLetter, GenerationOptions, IntegrityFlag, JobAnalysis, KeywordMatch, MasterProfile, ResumeDoc } from "@/lib/types";

export type GenerateStep = "tailor" | "letter";

export interface GenerateArgs {
  profile: MasterProfile;
  analysis: JobAnalysis;
  matches: KeywordMatch[];
  options: GenerationOptions;
  design: DesignSpec;
  /** Which documents to write. The letter is written against `resume` when the CV is not regenerated. */
  parts: { resume: boolean; letter: boolean };
  resume?: ResumeDoc;
  signal?: AbortSignal;
  onProgress?: (step: GenerateStep, stage: string, message: string) => void;
}

export interface GenerateResult {
  resume?: ResumeDoc;
  coverLetter?: CoverLetter;
  /** Flags for the documents that were (re)written. */
  integrity: IntegrityFlag[];
  /** Notes about the CV (what was tailored, and why); set only when the CV was written. */
  notes: string[];
  /** Whether the AI fact-check finished, for each document that was written. */
  aiCheck: AiCheck;
  /**
   * Set when the CV was written but the cover letter failed. The CV is kept;
   * the letter can be tried again on its own.
   */
  letterError?: ApiErrorBody;
}

/** A location compared loosely: case, spacing and the separator (the AI audit may write ">" for "›") do not matter. */
const loose = (s: string) => s.replace(/\s*(?:›|»|>|\||:)\s*/g, " › ").replace(/\s+/g, " ").trim().toLowerCase();

/** Whether `location` is the place `place` or a part of it: "… › Paragraph 1 › bullet 2" is, "… › paragraph 12" is not. */
const within = (location: string, place: string) => location.startsWith(place) && !/[\p{L}\p{N}]/u.test(location.charAt(place.length));

/**
 * Whether a flag is about the cover letter rather than the CV. A flag records
 * the document it was found in (`doc`): its location cannot tell, since a CV
 * section may be called "Cover letter" too ("Cover letter › Highlights ›
 * bullet 1"). A flag stored before that was recorded is filed by its
 * location: the letter's start with "Cover letter" ("Cover letter ›
 * paragraph 2"). Given the CV it was about, one that names an item of the
 * CV's own custom sections stays with the CV.
 */
export function isLetterFlag(flag: IntegrityFlag, resume?: ResumeDoc): boolean {
  if (flag.doc) return flag.doc === "letter";
  const location = loose(flag.location);
  if (!location.startsWith("cover letter")) return false;
  return !resume || !resumeLocations(resume).custom.some((items) => items.some((item) => within(location, loose(item))));
}

/** The flags with the document they were found in recorded. */
const about = (doc: "resume" | "letter", flags: IntegrityFlag[]): IntegrityFlag[] => flags.map((f) => (f.doc === doc ? f : { ...f, doc }));

export async function generateDocuments(args: GenerateArgs): Promise<GenerateResult> {
  const { profile, analysis, matches, options, design, parts, signal, onProgress } = args;
  const result: GenerateResult = { integrity: [], notes: [], aiCheck: {} };
  let resume = args.resume;

  if (parts.resume) {
    const hasConventions = design.content.sectionOrder.length > 0 || Object.keys(design.content.sectionTitles).length > 0;
    const tailored = await api.tailor(
      { profile, analysis, matches, options, designContent: hasConventions ? design.content : undefined },
      { signal, onProgress: (stage, message) => onProgress?.("tailor", stage, message) },
    );
    resume = tailored.resume;
    result.resume = tailored.resume;
    result.integrity.push(...about("resume", tailored.integrity));
    result.notes = tailored.notes;
    result.aiCheck.resume = tailored.audit;
  }

  if (parts.letter && resume) {
    try {
      const letter = await api.coverLetter(
        { profile, analysis, matches, resume, options },
        { signal, onProgress: (stage, message) => onProgress?.("letter", stage, message) },
      );
      result.coverLetter = letter.coverLetter;
      result.integrity.push(...about("letter", letter.integrity));
      // The letter's own state is shown with the letter; its notes do not go with the CV's.
      result.aiCheck.letter = letter.audit;
    } catch (err) {
      // Without a new CV there is nothing to keep; a cancelled run is not a failure.
      if (!result.resume || signal?.aborted || isAbort(err)) throw err;
      result.letterError =
        err instanceof ApiError ? { code: err.code, message: err.message } : { code: "internal", message: "Something went wrong. Please try again." };
    }
  }
  return result;
}

/**
 * Merges fresh flags into an application's list, replacing the ones for the
 * regenerated documents. `resume` is the CV the previous flags were about.
 */
export function mergeIntegrity(previous: IntegrityFlag[], fresh: IntegrityFlag[], parts: { resume: boolean; letter: boolean }, resume?: ResumeDoc): IntegrityFlag[] {
  const kept = previous.filter((f) => (isLetterFlag(f, resume) ? !parts.letter : !parts.resume));
  return [...kept, ...fresh];
}

/**
 * The application with the options chosen for a run saved, and nothing else
 * changed. For a run that wrote nothing (it failed, or every draft was kept
 * out), so "Regenerate" opens with the same choices next time.
 */
export function withOptions(app: Application, options: GenerationOptions): Application {
  return sameValue(app.options, options) ? app : { ...app, options };
}

export interface RegenerateStart {
  /** The CV and letter as they were when the run started. */
  resume: ResumeDoc;
  coverLetter: CoverLetter | null;
}

/**
 * Puts a "Regenerate" result into the application. A document is replaced
 * only if it is still the one the run started from. If it was changed while
 * the run was going (the workspace blocks editing, but another tab may not),
 * that version is kept and listed in `kept`, so no edit is lost silently.
 */
export function applyRegenerated(
  app: Application,
  result: GenerateResult,
  start: RegenerateStart,
  options: GenerationOptions,
): { app: Application; kept: Array<"resume" | "letter"> } {
  const unchanged = <T,>(now: T, then: T) => now === then || sameValue(now, then);
  const resume = !!result.resume && unchanged(app.resume, start.resume);
  const letter = !!result.coverLetter && unchanged(app.coverLetter, start.coverLetter);
  const kept: Array<"resume" | "letter"> = [];
  if (result.resume && !resume) kept.push("resume");
  if (result.coverLetter && !letter) kept.push("letter");
  // No draft is applied, but the options chosen for the run are still saved.
  if (!resume && !letter) return { app: withOptions(app, options), kept };
  const fresh = result.integrity.filter((f) => (isLetterFlag(f, result.resume ?? app.resume) ? letter : resume));
  return {
    app: {
      ...app,
      options,
      resume: resume && result.resume ? result.resume : app.resume,
      coverLetter: letter && result.coverLetter ? result.coverLetter : app.coverLetter,
      integrity: mergeIntegrity(app.integrity, fresh, { resume, letter }, app.resume),
      // The notes are about the CV: a new letter alone leaves them as they are.
      notes: resume ? result.notes.join("\n") : app.notes,
      aiCheck: {
        ...app.aiCheck,
        ...(resume ? { resume: result.aiCheck.resume } : {}),
        ...(letter ? { letter: result.aiCheck.letter } : {}),
      },
    },
    kept,
  };
}
