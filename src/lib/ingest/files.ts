/**
 * Uploaded CV file -> text. The real type is sniffed from the bytes; the file
 * name and MIME type only help to word error messages.
 */
import mammoth from "mammoth";
import { IngestError } from "./errors";
import { htmlToText } from "./html";
import { closePdf, isPasswordError, openPdf, pdfText } from "./pdf";

export { pdfLayoutHints, type PdfLayoutHints } from "./pdf";

export const MAX_FILE_BYTES = 10 * 1024 * 1024;

export interface ExtractedFile {
  text: string;
  kind: "pdf" | "docx" | "text";
  /** PDF only. */
  pageCount?: number;
  /** PDF only: false when the pages are images without selectable text. */
  hasTextLayer?: boolean;
  warnings: string[];
}

const SUPPORTED = "Upload a PDF, a Word document (.docx) or a plain-text file.";
/** Fewer real characters than this per page means the page is a picture of text. */
const MIN_CHARS_PER_PAGE = 40;

function startsWith(data: Uint8Array, signature: number[], offset = 0): boolean {
  return signature.every((byte, i) => data[offset + i] === byte);
}

function indexOfAscii(data: Uint8Array, needle: string, limit = data.length): number {
  return Buffer.from(data.buffer, data.byteOffset, Math.min(limit, data.byteLength)).indexOf(needle, 0, "latin1");
}

function unsupported(message: string): IngestError {
  return new IngestError("unsupported_file", `${message} ${SUPPORTED}`);
}

/** Decodes bytes that should be plain text; null when they are binary. */
function decodeText(data: Uint8Array): string | null {
  let text: string;
  if (startsWith(data, [0xff, 0xfe])) text = new TextDecoder("utf-16le").decode(data);
  else if (startsWith(data, [0xfe, 0xff])) text = new TextDecoder("utf-16be").decode(data);
  else {
    try {
      text = new TextDecoder("utf-8", { fatal: true }).decode(data);
    } catch {
      text = new TextDecoder("windows-1252").decode(data);
    }
  }
  // Tab, LF, FF and CR are the only control characters real text files contain.
  const controls = text.match(/[\u0000-\u0008\u000b\u000e-\u001f]/g)?.length ?? 0;
  return controls > text.length * 0.01 ? null : text;
}

async function extractPdf(data: Uint8Array): Promise<ExtractedFile> {
  let pdf;
  try {
    pdf = await openPdf(data);
  } catch (err) {
    throw new IngestError(
      "unsupported_file",
      isPasswordError(err)
        ? "This PDF is password-protected. Remove the password and upload it again."
        : "This PDF could not be read. It may be damaged; try exporting it again.",
      { cause: err },
    );
  }
  try {
    const text = await pdfText(pdf);
    const pageCount = pdf.numPages;
    const hasTextLayer = text.replace(/\s/g, "").length >= MIN_CHARS_PER_PAGE * pageCount;
    return {
      text,
      kind: "pdf",
      pageCount,
      hasTextLayer,
      warnings: hasTextLayer
        ? []
        : ["This PDF has no selectable text; it looks like a scan or an image export, so its text could not be read directly."],
    };
  } catch (err) {
    throw new IngestError("unsupported_file", "This PDF could not be read. It may be damaged; try exporting it again.", {
      cause: err,
    });
  } finally {
    await closePdf(pdf).catch(() => {});
  }
}

async function extractDocx(data: Uint8Array): Promise<ExtractedFile> {
  let html: string;
  try {
    const result = await mammoth.convertToHtml(
      { buffer: Buffer.from(data.buffer, data.byteOffset, data.byteLength) },
      // Pictures carry no text; skip the default base64 embedding.
      { convertImage: mammoth.images.imgElement(async () => ({ src: "" })) },
    );
    html = result.value;
  } catch (err) {
    throw new IngestError(
      "unsupported_file",
      "This Word document could not be read. It may be damaged; try saving it again as .docx or PDF.",
      { cause: err },
    );
  }
  const text = htmlToText(html);
  return { text, kind: "docx", warnings: text ? [] : ["No text was found in this Word document."] };
}

function extractPlainText(data: Uint8Array): ExtractedFile {
  const decoded = decodeText(data);
  if (decoded === null) throw unsupported("This file type is not supported.");
  if (/^\s*(<!doctype html|<html[\s>])/i.test(decoded)) throw unsupported("HTML files are not supported.");
  const text = decoded.replace(/^﻿/, "").replace(/\r\n?/g, "\n").trim();
  return { text, kind: "text", warnings: text ? [] : ["This file is empty."] };
}

/**
 * Extracts the text of an uploaded PDF, DOCX, TXT or Markdown file.
 * Throws `IngestError` with code "too_large" or "unsupported_file".
 */
export async function extractTextFromFile(data: Uint8Array, filename: string, mimeType?: string): Promise<ExtractedFile> {
  if (data.byteLength > MAX_FILE_BYTES) {
    throw new IngestError("too_large", "This file is larger than 10 MB. Upload a smaller file.");
  }
  if (data.byteLength === 0) throw unsupported("This file is empty.");

  // PDF readers accept a little junk before the header, so look a bit further than byte 0.
  if (indexOfAscii(data, "%PDF-", 1024) !== -1) return extractPdf(data);

  if (startsWith(data, [0x50, 0x4b, 0x03, 0x04])) {
    // Entry names are stored uncompressed, so a DOCX is a zip that mentions its main part.
    if (indexOfAscii(data, "word/document.xml") !== -1) return extractDocx(data);
    throw unsupported("This file is an archive or Office file, but not a Word document.");
  }
  if (startsWith(data, [0xd0, 0xcf, 0x11, 0xe0])) {
    throw new IngestError(
      "unsupported_file",
      "Old Word .doc files are not supported. Save the document as .docx or PDF and upload that.",
    );
  }
  if (startsWith(data, [0x7b, 0x5c, 0x72, 0x74, 0x66])) {
    throw new IngestError("unsupported_file", "RTF files are not supported. Save the document as .docx or PDF and upload that.");
  }
  const isImage =
    startsWith(data, [0x89, 0x50, 0x4e, 0x47]) ||
    startsWith(data, [0xff, 0xd8, 0xff]) ||
    startsWith(data, [0x47, 0x49, 0x46, 0x38]) ||
    (startsWith(data, [0x52, 0x49, 0x46, 0x46]) && startsWith(data, [0x57, 0x45, 0x42, 0x50], 8)) ||
    mimeType?.startsWith("image/") === true;
  if (isImage) throw unsupported("Images are not supported here.");

  try {
    return extractPlainText(data);
  } catch (err) {
    if (err instanceof IngestError && /\.(pdf|docx)$/i.test(filename)) {
      throw new IngestError(
        "unsupported_file",
        `"${filename}" is not a valid ${/\.pdf$/i.test(filename) ? "PDF" : "Word"} file. It may be damaged; try exporting it again.`,
      );
    }
    throw err;
  }
}
