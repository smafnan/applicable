import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api-types";
import { PRESET_DESIGNS } from "@/lib/design/presets";
import { emptyCoverLetter, emptyProfile, profileToResume } from "@/lib/resume";
import { checkCoverLetterIntegrity, checkIntegrity } from "@/lib/ats";
import { applicationSchema, generationOptionsSchema, integrityFlagSchema, jobAnalysisSchema, type IntegrityFlag, type MasterProfile } from "@/lib/types";

const tailor = vi.fn();
const coverLetter = vi.fn();
vi.mock("@/lib/api-client", () => ({
  api: { tailor: (...args: unknown[]) => tailor(...args), coverLetter: (...args: unknown[]) => coverLetter(...args) },
  isAbort: (err: unknown) => err instanceof Error && err.name === "AbortError",
}));

const { applyRegenerated, generateDocuments, isLetterFlag, mergeIntegrity, withOptions } = await import("./generate");

const profile = { ...emptyProfile(), contact: { ...emptyProfile().contact, fullName: "Sam Rivera" } };
const resume = profileToResume(profile);
const base = {
  profile,
  analysis: jobAnalysisSchema.parse({ title: "Analyst", company: "Northwind" }),
  matches: [],
  options: generationOptionsSchema.parse({}),
  design: PRESET_DESIGNS[0],
};

describe("generateDocuments", () => {
  beforeEach(() => {
    tailor.mockReset();
    coverLetter.mockReset();
  });

  it("keeps the tailored CV when the cover letter fails", async () => {
    tailor.mockResolvedValue({ resume, integrity: [], notes: ["Kept to the facts."] });
    coverLetter.mockRejectedValue(new ApiError("rate_limited", "The Claude API rate limit was reached."));
    const res = await generateDocuments({ ...base, parts: { resume: true, letter: true } });
    expect(res.resume).toBe(resume);
    expect(res.coverLetter).toBeUndefined();
    expect(res.letterError).toEqual({ code: "rate_limited", message: "The Claude API rate limit was reached." });
    expect(res.notes).toEqual(["Kept to the facts."]);
  });

  it("still fails when only the letter was asked for", async () => {
    coverLetter.mockRejectedValue(new ApiError("refused", "The AI declined this request."));
    await expect(generateDocuments({ ...base, resume, parts: { resume: false, letter: true } })).rejects.toMatchObject({ code: "refused" });
  });

  it("does not swallow a cancellation", async () => {
    tailor.mockResolvedValue({ resume, integrity: [], notes: [] });
    const abort = Object.assign(new Error("aborted"), { name: "AbortError" });
    coverLetter.mockRejectedValue(abort);
    await expect(generateDocuments({ ...base, parts: { resume: true, letter: true } })).rejects.toBe(abort);
  });

  it("keeps the CV's notes for the CV, and records whether each AI fact-check finished", async () => {
    tailor.mockResolvedValue({ resume, integrity: [], notes: ["a"], audit: "complete" });
    coverLetter.mockResolvedValue({ coverLetter: emptyCoverLetter(), integrity: [], notes: ["b"], audit: "incomplete" });
    const res = await generateDocuments({ ...base, parts: { resume: true, letter: true } });
    expect(res.notes).toEqual(["a"]);
    expect(res.aiCheck).toEqual({ resume: "complete", letter: "incomplete" });
  });
});

