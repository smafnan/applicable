import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api-types";
import { PRESET_DESIGNS } from "@/lib/design/presets";
import { emptyCoverLetter, emptyProfile, profileToResume } from "@/lib/resume";
import { generationOptionsSchema, jobAnalysisSchema } from "@/lib/types";

const tailor = vi.fn();
const coverLetter = vi.fn();
vi.mock("@/lib/api-client", () => ({
  api: { tailor: (...args: unknown[]) => tailor(...args), coverLetter: (...args: unknown[]) => coverLetter(...args) },
  isAbort: (err: unknown) => err instanceof Error && err.name === "AbortError",
}));

const { generateDocuments } = await import("./generate");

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
