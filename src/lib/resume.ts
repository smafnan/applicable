/**
 * Small pure helpers for creating and reshaping CV data. No I/O, no AI.
 */
import {
  SECTION_KINDS,
  STANDARD_SECTION_TITLES,
  coverLetterSchema,
  masterProfileSchema,
  resumeDocSchema,
  type CoverLetter,
  type MasterProfile,
  type ResumeDoc,
  type SectionKey,
  type SectionKind,
} from "./types";

/** Short unique id, safe in the browser and on the server. */
export function newId(prefix = "id"): string {
  const rand =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID().replace(/-/g, "").slice(0, 12)
      : Math.random().toString(36).slice(2, 14);
  return `${prefix}_${rand}`;
}

export function emptyProfile(): MasterProfile {
  return masterProfileSchema.parse({});
}

export function emptyResume(): ResumeDoc {
  return resumeDocSchema.parse({});
}

export function emptyCoverLetter(): CoverLetter {
  return coverLetterSchema.parse({});
}

/** True when the profile has enough content to tailor a CV from. */
export function isProfileUsable(profile: MasterProfile | null | undefined): profile is MasterProfile {
  if (!profile) return false;
  return (
    profile.contact.fullName.trim().length > 0 &&
    (profile.experience.length > 0 || profile.education.length > 0 || profile.projects.length > 0)
  );
}

export function isCustomKey(key: SectionKey): key is `custom:${string}` {
  return key.startsWith("custom:");
}

export function customIdOf(key: SectionKey): string | null {
  return isCustomKey(key) ? key.slice("custom:".length) : null;
}

/** Does this section have anything to render? */
export function sectionHasContent(resume: ResumeDoc, key: SectionKey): boolean {
  const customId = customIdOf(key);
  if (customId) {
    const s = resume.custom.find((c) => c.id === customId);
    return !!s && s.items.length > 0;
  }
  switch (key as SectionKind) {
    case "summary":
      return resume.summary.trim().length > 0;
    case "experience":
      return resume.experience.length > 0;
    case "education":
      return resume.education.length > 0;
    case "skills":
      return resume.skills.some((g) => g.skills.length > 0);
    case "projects":
      return resume.projects.length > 0;
    case "certifications":
      return resume.certifications.length > 0;
    case "languages":
      return resume.languages.length > 0;
    default:
      return false;
  }
}

/** Sections to render, in order: the saved order, then any it misses; not hidden, non-empty. */
export function visibleSections(resume: ResumeDoc): SectionKey[] {
  const hidden = new Set<string>(resume.hiddenSections);
  const seen = new Set<string>();
  const out: SectionKey[] = [];
  // Sections the saved order does not mention yet (a custom section added
  // later, or a CV saved before the order listed every section) follow it, so
  // the preview, the exports and the score never silently leave one out.
  // Removing a section is done with hiddenSections, never by omission.
  for (const key of [...resume.sectionOrder, ...defaultSectionOrder(resume)]) {
    if (seen.has(key) || hidden.has(key)) continue;
    seen.add(key);
    if (sectionHasContent(resume, key)) out.push(key);
  }
  return out;
}

/**
 * Heading text for a section: per-document override, then (for custom
 * sections) the section's own title, then the ATS-standard default.
 * `designTitles` are the optional overrides carried by a design
 * (DesignSpec.content.sectionTitles), which rank below the document's own.
 */
export function sectionTitle(
  resume: ResumeDoc,
  key: SectionKey,
  designTitles: Record<string, string> = {},
): string {
  const override = resume.sectionTitles[key]?.trim();
  if (override) return override;
  const customId = customIdOf(key);
  if (customId) {
    return resume.custom.find((c) => c.id === customId)?.title || "Additional Information";
  }
  const fromDesign = designTitles[key]?.trim();
  if (fromDesign) return fromDesign;
  return STANDARD_SECTION_TITLES[key as SectionKind];
}

/** Default order: built-in kinds that have content, then custom sections. */
export function defaultSectionOrder(resume: Pick<ResumeDoc, "custom">): SectionKey[] {
  return [...SECTION_KINDS, ...resume.custom.map((c) => `custom:${c.id}` as SectionKey)];
}

/**
 * The master profile rendered as a CV with no tailoring. Used as the
 * "before" baseline for ATS scoring and as the starting point for tailoring.
 */
export function profileToResume(profile: MasterProfile): ResumeDoc {
  const base = resumeDocSchema.parse({
    contact: profile.contact,
    summary: profile.summary,
    experience: profile.experience,
    education: profile.education,
    skills: profile.skills,
    projects: profile.projects,
    certifications: profile.certifications,
    languages: profile.languages,
    custom: profile.custom,
  });
  return { ...structuredClone(base), sectionOrder: defaultSectionOrder(base) };
}

/** "Jane-Doe-Senior-Data-Analyst-Acme" — a clean, recruiter-friendly file name stem. */
export function documentFileStem(fullName: string, jobTitle: string, company = ""): string {
  const clean = (s: string) =>
    s
      .normalize("NFKD")
      .replace(/[̀-ͯ]/g, "")
      .replace(/[^A-Za-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "");
  return [fullName, jobTitle, company].map(clean).filter(Boolean).join("-").slice(0, 100) || "document";
}
