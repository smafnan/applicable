/**
 * Cheap checks on a DOCX (zip) archive before mammoth unpacks it, so a small
 * file cannot unpack into gigabytes ("zip bomb").
 *
 * The central directory is read the same way JSZip (which mammoth uses)
 * reads it, and each entry is inflated once with a hard output cap, so an
 * entry that inflates to more than its declared size is caught before JSZip
 * would allocate it.
 *
 * The XML limits apply to every part mammoth might build a DOM from, found
 * the way mammoth finds them rather than by file extension alone: entries
 * are named as JSZip names them (from the local header, "." and ".."
 * resolved), and the relationship parts are read for the parts they name
 * as the main document, styles, numbering, notes or comments, whatever
 * those are called.
 */
import * as zlib from "node:zlib";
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
/** Info-ZIP Unicode Path extra field, which JSZip prefers to the raw name. */
const UNICODE_PATH = 0x7075;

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
  /** The name JSZip, and so mammoth, gives the entry. */
  name: string;
  method: number;
  compressedSize: number;
  uncompressedSize: number;
}

interface Entry extends ZipEntryInfo {
  /** Every name the entry could go by (see entryNames), lower-cased. */
  aliases: string[];
  /** Where its compressed data lies in the archive. */
  start: number;
  end: number;
}

/* ---------------- names, as JSZip and mammoth see them ---------------- */

const utf8 = (bytes: Uint8Array) => Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString("utf8");
const latin1 = (bytes: Uint8Array) => Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString("latin1");

/** JSZip's `utils.resolve`, applied to every name it loads: drops "." and empty segments, and ".." with its parent. */
function resolvePath(path: string): string {
  const parts = path.split("/");
  const out: string[] = [];
  parts.forEach((part, i) => {
    if (part === "." || (part === "" && i !== 0 && i !== parts.length - 1)) return;
    if (part === "..") out.pop();
    else out.push(part);
  });
  return out.join("/");
}

/**
 * The entry's name as JSZip reads it: the local header's name, as UTF-8
 * unless a current Unicode Path field gives it, resolved; a folder gets a
 * trailing slash.
 */
function jszipName(localName: Uint8Array, utf8Flag: boolean, unicodePath: Uint8Array | undefined, isDir: boolean): string {
  let name = utf8(localName);
  if (!utf8Flag && unicodePath && unicodePath.byteLength >= 5 && unicodePath[0] === 1) {
    const crc = new DataView(unicodePath.buffer, unicodePath.byteOffset + 1, 4).getUint32(0, true);
    // Node 20 before 20.15 has no zlib.crc32; JSZip's choice then cannot be checked, and both names are guarded anyway.
    if (typeof zlib.crc32 !== "function" || zlib.crc32(localName) === crc) name = utf8(unicodePath.subarray(5));
  }
  name = resolvePath(name);
  return isDir && !name.endsWith("/") ? `${name}/` : name;
}

/**
 * Every name an entry could be looked up by: the local and central names in
 * UTF-8 and Latin-1, the Unicode Path field's, each as written and resolved.
 * Casting the net wide costs nothing for a real document and leaves no
 * naming trick that hides a part from the XML limits.
 */
function entryNames(exact: string, names: Uint8Array[], unicodePath: Uint8Array | undefined): string[] {
  const raw = new Set<string>([exact]);
  for (const bytes of names) {
    raw.add(utf8(bytes));
    raw.add(latin1(bytes));
  }
  if (unicodePath && unicodePath.byteLength > 5) raw.add(utf8(unicodePath.subarray(5)));
  const all = new Set<string>();
  for (const name of raw) {
    all.add(name.toLowerCase());
    all.add(resolvePath(name).toLowerCase());
  }
  return [...all];
}

/** Parts mammoth reads by name: XML and relationship parts, and the style map it reads as text. */
function namedAsXml(alias: string): boolean {
  return /\.(xml|rels)$/.test(alias) || alias === "mammoth/style-map";
}

/* ---------------- relationship parts ---------------- */

/** The relationship types whose targets mammoth parses as XML. */
const XML_PART_TYPE = /\/(officeDocument|styles|numbering|footnotes|endnotes|comments)$/i;