describe("applyRegenerated", () => {
  const letter = { ...emptyCoverLetter(), paragraphs: ["First draft."] };
  const app = applicationSchema.parse({ id: "app_1", createdAt: "t", updatedAt: "t", job: {}, analysis: {}, resume, coverLetter: letter, notes: "old" });
  const newResume = { ...resume, summary: "Rewritten." };
  const newLetter = { ...letter, paragraphs: ["Rewritten."] };
  const cvFlag = integrityFlagSchema.parse({ id: "f1", severity: "medium", type: "unverified_metric", location: "Summary", text: "40%" });
  const letterFlag = integrityFlagSchema.parse({ id: "f2", severity: "medium", type: "unverified_metric", location: "Cover letter › paragraph 1", text: "40%" });
  const options = generationOptionsSchema.parse({ tone: "warm" });
  const start = { resume: app.resume, coverLetter: app.coverLetter };

  it("replaces the documents that were not changed while the run was going", () => {
    const { app: next, kept } = applyRegenerated(app, { resume: newResume, coverLetter: newLetter, integrity: [cvFlag, letterFlag], notes: ["n"], aiCheck: {} }, start, options);
    expect(kept).toEqual([]);
    expect(next.resume).toBe(newResume);
    expect(next.coverLetter).toBe(newLetter);
    expect(next.integrity).toEqual([cvFlag, letterFlag]);
    expect(next.options).toBe(options);
    expect(next.notes).toBe("n");
  });

  it("keeps a CV that was edited meanwhile instead of overwriting it", () => {
    const edited = { ...app, resume: { ...app.resume, summary: "Typed by the user while it ran." } };
    const { app: next, kept } = applyRegenerated(edited, { resume: newResume, coverLetter: newLetter, integrity: [cvFlag, letterFlag], notes: ["n"], aiCheck: {} }, start, options);
    expect(kept).toEqual(["resume"]);
    expect(next.resume.summary).toBe("Typed by the user while it ran.");
    expect(next.coverLetter).toBe(newLetter); // the letter was not touched, so it is replaced
    expect(next.integrity).toEqual([letterFlag]);
  });

  it("treats an equal copy (e.g. reloaded from another tab) as unchanged", () => {
    const copy = { ...app, resume: structuredClone(app.resume) };
    const { kept } = applyRegenerated(copy, { resume: newResume, integrity: [], notes: [], aiCheck: {} }, start, options);
    expect(kept).toEqual([]);
  });

  it("applies no draft when every regenerated document was edited, but keeps the chosen options", () => {
    const edited = { ...app, coverLetter: { ...letter, paragraphs: ["Mine."] } };
    const res = applyRegenerated(edited, { coverLetter: newLetter, integrity: [letterFlag], notes: ["n"], aiCheck: {} }, start, options);
    expect(res).toEqual({ app: { ...edited, options }, kept: ["letter"] });
    expect(res.app.coverLetter).toBe(edited.coverLetter);
    expect(res.app.integrity).toBe(edited.integrity);
    expect(res.app.notes).toBe("old");
  });

  it("leaves the CV's notes alone when only the letter is rewritten, and records each document's AI check", () => {
    const checked = { ...app, aiCheck: { resume: "complete" as const } };
    const { app: next } = applyRegenerated(checked, { coverLetter: newLetter, integrity: [], notes: [], aiCheck: { letter: "incomplete" } }, start, options);
    expect(next.notes).toBe("old");
    expect(next.aiCheck).toEqual({ resume: "complete", letter: "incomplete" });
    const both = applyRegenerated(checked, { resume: newResume, coverLetter: newLetter, integrity: [], notes: [], aiCheck: { resume: "incomplete", letter: "complete" } }, start, options);
    expect(both.app.notes).toBe("");
    expect(both.app.aiCheck).toEqual({ resume: "incomplete", letter: "complete" });
  });

  it("returns the application itself when nothing was applied and the options are the same", () => {
    const edited = { ...app, coverLetter: { ...letter, paragraphs: ["Mine."] } };
    const res = applyRegenerated(edited, { coverLetter: newLetter, integrity: [letterFlag], notes: [], aiCheck: {} }, start, structuredClone(edited.options));
    expect(res.app).toBe(edited);
  });
});

describe("withOptions", () => {
  const app = applicationSchema.parse({ id: "app_1", createdAt: "t", updatedAt: "t", job: {}, analysis: {}, resume });

  it("saves the options of a run that produced nothing (it failed), and nothing else", () => {
    const options = generationOptionsSchema.parse({ tone: "warm", coverLength: "short" });
    expect(withOptions(app, options)).toEqual({ ...app, options });
  });

  it("leaves the application as it is when the options did not change", () => {
    expect(withOptions(app, structuredClone(app.options))).toBe(app);
  });
});

