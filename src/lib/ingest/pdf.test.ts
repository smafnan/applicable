import { describe, expect, it } from "vitest";
import { extractTextFromFile } from "./files";
import { findGutter, pdfLayoutHints, type PageText } from "./pdf";

interface Line {
  x: number;
  y: number;
  size?: number;
  text: string;
}

/** A PDF with Helvetica text; one entry per page. */
function makePdf(pages: Array<{ width?: number; height?: number; lines: Line[] }>): Uint8Array {
  const objects: string[] = [];
  const kids: string[] = [];
  objects[1] = "<< /Type /Catalog /Pages 2 0 R >>";
  objects[3] = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>";
  let id = 4;
  for (const page of pages) {
    const pageId = id++;
    const contentId = id++;
    const stream = page.lines
      .map((l) => `BT /F1 ${l.size ?? 11} Tf ${l.x} ${l.y} Td (${l.text.replace(/[()\\]/g, "\\$&")}) Tj ET`)
      .join("\n");
    objects[pageId] =
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${page.width ?? 595} ${page.height ?? 842}] ` +
      `/Resources << /Font << /F1 3 0 R >> >> /Contents ${contentId} 0 R >>`;
    objects[contentId] = `<< /Length ${Buffer.byteLength(stream, "latin1")} >>\nstream\n${stream}\nendstream`;
    kids.push(`${pageId} 0 R`);
  }
  objects[2] = `<< /Type /Pages /Kids [${kids.join(" ")}] /Count ${pages.length} >>`;

  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  for (let n = 1; n < objects.length; n++) {
    offsets[n] = Buffer.byteLength(out, "latin1");
    out += `${n} 0 obj\n${objects[n]}\nendobj\n`;
  }
  const xref = Buffer.byteLength(out, "latin1");
  out += `xref\n0 ${objects.length}\n0000000000 65535 f \n`;
  for (let n = 1; n < objects.length; n++) out += `${String(offsets[n]).padStart(10, "0")} 00000 n \n`;
  out += `trailer\n<< /Size ${objects.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new Uint8Array(Buffer.from(out, "latin1"));
}

const SENTENCE = "Led a team of analysts that rebuilt the weekly revenue reporting pipeline";

function textPage(label: string): { lines: Line[] } {
  return { lines: [{ x: 50, y: 780, text: label }, ...Array.from({ length: 4 }, (_, i) => ({ x: 50, y: 740 - i * 20, text: SENTENCE }))] };
}

describe("PDF text extraction", () => {
  it("reads every page of a normal PDF", async () => {
    const file = await extractTextFromFile(makePdf([textPage("Page one"), textPage("Page two")]), "cv.pdf");
    expect(file.kind).toBe("pdf");
    expect(file.pageCount).toBe(2);
    expect(file.hasTextLayer).toBe(true);
    expect(file.warnings).toEqual([]);
    expect(file.text).toContain("Page one");
    expect(file.text).toContain("Page two");
  });

  it("reads only the first pages of a long PDF and says so", async () => {
    const pdf = makePdf(Array.from({ length: 6 }, (_, i) => textPage(`Page number ${i + 1}`)));
    const file = await extractTextFromFile(pdf, "cv.pdf", "application/pdf", { maxPdfPages: 4 });
    expect(file.pageCount).toBe(6);
    expect(file.text).toContain("Page number 4");
    expect(file.text).not.toContain("Page number 5");
    expect(file.hasTextLayer).toBe(true);
    expect(file.warnings).toEqual(["This PDF has 6 pages; only the first 4 were read."]);
  });

  it("caps a CV at 30 pages by default", async () => {
    const pdf = makePdf(Array.from({ length: 32 }, (_, i) => textPage(`Page number ${i + 1}`)));
    const file = await extractTextFromFile(pdf, "cv.pdf");
    expect(file.text).toContain("Page number 30");
    expect(file.text).not.toContain("Page number 31");
    expect(file.warnings).toEqual(["This PDF has 32 pages; only the first 30 were read."]);
  });

  it("still flags a PDF without a text layer", async () => {
    const file = await extractTextFromFile(makePdf([{ lines: [] }, { lines: [] }]), "scan.pdf");
    expect(file.hasTextLayer).toBe(false);
    expect(file.warnings[0]).toMatch(/no selectable text/);
  });
});

describe("PDF layout hints", () => {
  const twoColumns = (width: number) => ({
    width,
    lines: Array.from({ length: 30 }, (_, i) => [
      { x: 30, y: 800 - i * 24, size: 9, text: "Python SQL dbt" },
      { x: 230, y: 800 - i * 24, size: 9, text: "Built a churn model that cut voluntary churn" },
    ]).flat(),
  });

  it("finds the gutter of a two-column page", async () => {
    const hints = await pdfLayoutHints(makePdf([twoColumns(595)]));
    expect(hints.pageWidthPt).toBe(595);
    expect(hints.columnEstimate).toBe(2);
    expect(hints.leftColumnShare).toBeGreaterThan(0.2);
    expect(hints.leftColumnShare).toBeLessThan(0.4);
    expect(hints.fonts[0]).toMatchObject({ name: "Helvetica", sizePt: 9 });
  });

  it("ignores an implausible MediaBox instead of scanning millions of points", async () => {
    const started = Date.now();
    const hints = await pdfLayoutHints(makePdf([twoColumns(4_000_000)]));
    expect(Date.now() - started).toBeLessThan(1500);
    // A4 defaults, no gutter: a 4,000,000 pt page is not a real page.
    expect(hints).toMatchObject({ pageWidthPt: 595.28, pageHeightPt: 841.89, columnEstimate: 1 });
    expect(hints.leftColumnShare).toBeUndefined();
    expect(hints.fonts.length).toBeGreaterThan(0);
  });

  it("findGutter refuses page widths beyond the PDF limit", () => {
    const segments = Array.from({ length: 300 }, (_, i) => ({ x0: 0, x1: 4_000_000, chars: 10 + (i % 2) }));
    const page: PageText = { width: 4_000_000, height: 842, segments, fontChars: new Map() };
    const started = Date.now();
    expect(findGutter(page)).toBeNull();
    expect(Date.now() - started).toBeLessThan(50);
    expect(findGutter({ ...page, width: 14_400, segments: segments.map((s) => ({ ...s, x1: 14_000 })) })).toBeNull();
  });
});