/** The only named references mammoth's XML parser (xmldom) knows; any other name makes it fail. */
const XML_ENTITIES: Record<string, string> = { amp: "&", apos: "'", gt: ">", lt: "<", quot: '"' };

/**
 * An attribute value exactly as mammoth's XML parser (xmldom) delivers it: line ends normalised
 * ("\r\n", "\r", NEL and LINE SEPARATOR become "\n"), then tabs and line breaks turned into
 * spaces, then references replaced, numbers read with its own lenient parsing ("&#x41x;" is "A",
 * "&#X41;" is U+0000).
 */
function decodeAttribute(raw: string): string {
  return raw
    .replace(/\r[\n\u0085]/g, "\n")
    .replace(/[\r\u0085\u2028]/g, "\n")
    .replace(/[\t\n\r]/g, " ")
    .replace(/&#?\w+;/g, (ref) => {
      const key = ref.slice(1, -1);
      if (Object.hasOwn(XML_ENTITIES, key)) return XML_ENTITIES[key];
      if (!key.startsWith("#")) return ref;
      // xmldom's own arithmetic, kept as it is so that every number decodes as it does there.
      let code = Number.parseInt(key.slice(1).replace("x", "0x"));
      if (code <= 0xffff || Number.isNaN(code)) return String.fromCharCode(code);
      code -= 0x10000;
      return String.fromCharCode(0xd800 + (code >> 10), 0xdc00 + (code & 0x3ff));
    });
}

const NAME = "[A-Za-z_][\\w.:-]*";
const XML_DECLARATION = /\s*<\?xml(?:\s+[A-Za-z]+\s*=\s*(?:"[^"]*"|'[^']*'))*\s*\?>/y;
const SPACE = /\s*/y;
const END_TAG = new RegExp(`</${NAME}\\s*>`, "y");
const START_TAG = new RegExp(`<${NAME}((?:\\s+${NAME}\\s*=\\s*(?:"[^"<]*"|'[^'<]*'))*)\\s*/?>`, "y");
const ATTRIBUTE = new RegExp(`(${NAME})\\s*=\\s*(?:"([^"<]*)"|'([^'<]*)')`, "g");

/**
 * The attributes of every tag, when the part is written in the plain form
 * every producer uses: an XML declaration, then tags with quoted attributes
 * and only white space between them. Null for anything else (comments,
 * processing instructions, text, an attribute given twice…), which the
 * caller then reads in the most cautious way.
 *
 * Attributes are keyed by their local name: mammoth's XML parser gives an
 * attribute whose prefix is undeclared, or bound to no namespace, its bare
 * local name, so "z:Target" can stand for "Target" (the later of the two
 * wins there). A tag that gives a local name twice counts as not plain.
 */
function plainTags(xml: string): Array<Map<string, string>> | null {
  const tags: Array<Map<string, string>> = [];
  XML_DECLARATION.lastIndex = 0;
  let at = XML_DECLARATION.test(xml) ? XML_DECLARATION.lastIndex : 0;
  for (;;) {
    SPACE.lastIndex = at;
    SPACE.test(xml);
    at = SPACE.lastIndex;
    if (at >= xml.length) return tags;
    END_TAG.lastIndex = at;
    if (END_TAG.test(xml)) {
      at = END_TAG.lastIndex;
      continue;
    }
    START_TAG.lastIndex = at;
    const tag = START_TAG.exec(xml);
    if (!tag) return null;
    at = START_TAG.lastIndex;
    const attributes = new Map<string, string>();
    for (const [, name, double, single] of tag[1].matchAll(ATTRIBUTE)) {
      const local = name.slice(name.indexOf(":") + 1);
      if (attributes.has(local)) return null;
      attributes.set(local, double ?? single);
    }
    tags.push(attributes);
  }
}

/**
 * Every value of a Target attribute anywhere in the text, read without regard to structure.
 * Inside a tag, mammoth's XML parser takes every character up to U+0020, and U+0080, as space,
 * and NEL and LINE SEPARATOR as line breaks.
 */
function anyTargets(xml: string): string[] {
  const out: string[] = [];
  const value = /[\s\0-\x20\x80\x85]*=[\s\0-\x20\x80\x85]*(?:"([^"]*)"|'([^']*)')/y;
  for (let at = xml.indexOf("Target"); at !== -1; at = xml.indexOf("Target", at + 1)) {
    value.lastIndex = at + "Target".length;
    const m = value.exec(xml);
    if (m) out.push(m[1] ?? m[2]);
  }
  return out;
}

