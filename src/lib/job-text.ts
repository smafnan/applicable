import type { JobAnalysis } from "@/lib/types";

/**
 * What the posting says, rebuilt from its analysis. Used where the original
 * text is not at hand, so that facts about the employer are recognised as
 * coming from the posting rather than from the candidate.
 */
export function analysisText(analysis: JobAnalysis): string {
  return [
    analysis.title,
    analysis.company,
    analysis.summary,
    ...analysis.responsibilities,
    ...analysis.mustHaves,
    ...analysis.niceToHaves,
    analysis.companyAbout,
    ...analysis.companyValues,
    analysis.yearsExperience,
    analysis.education,
    analysis.hiringContact,
    ...analysis.keywords.map((k) => k.evidence),
  ]
    .filter((x): x is string => typeof x === "string" && x.trim().length > 0)
    .join("\n");
}
