import { describe, expect, it } from "vitest";
import { normalizeDesignSpec } from "../design/spec";
import { emptyProfile, profileToResume, sectionTitle, visibleSections, documentFileStem } from "../resume";
import { applicationSchema, masterProfileSchema, resumeDocSchema } from "../types";

describe("shared contracts", () => {
  it("fills defaults for an empty profile and resume", () => {
    const p = masterProfileSchema.parse({});
    expect(p.contact.fullName).toBe("");
    expect(p.experience).toEqual([]);
    const r = resumeDocSchema.parse({});
    expect(r.sectionOrder[0]).toBe("summary");
  });

  it("turns a profile into a renderable resume", () => {
    const p = emptyProfile();
    p.contact.fullName = "Jane Doe";
    p.summary = "Analyst.";
    p.custom.push({ id: "c1", title: "Awards", items: [{ id: "i1", heading: "Best", subheading: "", date: "2024", bullets: [] }] });
    const r = profileToResume(p);
    expect(visibleSections(r)).toEqual(["summary", "custom:c1"]);
    expect(sectionTitle(r, "summary")).toBe("Professional Summary");
    expect(sectionTitle(r, "summary", { summary: "Profile" })).toBe("Profile");
    expect(sectionTitle(r, "custom:c1")).toBe("Awards");
  });

  it("normalises and clamps a design spec", () => {
    const d = normalizeDesignSpec({
      id: "x",
      fonts: { heading: "comic-sans", body: "lora", baseSize: 40, lineHeight: 0.2 },
      colors: { accent: "#ABC", text: "not-a-colour" },
      layout: { type: "sidebar-left", sidebarWidth: 90, sidebarBlocks: ["skills", "skills"] },
    });
    expect(d.fonts.heading).toBe("inter");
    expect(d.fonts.body).toBe("lora");
    expect(d.fonts.baseSize).toBe(12.5);
    expect(d.colors.accent).toBe("#aabbcc");
    expect(d.colors.text).toBe("#1f2937");
    expect(d.layout.sidebarWidth).toBe(42);
    expect(d.layout.sidebarBlocks).toEqual(["skills"]);
    expect(normalizeDesignSpec(null).id).toBe("design");
  });

  it("builds clean file names and validates applications", () => {
    expect(documentFileStem("José Álvarez", "Sr. Data Analyst (m/f)", "Acme & Co")).toBe("Jose-Alvarez-Sr-Data-Analyst-m-f-Acme-Co");
    const app = applicationSchema.parse({
      id: "a", createdAt: "t", updatedAt: "t", job: {}, analysis: {}, resume: {},
    });
    expect(app.status).toBe("draft");
    expect(app.options.tone).toBe("professional");
  });
});