/**
 * Targets in a relationship part that may name a part mammoth parses as XML:
 * those of the document-part types, and those whose type cannot be read
 * plainly. In a part not written in the plain form, every target counts.
 */
function xmlPartTargets(xml: string): string[] {
  const tags = plainTags(xml);
  if (!tags) return anyTargets(xml);
  const out: string[] = [];
  for (const attributes of tags) {
    const target = attributes.get("Target");
    const type = attributes.get("Type");
    if (target === undefined) continue;
    if (type === undefined || type.includes("&") || XML_PART_TYPE.test(type.trim())) out.push(target);
  }
  return out;
}

const dirname = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf("/")));

/** The folder targets are relative to: that of the part "dir/_rels/part.rels" describes. */
function relationshipBase(relsName: string): string {
  const dir = dirname(relsName);
  if (dir === "_rels") return "";
  return dir.endsWith("/_rels") ? dir.slice(0, -"/_rels".length) : dir;
}

/** mammoth's `stripPrefix(joinPath(base, target), "/")`. */
function joinTarget(base: string, target: string): string {
  let parts: string[] = [];
  for (const part of [base, target].filter(Boolean)) {
    if (part.startsWith("/")) parts = [part];
    else parts.push(part);
  }
  const joined = parts.join("/");
  return joined.startsWith("/") ? joined.slice(1) : joined;
}

/** Adds the names `target`, found in a part known by `relsAliases`, may resolve to. */
function addTargetNames(target: string, relsAliases: string[], out: Set<string>): void {
  const values = new Set([target, decodeAttribute(target)]);
  for (const value of [...values]) {
    try {
      values.add(decodeURIComponent(value));
    } catch {
      /* not percent-encoded */
    }
  }
  const bases = new Set([""]);
  for (const alias of relsAliases) {
    bases.add(relationshipBase(alias));
    bases.add(dirname(alias));
  }
  for (const value of values) {
    for (const base of bases) {
      const joined = joinTarget(base, value).toLowerCase();
      out.add(joined);
      out.add(resolvePath(joined));
    }
  }
}

