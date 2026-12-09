import { describe, expect, it } from "vitest";
import { resumeToPlainText } from "@/lib/ats";
import { emptyProfile, profileToResume, visibleSections } from "@/lib/resume";
import type { CustomSection, ResumeDoc } from "@/lib/types";
import { fullSectionOrder, syncCustomSections, withFullSectionOrder } from "./section-order";

const profile = {
  ...emptyProfile(),
  contact: { ...emptyProfile().contact, fullName: "Sam Rivera" },
  summary: "Analyst.",
  experience: [{ id: "exp_1", title: "Analyst", company: "Northwind", location: "", startDate: "2020", endDate: "Present", description: "", bullets: ["Built reports."] }],
};
const awards: CustomSection = { id: "custom_x", title: "Awards", items: [{ id: "ci_1", heading: "Analyst of the Year", subheading: "", date: "2024", bullets: [] }] };

/** What the workspace does with every editor change. */
const edit = (resume: ResumeDoc, fn: (r: ResumeDoc) => ResumeDoc) => syncCustomSections(resume, fn(resume));

describe("custom sections in a tailored CV", () => {
  it("shows a custom section added in the workspace in every output", () => {
    let resume = profileToResume(profile);
    // "Add a custom section", then fill it in, as ContentEditor does.
    resume = edit(resume, (r) => ({ ...r, custom: [...r.custom, { id: awards.id, title: "", items: [] }] }));
    resume = edit(resume, (r) => ({ ...r, custom: r.custom.map((s) => (s.id === awards.id ? awards : s)) }));
    expect(visibleSections(resume)).toContain("custom:custom_x");
    expect(resumeToPlainText(resume)).toContain("Analyst of the Year");
    expect(resume.sectionOrder.at(-1)).toBe("custom:custom_x");
  });

  it("drops a deleted custom section from the order, hidden list and headings, keeping the rest in place", () => {
    let resume = edit(profileToResume(profile), (r) => ({ ...r, custom: [awards, { id: "custom_y", title: "Volunteering", items: [] }] }));
    // The user moved Awards to the top, renamed and hid it.
    resume = { ...resume, sectionOrder: ["custom:custom_x", ...resume.sectionOrder.filter((k) => k !== "custom:custom_x")], hiddenSections: ["custom:custom_x"], sectionTitles: { "custom:custom_x": "Honours", summary: "Profile" } };
    const before = resume.sectionOrder.filter((k) => k !== "custom:custom_x");
    resume = edit(resume, (r) => ({ ...r, custom: r.custom.filter((s) => s.id !== awards.id) }));
    expect(resume.sectionOrder).toEqual(before);
    expect(resume.hiddenSections).toEqual([]);
    expect(resume.sectionTitles).toEqual({ summary: "Profile" });
    expect(fullSectionOrder(resume)).toEqual(resume.sectionOrder);
  });

  it("leaves the CV alone when an edit does not add or remove a custom section", () => {
    const resume = edit(profileToResume(profile), (r) => ({ ...r, custom: [awards] }));
    const next = edit(resume, (r) => ({ ...r, summary: "Senior analyst." }));
    expect(next.sectionOrder).toBe(resume.sectionOrder);
    const renamed = edit(resume, (r) => ({ ...r, custom: [{ ...awards, title: "Honours" }] }));
    expect(renamed.sectionOrder).toBe(resume.sectionOrder);
  });

  it("repairs a CV saved before the fix, whose order is missing a custom section", () => {
    const saved: ResumeDoc = { ...profileToResume(profile), custom: [awards] }; // custom key not in sectionOrder
    // Rendering no longer depends on the repair: sections the order misses follow it.
    expect(visibleSections(saved)).toContain("custom:custom_x");
    expect(resumeToPlainText(saved)).toContain("Analyst of the Year"); // what the dashboard score reads
    const shown = withFullSectionOrder(saved);
    expect(shown.sectionOrder).toContain("custom:custom_x");
    expect(visibleSections(shown)).toContain("custom:custom_x");
    expect(withFullSectionOrder(shown)).toBe(shown);
  });

  it("includes custom sections from the profile editor in the untailored CV", () => {
    const resume = profileToResume({ ...profile, custom: [awards] });
    expect(visibleSections(resume)).toContain("custom:custom_x");
    expect(resumeToPlainText(resume)).toContain("Analyst of the Year");
  });
});
