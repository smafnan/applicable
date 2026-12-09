/**
 * PDF reading on top of unpdf (PDF.js): plain text, and deterministic layout
 * facts about a sample CV that ground the AI's visual design analysis.
 */
import { extractText, getDocumentProxy } from "unpdf";
import type { PDFDocumentProxy, PDFPageProxy, TextItem } from "unpdf/pdfjs";

export interface PdfLayoutHints {
  pageCount: number;
  /** Size of the first page in PDF points (1/72 inch), after rotation. */
  pageWidthPt: number;
  pageHeightPt: number;
  /** Fonts as embedded (subset prefix removed), largest share of characters first. */
  fonts: { name: string; sizePt: number; share: number }[];
  columnEstimate: 1 | 2;
  /** For two columns: x-position of the gutter as a fraction (0–1) of the page width. */
  leftColumnShare?: number;
}

/** Opens a PDF. PDF.js takes ownership of the buffer it is given, so it gets a copy. */
export function openPdf(data: Uint8Array, options: { fontDetails?: boolean } = {}): Promise<PDFDocumentProxy> {
  return getDocumentProxy(data.slice(), options.fontDetails ? { fontExtraProperties: true } : {});
}

export async function closePdf(pdf: PDFDocumentProxy): Promise<void> {
  await pdf.loadingTask.destroy();
}

export function isPasswordError(err: unknown): boolean {
  return err instanceof Error && err.name === "PasswordException";
}