/* ---------------- the check ---------------- */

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
  // 0xFFFF / 0xFFFFFFFF in any of these fields make JSZip read the zip64 records, and so possibly
  // another central directory than this one; no Word document needs zip64.
  if (
    u16(eocd + 4) !== 0 ||
    u16(eocd + 6) !== 0 ||
    u16(eocd + 8) === 0xffff ||
    declaredEntries === 0xffff ||
    cdSize === 0xffffffff ||
    cdOffset === 0xffffffff
  ) {
    throw damaged();
  }
  if (declaredEntries > limits.maxEntries) throw tooBig();
  // Like JSZip, treat bytes between the directory and its end record as data prepended to the archive.
  const shift = eocd - (cdOffset + cdSize);
  if (shift < 0) throw damaged();

  /* 1. The directory: structure, names and declared sizes. */
  const entries: Entry[] = [];
  let total = 0;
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
    const externalAttributes = u32(p + 38);
    const localOffset = u32(p + 42);
    const nameEnd = p + 46 + nameLength;
    if (nameEnd > data.byteLength) throw damaged();
    if (compressedSize === 0xffffffff || uncompressedSize === 0xffffffff || localOffset === 0xffffffff) throw damaged();
    if (method !== 0 && method !== 8) throw damaged();
    // A stored entry is its own data; JSZip refuses one whose sizes disagree, after reading it all.
    if (method === 0 && compressedSize !== uncompressedSize) throw damaged();
    const centralName = data.subarray(p + 46, nameEnd);
    // Extra fields as JSZip reads them; a later field with the same id wins.
    let unicodePath: Uint8Array | undefined;
    const extraEnd = nameEnd + extraLength;
    for (let q = nameEnd; q + 4 < extraEnd && q + 4 <= data.byteLength; q += 4 + u16(q + 2)) {
      if (u16(q) === UNICODE_PATH) unicodePath = data.subarray(q + 4, Math.min(data.byteLength, q + 4 + u16(q + 2)));
    }
    p = extraEnd + commentLength;

    total += uncompressedSize;
    if (total > limits.maxTotalBytes) throw tooBig();

    // The data starts after the local header, whose name and extra field may differ from the directory's.
    // JSZip names the entry from the local header.
    const local = localOffset + shift;
    if (local + 30 > data.byteLength || u32(local) !== LOCAL_HEADER) throw damaged();
    const localNameEnd = local + 30 + u16(local + 26);
    const start = localNameEnd + u16(local + 28);
    const end = start + compressedSize;
    if (end > data.byteLength) throw damaged();
    const localName = data.subarray(local + 30, localNameEnd);
    const isDir = (externalAttributes & 0x10) !== 0 || utf8(localName).endsWith("/");
    const name = jszipName(localName, (flags & 0x800) !== 0, unicodePath, isDir);
    entries.push({ name, method, compressedSize, uncompressedSize, aliases: entryNames(name, [localName, centralName], unicodePath), start, end });
  }
  if (entries.length === 0) throw damaged();

  /** Inflates an entry with a hard cap at its declared size: one that lies about its size stops here, not in JSZip. */
  const inflated = new Map<Entry, Uint8Array>();
  const contents = (entry: Entry): Uint8Array => {
    const known = inflated.get(entry);
    if (known) return known;
    const raw = data.subarray(entry.start, entry.end);
    if (entry.method === 0) return raw;
    try {
      const out = zlib.inflateRawSync(raw, { maxOutputLength: Math.max(1, entry.uncompressedSize) });
      inflated.set(entry, out);
      return out;
    } catch (err) {
      if (err instanceof RangeError || (err as { code?: string }).code === "ERR_BUFFER_TOO_LARGE") throw tooBig();
      throw damaged();
    }
  };

  // XML parts are held to absolute sizes; Word's XML is repetitive, so its ratio says little.
  let xmlTotal = 0;
  const asXml = new Set<Entry>();
  const holdAsXml = (entry: Entry) => {
    if (asXml.has(entry)) return;
    asXml.add(entry);
    xmlTotal += entry.uncompressedSize;
    if (entry.uncompressedSize > limits.maxXmlPartBytes || xmlTotal > limits.maxXmlTotalBytes) throw tooBig();
  };

  /* 2. Parts mammoth reads by their name. */
  for (const entry of entries) if (entry.aliases.some(namedAsXml)) holdAsXml(entry);

  /* 3. Parts the relationship parts (now known to be small) name as document parts, whatever their names. */
  const named = new Set<string>();
  let targets = 0;
  for (const entry of entries) {
    if (!entry.aliases.some((alias) => alias.endsWith(".rels"))) continue;
    // mammoth decodes every part as UTF-8 and drops a byte-order mark.
    const xml = new TextDecoder("utf-8").decode(contents(entry)).replace(/^﻿/, "");
    for (const target of xmlPartTargets(xml)) {
      // A CV's relationships name a handful of document parts. Each target is looked up under
      // every name it may resolve to, so tens of thousands would only keep the parser busy.
      if (++targets > limits.maxEntries) throw tooBig();
      addTargetNames(target, entry.aliases, named);
    }
  }
  if (named.size > 0) for (const entry of entries) if (entry.aliases.some((alias) => named.has(alias))) holdAsXml(entry);

  /* 4. Everything else (pictures, fonts…) may not inflate far beyond its compressed size. */
  for (const entry of entries) {
    if (!asXml.has(entry) && entry.uncompressedSize > MB && entry.uncompressedSize > entry.compressedSize * limits.maxRatio) throw tooBig();
  }
  for (const entry of entries) {
    contents(entry);
    inflated.delete(entry);
  }
  return entries.map(({ name, method, compressedSize, uncompressedSize }) => ({ name, method, compressedSize, uncompressedSize }));
}
