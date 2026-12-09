import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api-types";
import { PRESET_DESIGNS } from "@/lib/design/presets";
import { emptyCoverLetter, emptyProfile, profileToResume } from "@/lib/resume";
import { applicationSchema, generationOptionsSchema, integrityFlagSchema, jobAnalysisSchema } from "@/lib/types";

const tailor = vi.fn();
const coverLetter = vi.fn();
vi.mock("@/lib/api-client", () => ({
  api: { tailor: (...args: unknown[]) => tailor(...args), coverLetter: (...args: unknown[]) => coverLetter(...args) },
  isAbort: (err: unknown) => err instanceof Error && err.name === "AbortError",
}));

const { applyRegenerated, generateDocuments } = await import("./generate");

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

  it("adds the letter's notes", async () => {
    tailor.mockResolvedValue({ resume, integrity: [], notes: ["a"] });
    coverLetter.mockResolvedValue({ coverLetter: emptyCoverLetter(), integrity: [], notes: ["b"] });
    const res = await generateDocuments({ ...base, parts: { resume: true, letter: true } });
    expect(res.notes).toEqual(["a", "b"]);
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
    const { app: next, kept } = applyRegenerated(app, { resume: newResume, coverLetter: newLetter, integrity: [cvFlag, letterFlag], notes: ["n"] }, start, options);
    expect(kept).toEqual([]);
    expect(next.resume).toBe(newResume);
    expect(next.coverLetter).toBe(newLetter);
    expect(next.integrity).toEqual([cvFlag, letterFlag]);
    expect(next.options).toBe(options);
    expect(next.notes).toBe("n");
  });

  it("keeps a CV that was edited meanwhile instead of overwriting it", () => {
    const edited = { ...app, resume: { ...app.resume, summary: "Typed by the user while it ran." } };
    const { app: next, kept } = applyRegenerated(edited, { resume: newResume, coverLetter: newLetter, integrity: [cvFlag, letterFlag], notes: ["n"] }, start, options);
    expect(kept).toEqual(["resume"]);
    expect(next.resume.summary).toBe("Typed by the user while it ran.");
    expect(next.coverLetter).toBe(newLetter); // the letter was not touched, so it is replaced
    expect(next.integrity).toEqual([letterFlag]);
  });

  it("treats an equal copy (e.g. reloaded from another tab) as unchanged", () => {
    const copy = { ...app, resume: structuredClone(app.resume) };
    const { kept } = applyRegenerated(copy, { resume: newResume, integrity: [], notes: [] }, start, options);
    expect(kept).toEqual([]);
  });

  it("changes nothing when every regenerated document was edited", () => {
    const edited = { ...app, coverLetter: { ...letter, paragraphs: ["Mine."] } };
    const res = applyRegenerated(edited, { coverLetter: newLetter, integrity: [letterFlag], notes: [] }, start, options);
    expect(res).toEqual({ app: edited, kept: ["letter"] });
    expect(res.app).toBe(edited);
  });
});
