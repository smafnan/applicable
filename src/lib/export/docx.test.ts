import { Packer } from "docx";
import { describe, expect, it } from "vitest";
import { PRESET_DESIGNS } from "@/lib/design/presets";
import { SAMPLE_COVER_LETTER, SAMPLE_RESUME } from "@/lib/design/sample";
import { coverLetterDocxDocument, resumeDocxDocument } from "./docx";

async function xml(doc: Parameters<typeof Packer.toBuffer>[0], part = "word/document.xml"): Promise<string> {
  const { default: JSZip } = await import("jszip");
  const zip = await JSZip.loadAsync(await Packer.toBuffer(doc));
  return zip.file(part)!.async("string");
}

describe("docx export", () => {
  it("writes an ATS-safe CV for every design: headings, bullets, no tables", async () => {
    for (const design of PRESET_DESIGNS) {
      const body = await xml(resumeDocxDocument(SAMPLE_RESUME, design, { jobTitle: "Product Manager" }));
      expect(body.toLowerCase()).toContain(SAMPLE_RESUME.contact.fullName.split(" ")[0].toLowerCase());
      expect(body).toContain("Heading1");
      expect(body).toContain("<w:numPr>");
      expect(body).not.toContain("<w:tbl>");
      expect(body).not.toContain("<w:drawing>");
      for (const x of SAMPLE_RESUME.experience) expect(body).toContain(x.company.replace(/&/g, "&amp;"));
    }
  });

  it("writes the cover letter paragraphs in order", async () => {
    const body = await xml(coverLetterDocxDocument(SAMPLE_COVER_LETTER, SAMPLE_RESUME.contact, PRESET_DESIGNS[0]));
    const first = SAMPLE_COVER_LETTER.paragraphs[0].slice(0, 30).replace(/&/g, "&amp;").replace(/'/g, "&apos;");
    expect(body).toContain(SAMPLE_COVER_LETTER.greeting.replace(/&/g, "&amp;"));
    expect(body.indexOf(SAMPLE_COVER_LETTER.greeting)).toBeLessThan(body.indexOf(first.slice(0, 12)));
  });

  it("links only real web and email addresses; any other link or project text stays plain text", async () => {
    const resume = {
      ...SAMPLE_RESUME,
      contact: {
        ...SAMPLE_RESUME.contact,
        email: "maya@example.com",
        links: [
          { label: "LinkedIn", url: "linkedin.com/in/maya" },
          { label: "Portfolio", url: "Jane Doe Portfolio" },
          { label: "Script", url: "javascript:alert(1)" },
        ],
      },
      projects: [
        { id: "p1", name: "Checkout", role: "Lead", url: "Internal tool (not public)", startDate: "", endDate: "", description: "", bullets: [], technologies: [] },
        { id: "p2", name: "Site", role: "", url: "https://maya.dev/site", startDate: "", endDate: "", description: "", bullets: [], technologies: [] },
      ],
    };
    const doc = resumeDocxDocument(resume, PRESET_DESIGNS[0]);
    const rels = await xml(doc, "word/_rels/document.xml.rels");
    const targets = [...rels.matchAll(/Target="([^"]*)"[^>]*TargetMode="External"/g)].map((m) => m[1]);
    expect(targets.sort()).toEqual(["https://linkedin.com/in/maya", "https://maya.dev/site", "mailto:maya@example.com"]);
    const body = await xml(resumeDocxDocument(resume, PRESET_DESIGNS[0]));
    expect(body).toContain("Jane Doe Portfolio");
    expect(body).toContain("Internal tool (not public)");
    expect(body).toContain("javascript:alert(1)");
  });
});