/** Text of the first `maxPages` pages, pages separated by a blank line. */
export async function pdfText(pdf: PDFDocumentProxy, maxPages = pdf.numPages): Promise<string> {
  const pages = Array.from({ length: Math.min(pdf.numPages, maxPages) }, (_, i) => i + 1);
  const { text } = await extractText(pdf, { mergePages: false, pages });
  return text
    .join("\n\n")
    .split("\n")
    .map((line) => line.replace(/\s+/g, " ").trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/* ------------------------------------------------------------------ */
/* layout hints                                                        */
/* ------------------------------------------------------------------ */

const A4_WIDTH_PT = 595.28;
const A4_HEIGHT_PT = 841.89;
/**
 * PDF limits a page side to 14,400 pt (200 in), but PDF.js reports whatever
 * the MediaBox says. Gutter detection allocates and scans one bin per point,
 * so a page outside these bounds is treated as unreadable layout.
 */
const MIN_PAGE_SIDE_PT = 72;
const MAX_PAGE_SIDE_PT = 14_400;
/** A CV's design is established on its first pages; more adds cost, not signal. */
const MAX_ANALYSED_PAGES = 3;
const MAX_FONTS = 8;

/** A run of text on one baseline, in page coordinates (origin top-left). */
export interface Segment {
  x0: number;
  x1: number;
  chars: number;
}

export interface PageText {
  width: number;
  height: number;
  segments: Segment[];
  /** Non-whitespace characters per "font name|size". */
  fontChars: Map<string, number>;
}

function isTextItem(item: unknown): item is TextItem {
  return typeof item === "object" && item !== null && "str" in item && "transform" in item;
}

function embeddedFontName(page: PDFPageProxy, fontId: string, fallback: string): string {
  let name = "";
  try {
    if (page.commonObjs.has(fontId)) {
      const font: unknown = page.commonObjs.get(fontId);
      if (typeof font === "object" && font !== null && "name" in font && typeof font.name === "string") name = font.name;
    }
  } catch {
    // font not resolved; use the generic family
  }
  return name.replace(/^[A-Z]{6}\+/, "") || fallback;
}

async function readPage(page: PDFPageProxy): Promise<PageText> {
  const viewport = page.getViewport({ scale: 1 });
  const [a, b, c, d, e, f] = viewport.transform as number[];
  const content = await page.getTextContent();
  // Font objects (with their embedded names) only arrive with the operator list.
  await page.getOperatorList();

  const fontNames = new Map<string, string>();
  const fontChars = new Map<string, number>();
  const runs: Array<Segment & { y: number; size: number }> = [];

  for (const item of content.items) {
    if (!isTextItem(item)) continue;
    const chars = item.str.replace(/\s/g, "").length;
    if (chars === 0) continue;
    const [ta, tb, tc, td, tx, ty] = item.transform as number[];
    const size = Math.hypot(tc, td);

    let name = fontNames.get(item.fontName);
    if (name === undefined) {
      name = embeddedFontName(page, item.fontName, content.styles[item.fontName]?.fontFamily ?? "unknown");
      fontNames.set(item.fontName, name);
    }
    const key = `${name}|${Math.round(size * 2) / 2}`;
    fontChars.set(key, (fontChars.get(key) ?? 0) + chars);

    // Vertical or rotated text says nothing about columns.
    if (Math.abs(tb) > Math.abs(ta)) continue;
    const x = a * tx + c * ty + e;
    const y = b * tx + d * ty + f;
    runs.push({ x0: x, x1: x + item.width, y, chars, size });
  }

  // Join runs that sit on one baseline with no more than a word gap between them.
  runs.sort((p, q) => p.y - q.y || p.x0 - q.x0);
  const segments: Segment[] = [];
  let current: (Segment & { y: number }) | null = null;
  for (const run of runs) {
    if (current && Math.abs(run.y - current.y) <= 2 && run.x0 - current.x1 <= run.size) {
      current.x1 = Math.max(current.x1, run.x1);
      current.chars += run.chars;
    } else {
      current = { x0: run.x0, x1: run.x1, chars: run.chars, y: run.y };
      segments.push(current);
    }
  }
  return { width: viewport.width, height: viewport.height, segments, fontChars };
}

/**
 * Looks for a vertical gutter: a band that almost no text crosses, with a
 * substantial amount of text on both sides. Weighting by characters keeps
 * right-aligned dates or a short contact line from counting as a column.
 */
export function findGutter(page: PageText): number | null {
  const total = page.segments.reduce((sum, s) => sum + s.chars, 0);
  const bins = Math.ceil(page.width);
  if (total < 200 || bins < 100 || bins > MAX_PAGE_SIDE_PT) return null;

  const crossing = new Float64Array(bins);
  for (const s of page.segments) {
    const from = Math.max(0, Math.floor(s.x0));
    const to = Math.min(bins - 1, Math.ceil(s.x1));
    for (let i = from; i <= to; i++) crossing[i] += s.chars;
  }

  const maxCrossing = total * 0.25;
  const minSide = total * 0.12;
  const minGutterPt = 6;
  let best: { split: number; balance: number } | null = null;
  const lo = Math.floor(bins * 0.12);
  const hi = Math.ceil(bins * 0.88);
  for (let start = lo; start < hi; start++) {
    if (crossing[start] > maxCrossing) continue;
    let end = start;
    while (end + 1 < hi && crossing[end + 1] <= maxCrossing) end++;
    if (end - start + 1 >= minGutterPt) {
      const split = (start + end + 1) / 2;
      let left = 0;
      let right = 0;
      for (const s of page.segments) {
        if (s.x1 <= split) left += s.chars;
        else if (s.x0 >= split) right += s.chars;
      }
      const balance = Math.min(left, right);
      if (balance >= minSide && (!best || balance > best.balance)) best = { split, balance };
    }
    start = end;
  }
  return best ? best.split / page.width : null;
}

function plausiblePage(page: Pick<PageText, "width" | "height">): boolean {
  return [page.width, page.height].every((side) => Number.isFinite(side) && side >= MIN_PAGE_SIDE_PT && side <= MAX_PAGE_SIDE_PT);
}

function round(value: number, digits: number): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

/**
 * Deterministic facts about a PDF's design, read from its text layer. Best
 * effort: an unreadable or image-only PDF yields A4, no fonts, one column.
 */
export async function pdfLayoutHints(data: Uint8Array): Promise<PdfLayoutHints> {
  const hints: PdfLayoutHints = {
    pageCount: 1,
    pageWidthPt: A4_WIDTH_PT,
    pageHeightPt: A4_HEIGHT_PT,
    fonts: [],
    columnEstimate: 1,
  };
  let pdf: PDFDocumentProxy;
  try {
    pdf = await openPdf(data, { fontDetails: true });
  } catch {
    return hints;
  }
  try {
    hints.pageCount = pdf.numPages;
    const fontChars = new Map<string, number>();
    for (let n = 1; n <= Math.min(pdf.numPages, MAX_ANALYSED_PAGES); n++) {
      const page = await readPage(await pdf.getPage(n));
      for (const [key, chars] of page.fontChars) fontChars.set(key, (fontChars.get(key) ?? 0) + chars);
      if (n === 1 && plausiblePage(page)) {
        hints.pageWidthPt = round(page.width, 2);
        hints.pageHeightPt = round(page.height, 2);
        const gutter = findGutter(page);
        if (gutter !== null) {
          hints.columnEstimate = 2;
          hints.leftColumnShare = round(gutter, 2);
        }
      }
    }
    const total = Array.from(fontChars.values()).reduce((sum, n) => sum + n, 0);
    hints.fonts = Array.from(fontChars.entries())
      .sort((p, q) => q[1] - p[1])
      .slice(0, MAX_FONTS)
      .map(([key, chars]) => {
        const separator = key.lastIndexOf("|");
        return { name: key.slice(0, separator), sizePt: Number(key.slice(separator + 1)), share: round(chars / total, 3) };
      });
  } catch {
    // keep whatever was established before the failure
  } finally {
    await closePdf(pdf).catch(() => {});
  }
  return hints;
}
