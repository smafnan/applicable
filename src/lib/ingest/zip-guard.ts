/**
 * Cheap checks on a DOCX (zip) archive before mammoth unpacks it, so a small
 * file cannot unpack into gigabytes ("zip bomb").
 *
 * The central directory is read the same way JSZip (which mammoth uses)
 * reads it, and each entry is inflated once with a hard output cap, so an
 * entry that inflates to more than its declared size is caught before JSZip
 * would allocate it.
 */
import { inflateRawSync } from "node:zlib";
import { IngestError } from "./errors";

const MB = 1024 * 1024;

export interface ZipLimits {
  maxEntries: number;
  /** Any one XML part (document.xml, styles.xml, footnotes.xml…): mammoth builds a DOM from these. */
  maxXmlPartBytes: number;
  /** All XML parts together. */
  maxXmlTotalBytes: number;
  /** Every entry together, pictures included. */
  maxTotalBytes: number;
  /** Uncompressed/compressed ratio allowed for other entries (pictures…) larger than 1 MB. */
  maxRatio: number;
}

/** Real CVs stay far below these: a long one has a document.xml of a few hundred KB. */
export const DOCX_LIMITS: ZipLimits = {
  maxEntries: 2000,
  maxXmlPartBytes: 2 * MB,
  maxXmlTotalBytes: 8 * MB,
  maxTotalBytes: 64 * MB,
  maxRatio: 100,
};

const EOCD = 0x06054b50;
const CENTRAL_HEADER = 0x02014b50;
const LOCAL_HEADER = 0x04034b50;

const DAMAGED = "This Word document could not be read. It may be damaged; try saving it again as .docx or PDF.";
const TOO_BIG =
  "This Word document unpacks to far more data than a CV holds, so it was not read. Save it again as .docx or PDF, or paste the text instead.";

function damaged(): IngestError {
  return new IngestError("unsupported_file", DAMAGED);
}

function tooBig(): IngestError {
  return new IngestError("too_large", TOO_BIG);
}

export interface ZipEntryInfo {
  name: string;
  method: number;
  compressedSize: number;
  uncompressedSize: number;
}

/**
 * Validates a zip archive against `limits` and returns its entries.
 * Throws `IngestError` "too_large" for an archive that unpacks to too much,
 * and "unsupported_file" for one that is malformed or uses zip64.
 */
export function checkZipArchive(data: Uint8Array, limits: ZipLimits = DOCX_LIMITS): ZipEntryInfo[] {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const u16 = (at: number) => view.getUint16(at, true);
  const u32 = (at: number) => view.getUint32(at, true);

  // JSZip takes the last end-of-central-directory signature in the file.
  let eocd = -1;
  for (let i = data.byteLength - 22; i >= 0; i--) {
    if (u32(i) === EOCD) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw damaged();
  const declaredEntries = u16(eocd + 10);
  const cdSize = u32(eocd + 12);
  const cdOffset = u32(eocd + 16);
  // 0xFFFF / 0xFFFFFFFF mean zip64, which no Word document needs.
  if (u16(eocd + 4) !== 0 || u16(eocd + 6) !== 0 || declaredEntries === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) {
    throw damaged();
  }
  if (declaredEntries > limits.maxEntries) throw tooBig();
  // Like JSZip, treat bytes between the directory and its end record as data prepended to the archive.
  const shift = eocd - (cdOffset + cdSize);
  if (shift < 0) throw damaged();

  const entries: ZipEntryInfo[] = [];
  let total = 0;
  let xmlTotal = 0;
  let p = cdOffset + shift;
  // JSZip reads directory records for as long as their signature repeats.
  while (p + 46 <= data.byteLength && u32(p) === CENTRAL_HEADER) {
    if (entries.length >= limits.maxEntries) throw tooBig();
    const flags = u16(p + 8);
    const method = u16(p + 10);
    const compressedSize = u32(p + 20);
    const uncompressedSize = u32(p + 24);
    const nameLength = u16(p + 28);
    const extraLength = u16(p + 30);
    const commentLength = u16(p + 32);
    const localOffset = u32(p + 42);
    const nameEnd = p + 46 + nameLength;
    if (nameEnd > data.byteLength) throw damaged();
    const name = Buffer.from(data.buffer, data.byteOffset + p + 46, nameLength).toString(flags & 0x800 ? "utf8" : "latin1");
    if (compressedSize === 0xffffffff || uncompressedSize === 0xffffffff || localOffset === 0xffffffff) throw damaged();
    if (method !== 0 && method !== 8) throw damaged();
    p = nameEnd + extraLength + commentLength;

    total += uncompressedSize;
    if (total > limits.maxTotalBytes) throw tooBig();
    if (/\.(xml|rels)$/i.test(name)) {
      // XML parts are held to absolute sizes; Word's XML is repetitive, so its ratio says little.
      xmlTotal += uncompressedSize;
      if (uncompressedSize > limits.maxXmlPartBytes || xmlTotal > limits.maxXmlTotalBytes) throw tooBig();
    } else if (uncompressedSize > MB && uncompressedSize > compressedSize * limits.maxRatio) {
      throw tooBig();
    }

    // The data starts after the local header, whose name and extra field may differ from the directory's.
    const local = localOffset + shift;
    if (local + 30 > data.byteLength || u32(local) !== LOCAL_HEADER) throw damaged();
    const start = local + 30 + u16(local + 26) + u16(local + 28);
    const end = start + compressedSize;
    if (end > data.byteLength) throw damaged();
    if (method === 8) {
      // Inflate with a hard cap: an entry that lies about its size stops here, not in JSZip.
      try {
        inflateRawSync(data.subarray(start, end), { maxOutputLength: Math.max(1, uncompressedSize) });
      } catch (err) {
        if (err instanceof RangeError || (err as { code?: string }).code === "ERR_BUFFER_TOO_LARGE") throw tooBig();
        throw damaged();
      }
    }
    entries.push({ name, method, compressedSize, uncompressedSize });
  }
  if (entries.length === 0) throw damaged();
  return entries;
}
