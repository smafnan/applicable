/** Upload limits and byte sniffing shared by the request handlers and the parser worker. Free of parser imports. */

export const MAX_FILE_BYTES = 10 * 1024 * 1024;
/** A CV's text is cut to 60,000 characters before the model reads it, which 30 pages always exceed. */
export const MAX_PDF_PAGES = 30;

export function indexOfAscii(data: Uint8Array, needle: string, limit = data.length): number {
  return Buffer.from(data.buffer, data.byteOffset, Math.min(limit, data.byteLength)).indexOf(needle, 0, "latin1");
}

/** True when the bytes are a PDF. Readers accept a little junk before the header, so look a bit further than byte 0. */
export function looksLikePdf(data: Uint8Array): boolean {
  return indexOfAscii(data, "%PDF-", 1024) !== -1;
}

/** True when the bytes start with a PDF header, as a PDF served from the web does. */
export function startsWithPdfHeader(data: Uint8Array): boolean {
  return data.byteLength >= 5 && Buffer.from(data.buffer, data.byteOffset, 5).toString("latin1") === "%PDF-";
}

/** True when the bytes are a zip archive (DOCX is one). */
export function looksLikeZip(data: Uint8Array): boolean {
  return data[0] === 0x50 && data[1] === 0x4b && data[2] === 0x03 && data[3] === 0x04;
}
