/**
 * Client-side orchestration of a drafting run: tailor the CV, then write the
 * cover letter against the tailored CV. Shared by the new-application wizard
 * and the workspace's "Regenerate".
 */
import { api, isAbort } from "@/lib/api-client";
import { ApiError, type ApiErrorBody } from "@/lib/api-types";
import type { DesignSpec } from "@/lib/design/spec";
import type { CoverLetter, GenerationOptions, IntegrityFlag, JobAnalysis, KeywordMatch, MasterProfile, ResumeDoc } from "@/lib/types";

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
  notes: string[];
  /**
   * Set when the CV was written but the cover letter failed. The CV is kept;
   * the letter can be tried again on its own.
   */
  letterError?: ApiErrorBody;
}

export const isLetterFlag = (flag: IntegrityFlag) => flag.location.toLowerCase().startsWith("cover letter");

export async function generateDocuments(args: GenerateArgs): Promise<GenerateResult> {
  const { profile, analysis, matches, options, design, parts, signal, onProgress } = args;
  const result: GenerateResult = { integrity: [], notes: [] };
  let resume = args.resume;

  if (parts.resume) {
    const hasConventions = design.content.sectionOrder.length > 0 || Object.keys(design.content.sectionTitles).length > 0;
    const tailored = await api.tailor(
      { profile, analysis, matches, options, designContent: hasConventions ? design.content : undefined },
      { signal, onProgress: (stage, message) => onProgress?.("tailor", stage, message) },
    );
    resume = tailored.resume;
    result.resume = tailored.resume;
    result.integrity.push(...tailored.integrity);
    result.notes = tailored.notes;
  }

  if (parts.letter && resume) {
    try {
      const letter = await api.coverLetter(
        { profile, analysis, matches, resume, options },
        { signal, onProgress: (stage, message) => onProgress?.("letter", stage, message) },
      );
      result.coverLetter = letter.coverLetter;
      result.integrity.push(...letter.integrity);
      result.notes = [...result.notes, ...(letter.notes ?? [])];
    } catch (err) {
      // Without a new CV there is nothing to keep; a cancelled run is not a failure.
      if (!result.resume || signal?.aborted || isAbort(err)) throw err;
      result.letterError =
        err instanceof ApiError ? { code: err.code, message: err.message } : { code: "internal", message: "Something went wrong. Please try again." };
    }
  }
  return result;
}

/** Merges fresh flags into an application's list, replacing the ones for the regenerated documents. */
export function mergeIntegrity(previous: IntegrityFlag[], fresh: IntegrityFlag[], parts: { resume: boolean; letter: boolean }): IntegrityFlag[] {
  const kept = previous.filter((f) => (isLetterFlag(f) ? !parts.letter : !parts.resume));
  return [...kept, ...fresh];
}