/* ------------------------------------------------------------------ */
/* Follow-up 14: a CV section called "Cover letter" stays with the CV   */
/* ------------------------------------------------------------------ */

describe("which document a flag is about", () => {
  /** A profile whose CV has custom sections whose titles start with "Cover letter". */
  function withSections(): MasterProfile {
    const p = emptyProfile();
    p.contact = { ...p.contact, fullName: "Sam Rivera" };
    p.custom = [
      { id: "sec_1", title: "Cover letter", items: [{ id: "item_1", heading: "Highlights", subheading: "", date: "", bullets: ["Grew sign-ups by 30%."] }] },
      { id: "sec_2", title: "Cover Letter Highlights", items: [{ id: "item_2", heading: "Award", subheading: "", date: "", bullets: ["Won 4 design awards."] }] },
    ];
    return p;
  }
  const p = withSections();
  const cv = profileToResume(p);
  // Facts the profile does not have: both sections now claim a figure.
  cv.custom[0].items[0].bullets = ["Grew sign-ups by 45%."];
  cv.custom[1].items[0].bullets = ["Won 9 design awards."];
  const letterDoc = { ...emptyCoverLetter(), paragraphs: ["Opening.", "I grew sign-ups by 45%."] };
  /** A flag as stored before flags recorded their document: no `doc`. */
  const stored = (location: string, text: string, extra: Partial<IntegrityFlag> = {}) =>
    integrityFlagSchema.parse({ id: `flag_${location}`, severity: "high", type: "unverified_metric", location, text, source: "ai", ...extra });

  it("files the CV's flags in a section titled “Cover letter” with the CV, and the letter's with the letter", () => {
    const cvFlags = checkIntegrity(cv, p, { currentYear: 2026 });
    expect(cvFlags.map((f) => f.location)).toEqual(["Cover letter › Highlights › bullet 1", "Cover Letter Highlights › Award › bullet 1"]);
    expect(cvFlags.map((f) => isLetterFlag(f))).toEqual([false, false]);
    const letterFlags = checkCoverLetterIntegrity(letterDoc, p, { currentYear: 2026 });
    expect(letterFlags.map((f) => f.location)).toEqual(["Cover letter › paragraph 2"]);
    expect(letterFlags.map((f) => isLetterFlag(f))).toEqual([true]);
  });

  it("keeps the document through a dismissal and a save", () => {
    const [flag] = checkIntegrity(cv, p, { currentYear: 2026 });
    const saved = applicationSchema.parse({ id: "app_1", createdAt: "t", updatedAt: "t", job: {}, analysis: {}, resume: cv, integrity: [{ ...flag, dismissed: true }] });
    expect(saved.integrity[0].doc).toBe("resume");
    expect(isLetterFlag(saved.integrity[0])).toBe(false);
  });

  it("still files old stored letter flags with the letter", () => {
    const old = stored("Cover letter › paragraph 2", "45%");
    expect(old.doc).toBeUndefined();
    expect(isLetterFlag(old)).toBe(true);
    expect(isLetterFlag(old, cv)).toBe(true);
    expect(isLetterFlag(stored("Cover letter", "45%"), cv)).toBe(true);
    expect(isLetterFlag(stored("Summary", "45%"), cv)).toBe(false);
  });

  it("files old stored flags of a CV section called “Cover letter…” with the CV when the CV is known", () => {
    expect(isLetterFlag(stored("Cover letter › Highlights › bullet 1", "45%"), cv)).toBe(false);
    expect(isLetterFlag(stored("cover letter  ›  highlights", "45%"), cv)).toBe(false);
    expect(isLetterFlag(stored("Cover Letter Highlights › Award › bullet 1", "9"), cv)).toBe(false);
  });

  it("files an old flag with the CV only when it names a whole item of the CV's section", () => {
    const q = emptyProfile();
    q.custom = [{ id: "sec_1", title: "Cover letter", items: [{ id: "item_1", heading: "Paragraph 1", subheading: "Acme", date: "2021", bullets: ["Led the launch."] }] }];
    const own = profileToResume(q);
    // The letter's paragraph 12 is not the CV's item "Paragraph 1".
    expect(isLetterFlag(stored("Cover letter › paragraph 12", "45%"), own)).toBe(true);
    expect(isLetterFlag(stored("Cover letter › paragraph 1", "45%"), own)).toBe(false);
    expect(isLetterFlag(stored("Cover letter › Paragraph 1 › bullet 1", "45%"), own)).toBe(false);
    // The audit was shown items with their details, and may have written another separator.
    expect(isLetterFlag(stored("Cover letter › Paragraph 1 (Acme, 2021)", "45%"), own)).toBe(false);
    expect(isLetterFlag(stored("Cover letter > Paragraph 1 > bullet 1", "45%"), own)).toBe(false);
  });

  it("goes by the recorded document whatever the location says", () => {
    expect(isLetterFlag(stored("Cover letter › paragraph 2", "45%", { doc: "resume" }))).toBe(false);
    expect(isLetterFlag(stored("Paragraph 2", "45%", { doc: "letter" }))).toBe(true);
    // A value it does not know is dropped, not the flag.
    const odd = integrityFlagSchema.parse({ ...stored("Cover letter › paragraph 2", "45%"), doc: "cv" });
    expect(odd.doc).toBeUndefined();
    expect(isLetterFlag(odd)).toBe(true);
  });

  it("keeps the CV's flags when only the letter is regenerated, and the letter's when only the CV is", () => {
    const cvFlag = checkIntegrity(cv, p, { currentYear: 2026 })[0];
    const oldCvFlag = stored("Cover letter › Highlights › bullet 1", "45%");
    const letterFlag = checkCoverLetterIntegrity(letterDoc, p, { currentYear: 2026 })[0];
    const oldLetterFlag = stored("Cover letter › paragraph 1", "30%");
    const previous = [cvFlag, oldCvFlag, letterFlag, oldLetterFlag];
    expect(mergeIntegrity(previous, [], { resume: false, letter: true }, cv)).toEqual([cvFlag, oldCvFlag]);
    expect(mergeIntegrity(previous, [], { resume: true, letter: false }, cv)).toEqual([letterFlag, oldLetterFlag]);
  });

  it("records which call found each flag, so a regenerated letter keeps the CV's flags", async () => {
    tailor.mockReset();
    coverLetter.mockReset();
    // Flags as an older server sent them: no document, and a CV location that starts with "Cover letter".
    const fromCv = { ...stored("Cover letter › Highlights › bullet 1", "45%"), source: "ai" as const };
    const fromLetter = { ...stored("Cover letter › paragraph 2", "45%"), source: "ai" as const };
    tailor.mockResolvedValue({ resume: cv, integrity: [fromCv], notes: [] });
    coverLetter.mockResolvedValue({ coverLetter: letterDoc, integrity: [fromLetter], notes: [] });
    const res = await generateDocuments({ ...base, profile: p, parts: { resume: true, letter: true } });
    expect(res.integrity.map((f) => [f.location, f.doc])).toEqual([
      ["Cover letter › Highlights › bullet 1", "resume"],
      ["Cover letter › paragraph 2", "letter"],
    ]);
    const app = applicationSchema.parse({ id: "app_1", createdAt: "t", updatedAt: "t", job: {}, analysis: {}, resume: cv, coverLetter: letterDoc });
    const start = { resume: app.resume, coverLetter: app.coverLetter };
    const { app: next } = applyRegenerated(app, res, start, base.options);
    // Only the letter is regenerated next: the CV's flag stays.
    const again = applyRegenerated(next, { coverLetter: { ...letterDoc, paragraphs: ["New."] }, integrity: [], notes: [], aiCheck: {} }, { resume: next.resume, coverLetter: next.coverLetter }, base.options);
    expect(again.app.integrity.map((f) => f.location)).toEqual(["Cover letter › Highlights › bullet 1"]);
  });
});
