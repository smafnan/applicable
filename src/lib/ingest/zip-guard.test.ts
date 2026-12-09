import { crc32 } from "node:zlib";
import { Document, ExternalHyperlink, Footer, Header, ImageRun, Packer, Paragraph, TextRun } from "docx";
import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import { IngestError } from "./errors";
import { extractTextFromFile } from "./files";
import { checkZipArchive, DOCX_LIMITS } from "./zip-guard";

const CONTENT_TYPES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`;
const RELS = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`;
const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";

/** A minimal DOCX whose document.xml body is `body`, plus optional extra entries. */
async function docx(body: string, extra: Record<string, Uint8Array | string> = {}): Promise<Uint8Array> {
  const zip = new JSZip();
  zip.file("[Content_Types].xml", CONTENT_TYPES);
  zip.file("_rels/.rels", RELS);
  zip.file("word/document.xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="${W}"><w:body>${body}</w:body></w:document>`);
  for (const [name, data] of Object.entries(extra)) zip.file(name, data);
  return zip.generateAsync({ type: "uint8array", compression: "DEFLATE" });
}

/** Overwrites the uncompressed size that the central directory declares for `name`. */
function declareSize(data: Uint8Array, name: string, size: number): Uint8Array {
  const out = data.slice();
  const view = new DataView(out.buffer);
  for (let p = 0; p + 46 <= out.length; p++) {
    if (view.getUint32(p, true) !== 0x02014b50) continue;
    const nameLength = view.getUint16(p + 28, true);
    if (Buffer.from(out.subarray(p + 46, p + 46 + nameLength)).toString("latin1") === name) {
      view.setUint32(p + 24, size, true);
      return out;
    }
  }
  throw new Error(`no entry ${name}`);
}

async function failure(promise: Promise<unknown>): Promise<IngestError> {
  const err = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(IngestError);
  return err as IngestError;
}

describe("DOCX archive pre-checks", () => {
  it("passes a normal Word document through to mammoth", async () => {
    const doc = new Document({
      sections: [
        {
          children: [
            new Paragraph({ children: [new TextRun({ text: "Maya Okafor", bold: true })] }),
            new Paragraph("Senior Data Analyst at Northwind Analytics"),
            new Paragraph({ text: "Built a churn model that cut churn by 12%.", bullet: { level: 0 } }),
          ],
        },
      ],
    });
    const data = new Uint8Array(await Packer.toBuffer(doc));
    expect(() => checkZipArchive(data)).not.toThrow();
    const file = await extractTextFromFile(data, "cv.docx");
    expect(file.kind).toBe("docx");
    expect(file.text).toBe("Maya Okafor\n\nSenior Data Analyst at Northwind Analytics\n\n• Built a churn model that cut churn by 12%.");
    expect(file.warnings).toEqual([]);
  });

  it("lists the entries of a valid archive", async () => {
    const entries = checkZipArchive(await docx("<w:p><w:r><w:t>Hi</w:t></w:r></w:p>"));
    expect(entries.map((e) => e.name).sort()).toEqual(["[Content_Types].xml", "_rels/", "_rels/.rels", "word/", "word/document.xml"]);
  });

  it("refuses a 14 KB zip bomb before mammoth builds its DOM", async () => {
    // 1.5 million empty paragraphs: 9 MB of XML that used to crash the server with a fatal out-of-memory.
    const bomb = await docx("<w:p/>".repeat(1_500_000));
    expect(bomb.byteLength).toBeLessThan(40_000);
    const started = Date.now();
    const err = await failure(extractTextFromFile(bomb, "cv.docx"));
    expect(err.code).toBe("too_large");
    expect(err.message).toMatch(/unpacks to far more data than a CV holds/);
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it("passes a long, repetitive document whose XML is under the part limit, whatever its compression ratio", async () => {
    // Word output is repetitive: 5,000 formatted bullets give a 1.5 MB document.xml that deflates over 100 times.
    const bullets = Array.from(
      { length: 5000 },
      () =>
        new Paragraph({
          children: [new TextRun({ text: "Reporting: ", bold: true }), new TextRun("Led reporting for the commercial team and trained analysts.")],
          bullet: { level: 0 },
        }),
    );
    const data = new Uint8Array(await Packer.toBuffer(new Document({ sections: [{ children: bullets }] })));
    const xml = checkZipArchive(data).find((e) => e.name === "word/document.xml");
    expect(xml?.uncompressedSize).toBeGreaterThan(1024 * 1024);
    expect(xml!.uncompressedSize / xml!.compressedSize).toBeGreaterThan(DOCX_LIMITS.maxRatio);
    const file = await extractTextFromFile(data, "cv.docx");
    expect(file.text.split("\n").filter((line) => line === "• Reporting: Led reporting for the commercial team and trained analysts.")).toHaveLength(5000);
  });

  it("refuses a highly compressed picture or other non-XML part over 1 MB", async () => {
    const data = await docx("<w:p/>", { "word/media/image1.bmp": new Uint8Array(4_000_000) });
    expect(() => checkZipArchive(data)).toThrow(expect.objectContaining({ code: "too_large" }));
  });

  it("refuses an XML part over the per-part limit even at an ordinary compression ratio", async () => {
    const words = Array.from({ length: 900_000 }, (_, i) => (i * 2654435761 % 1_000_003).toString(36)).join(" ");
    const data = await docx(`<w:p><w:r><w:t>${words}</w:t></w:r></w:p>`);
    expect(() => checkZipArchive(data)).toThrow(expect.objectContaining({ code: "too_large" }));
  });

  it("refuses an entry that inflates to more than it declares", async () => {
    // Declared 1 KB, really 2 MB: the size check alone would pass it.
    const data = declareSize(await docx("<w:p/>", { "word/media/image1.bin": new Uint8Array(2_000_000) }), "word/media/image1.bin", 1000);
    const err = (() => {
      try {
        checkZipArchive(data);
        return null;
      } catch (e) {
        return e as IngestError;
      }
    })();
    expect(err?.code).toBe("too_large");
  });

  it("refuses an entry declared empty that inflates to data", async () => {
    const data = declareSize(await docx("<w:p/>", { "word/media/image1.bin": new Uint8Array(500_000) }), "word/media/image1.bin", 0);
    expect(() => checkZipArchive(data)).toThrow(expect.objectContaining({ code: "too_large" }));
  });

  it("refuses an archive whose entries add up to too much", async () => {
    const limits = { ...DOCX_LIMITS, maxTotalBytes: 1_000_000 };
    const data = await docx("<w:p/>", { "word/media/a.bin": crypto.getRandomValues(new Uint8Array(60_000)) });
    expect(() => checkZipArchive(data, limits)).not.toThrow();
    const many = await docx("<w:p/>", Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`word/media/${i}.bin`, crypto.getRandomValues(new Uint8Array(60_000))])));
    expect(() => checkZipArchive(many, limits)).toThrow(expect.objectContaining({ code: "too_large" }));
  });

  it("refuses too many entries", async () => {
    const data = await docx("<w:p/>", Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`word/x${i}.xml`, "<a/>"])));
    expect(() => checkZipArchive(data, { ...DOCX_LIMITS, maxEntries: 20 })).toThrow(expect.objectContaining({ code: "too_large" }));
  });

  it("calls a truncated or zip64 archive damaged", async () => {
    const data = await docx("<w:p><w:r><w:t>Hi</w:t></w:r></w:p>");
    expect(() => checkZipArchive(data.subarray(0, data.length - 30))).toThrow(expect.objectContaining({ code: "unsupported_file" }));
    const zip64 = data.slice();
    new DataView(zip64.buffer).setUint32(zip64.length - 22 + 16, 0xffffffff, true);
    expect(() => checkZipArchive(zip64)).toThrow(expect.objectContaining({ code: "unsupported_file" }));
    const err = await failure(extractTextFromFile(data.subarray(0, data.length - 30), "cv.docx"));
    expect(err.message).toMatch(/This Word document could not be read/);
  });
});

const PKG_RELS = "http://schemas.openxmlformats.org/package/2006/relationships";
const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

/** A relationships part with one entry per `[type, target, extra attributes]`. */
function rels(list: Array<[type: string, target: string, extra?: string]>): string {
  const items = list.map(([type, target, extra = ""], i) => `<Relationship Id="rId${i + 1}" Type="${type.includes(":") ? type : `${REL}/${type}`}" Target="${target}"${extra}/>`);
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="${PKG_RELS}">${items.join("")}</Relationships>`;
}

function documentXml(body: string): string {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="${W}"><w:body>${body}</w:body></w:document>`;
}

/** A zip of exactly these entries; entries named in `stored` are not compressed. */
async function pkg(entries: Record<string, string | Uint8Array>, stored: string[] = []): Promise<Uint8Array> {
  const zip = new JSZip();
  for (const [name, data] of Object.entries(entries)) zip.file(name, data, { compression: stored.includes(name) ? "STORE" : "DEFLATE" });
  return zip.generateAsync({ type: "uint8array" });
}

/** 9 MB of XML: 1.5 million empty paragraphs, the DOM that used to exhaust the server's memory. */
const BOMB_XML = documentXml("<w:p/>".repeat(1_500_000));
/** About 3 MB of XML that deflates at an ordinary ratio (well under 100). */
const WORDY_XML = documentXml(`<w:p><w:r><w:t>${Array.from({ length: 450_000 }, (_, i) => ((i * 2654435761) % 1_000_003).toString(36)).join(" ")}</w:t></w:r></w:p>`);

function guardError(data: Uint8Array): IngestError | null {
  try {
    checkZipArchive(data);
    return null;
  } catch (e) {
    return e as IngestError;
  }
}

/** Rewrites every header's name `from` to `to` (same length); `where` picks local headers, the central directory or both. */
function renameEntry(data: Uint8Array, from: string, to: string, where: "local" | "central"): Uint8Array {
  expect(to.length).toBe(from.length);
  const out = data.slice();
  const view = new DataView(out.buffer);
  const [sig, nameAt] = where === "local" ? [0x04034b50, 30] : [0x02014b50, 46];
  let done = 0;
  for (let p = 0; p + nameAt <= out.length; p++) {
    if (view.getUint32(p, true) !== sig) continue;
    const length = view.getUint16(p + (where === "local" ? 26 : 28), true);
    if (Buffer.from(out.subarray(p + nameAt, p + nameAt + length)).toString("latin1") === from) {
      out.set(Buffer.from(to, "latin1"), p + nameAt);
      done++;
    }
  }
  expect(done).toBe(1);
  return out;
}

/** Clears the UTF-8 name flag (bit 11) in every local and central header, as old zip tools write it. */
function clearUtf8Flags(data: Uint8Array): Uint8Array {
  const out = data.slice();
  const view = new DataView(out.buffer);
  for (let p = 0; p + 46 <= out.length; p++) {
    const sig = view.getUint32(p, true);
    if (sig === 0x04034b50) view.setUint16(p + 6, view.getUint16(p + 6, true) & ~0x800, true);
    if (sig === 0x02014b50) view.setUint16(p + 8, view.getUint16(p + 8, true) & ~0x800, true);
  }
  return out;
}

describe("DOCX parts that mammoth parses under names other than .xml", () => {
  const base = { "[Content_Types].xml": CONTENT_TYPES };

  it("refuses a 9 MB main document renamed through _rels/.rels and stored uncompressed, in the guard itself", async () => {
    const data = await pkg(
      { ...base, "_rels/.rels": rels([["officeDocument", "word/main.dat"]]), "word/main.dat": BOMB_XML, "word/document.xml": "x" },
      ["word/main.dat"],
    );
    expect(guardError(data)?.code).toBe("too_large");
    const started = Date.now();
    const err = await failure(extractTextFromFile(data, "cv.docx"));
    expect(err.code).toBe("too_large");
    expect(err.message).toMatch(/unpacks to far more data than a CV holds/);
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it("refuses a renamed main document that deflates at an ordinary ratio", async () => {
    const data = await pkg({ ...base, "_rels/.rels": rels([["officeDocument", "/word/body.bin"]]), "word/body.bin": WORDY_XML, "word/document.xml": "x" });
    expect(guardError(data)?.code).toBe("too_large");
  });

  it("refuses renamed styles, numbering, footnotes, endnotes and comments named by the main document's relationships", async () => {
    for (const type of ["styles", "numbering", "footnotes", "endnotes", "comments"]) {
      const data = await pkg({
        ...base,
        "_rels/.rels": rels([["officeDocument", "word/document.xml"]]),
        "word/document.xml": documentXml("<w:p/>"),
        "word/_rels/document.xml.rels": rels([[type, `${type}.part`]]),
        [`word/${type}.part`]: WORDY_XML,
      });
      expect(guardError(data)?.code, type).toBe("too_large");
    }
  });

  it("resolves targets as mammoth does: absolute, and relative to the folder of the part that owns the relationships", async () => {
    // The main part lives in content/; its own relationships name content/numbers.bin.
    const data = await pkg({
      ...base,
      "_rels/.rels": rels([["officeDocument", "/content/main.bin"]]),
      "content/main.bin": documentXml("<w:p/>"),
      "content/_rels/main.bin.rels": rels([["numbering", "numbers.bin"]]),
      "content/numbers.bin": WORDY_XML,
      "word/document.xml": "x",
    });
    expect(guardError(data)?.code).toBe("too_large");
  });

  it("judges an entry by the name JSZip reads from its local header, not only by the central directory's", async () => {
    // The central directory calls the part a picture; JSZip, and so mammoth, read it as word/document.xml.
    const data = renameEntry(
      await pkg({ ...base, "_rels/.rels": RELS, "word/document.xml": BOMB_XML }, ["word/document.xml"]),
      "word/document.xml",
      "word/media/aa.png",
      "central",
    );
    expect(guardError(data)?.code).toBe("too_large");
  });

  it("sees through '.' and '..' in entry names as JSZip does", async () => {
    const dots = await pkg({ ...base, "_rels/.rels": RELS, "word/document.xml/.": BOMB_XML, "word/document.xml": "x" }, ["word/document.xml/."]);
    expect(guardError(dots)?.code).toBe("too_large");
    const up = await pkg(
      { ...base, "_rels/.rels": rels([["officeDocument", "word/main.dat"]]), "word/x/../main.dat": BOMB_XML, "word/document.xml": "x" },
      ["word/x/../main.dat"],
    );
    expect(guardError(up)?.code).toBe("too_large");
  });

  it("reads names without the UTF-8 flag as UTF-8, as JSZip does", async () => {
    const data = clearUtf8Flags(
      await pkg({ ...base, "_rels/.rels": rels([["officeDocument", "word/r\u00e9sum\u00e9.dat"]]), "word/r\u00e9sum\u00e9.dat": BOMB_XML, "word/document.xml": "x" }, [
        "word/r\u00e9sum\u00e9.dat",
      ]),
    );
    expect(guardError(data)?.code).toBe("too_large");
  });

  it("decodes targets written with character references", async () => {
    const data = await pkg(
      { ...base, "_rels/.rels": rels([["officeDocument", "word&#x2F;m&#97;in.dat"]]), "word/main.dat": BOMB_XML, "word/document.xml": "x" },
      ["word/main.dat"],
    );
    expect(guardError(data)?.code).toBe("too_large");
  });

  it("treats every target of an unusually written relationships part as a document part", async () => {
    // A comment hides nothing from mammoth's XML parser, so the guard does not try to read around it.
    const tricky = rels([["image", "media/photo.png"]]).replace("<Relationship ", `<!-- " --><Relationship `);
    const data = await pkg({ ...base, "_rels/.rels": RELS, "word/document.xml": documentXml("<w:p/>"), "word/_rels/document.xml.rels": tricky, "word/media/photo.png": WORDY_XML });
    expect(guardError(data)?.code).toBe("too_large");
  });

  it("refuses an embedded mammoth style map over the part limit", async () => {
    const data = await pkg({ ...base, "_rels/.rels": RELS, "word/document.xml": documentXml("<w:p/>"), "mammoth/style-map": "p => p\n".repeat(400_000) }, [
      "mammoth/style-map",
    ]);
    expect(guardError(data)?.code).toBe("too_large");
  });

  it("calls a stored entry whose sizes disagree damaged", async () => {
    const data = declareSize(await pkg({ ...base, "_rels/.rels": RELS, "word/document.xml": documentXml("<w:p/>".repeat(1000)) }, ["word/document.xml"]), "word/document.xml", 100);
    expect(guardError(data)?.code).toBe("unsupported_file");
  });
});

describe("relationship targets read exactly as mammoth's XML parser reads them", () => {
  const base = { "[Content_Types].xml": CONTENT_TYPES };
  const OFFICE_DOCUMENT = `${REL}/officeDocument`;
  const packageRels = (attributes: string) =>
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="${PKG_RELS}"><Relationship Id="rId1" ${attributes}/></Relationships>`;

  // [what the relationship does, its attributes, the part mammoth then reads as the main document]
  const cases: Array<[string, string, string]> = [
    ["a Target with an undeclared prefix", `Type="${OFFICE_DOCUMENT}" z:Target="word/main.dat"`, "word/main.dat"],
    ["a prefixed Target after a plain one", `Type="${OFFICE_DOCUMENT}" Target="word/document.xml" z:Target="word/main.dat"`, "word/main.dat"],
    ["a Target whose prefix is bound to no namespace", `Type="${OFFICE_DOCUMENT}" xmlns:z="" z:Target="word/main.dat"`, "word/main.dat"],
    ["a prefixed Type after a plain one", `Type="${REL}/image" z:Type="${OFFICE_DOCUMENT}" Target="word/main.dat"`, "word/main.dat"],
    ["a CR LF line break in the Target", `Type="${OFFICE_DOCUMENT}" Target="word/a\r\nb.dat"`, "word/a b.dat"],
    ["a line separator in the Target", `Type="${OFFICE_DOCUMENT}" Target="word/a\u2028b.dat"`, "word/a b.dat"],
    ["CR and next-line in the Target", `Type="${OFFICE_DOCUMENT}" Target="word/a\r\u0085b.dat"`, "word/a b.dat"],
    ["a hex reference with letters after it", `Type="${OFFICE_DOCUMENT}" Target="word/m&#x41x;in.dat"`, "word/mAin.dat"],
    ["a decimal reference with letters after it", `Type="${OFFICE_DOCUMENT}" Target="word/ma&#105z;n.dat"`, "word/main.dat"],
    ["a reference with a capital X", `Type="${OFFICE_DOCUMENT}" Target="word/m&#X41;in.dat"`, "word/m\u0000in.dat"],
    // The parser takes any character up to U+0020, and U+0080, as space inside a tag, and NEL as a line break.
    ["control characters around the equals sign", `Type="${OFFICE_DOCUMENT}" Target\u0001=\u0080"word/main.dat"`, "word/main.dat"],
    ["next-line characters around the equals sign", `Type="${OFFICE_DOCUMENT}" Target\u0085=\u0085"word/main.dat"`, "word/main.dat"],
  ];

  for (const [label, attributes, part] of cases) {
    it(`caps the part named by ${label}`, async () => {
      // mammoth really reads that part as the main document…
      const readable = await pkg({
        ...base,
        "_rels/.rels": packageRels(attributes),
        [part]: documentXml("<w:p><w:r><w:t>Read by mammoth</w:t></w:r></w:p>"),
        "word/document.xml": documentXml("<w:p><w:r><w:t>Decoy</w:t></w:r></w:p>"),
      });
      expect((await extractTextFromFile(readable, "cv.docx")).text).toBe("Read by mammoth");
      // …so a 9 MB one stored uncompressed must stop at the guard.
      const bomb = await pkg({ ...base, "_rels/.rels": packageRels(attributes), [part]: BOMB_XML, "word/document.xml": documentXml("<w:p/>") }, [part]);
      expect(guardError(bomb)?.code).toBe("too_large");
    });
  }

  it("refuses quickly a relationships part that names tens of thousands of parts", async () => {
    // Each target is looked up under every name it may resolve to; a CV's relationships name a handful of document parts.
    const many = Array.from({ length: 60_000 }, (_, i) => `<Relationship Target="${i.toString(36)}"/>`).join("");
    const relsXml = `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="${PKG_RELS}">${many}</Relationships>`;
    const data = await pkg({ ...base, "_rels/.rels": RELS, "word/document.xml": documentXml("<w:p/>"), "word/_rels/document.xml.rels": relsXml });
    const started = Date.now();
    expect(guardError(data)?.code).toBe("too_large");
    expect(Date.now() - started).toBeLessThan(1000);
  });

  it("still passes a document whose relationships list thousands of links and pictures", async () => {
    const links = Array.from({ length: 3000 }, (_, i): [string, string, string] => ["hyperlink", `https://example.com/${i}?a=1&amp;b=2`, ' TargetMode="External"']);
    const pictures = Array.from({ length: 500 }, (_, i): [string, string] => ["image", `media/image${i}.png`]);
    const data = await pkg({
      ...base,
      "_rels/.rels": RELS,
      "word/document.xml": documentXml("<w:p><w:r><w:t>Maya Okafor</w:t></w:r></w:p>"),
      "word/_rels/document.xml.rels": rels([["styles", "styles.xml"], ...links, ...pictures]),
    });
    expect(guardError(data)).toBeNull();
    expect((await extractTextFromFile(data, "cv.docx")).text).toBe("Maya Okafor");
  });
});

describe("archives that JSZip reads through a zip64 record", () => {
  /**
   * Stored entries, a central directory listing `shown`, and a second one listing `hidden` that
   * JSZip reads instead, because the end record's count of entries on this disk is 0xFFFF (zip64).
   */
  function twoDirectories(shown: Record<string, string>, hidden: Record<string, string>): Uint8Array {
    const chunks: Buffer[] = [];
    let at = 0;
    const put = (bytes: Buffer) => {
      chunks.push(bytes);
      at += bytes.length;
    };
    /** Writes the entry's local header and data; returns its directory record. */
    const entry = (name: string, text: string): Buffer => {
      const [n, d, local, central] = [Buffer.from(name), Buffer.from(text), Buffer.alloc(30), Buffer.alloc(46)];
      local.writeUInt32LE(0x04034b50, 0);
      local.writeUInt32LE(crc32(d), 14);
      local.writeUInt32LE(d.length, 18);
      local.writeUInt32LE(d.length, 22);
      local.writeUInt16LE(n.length, 26);
      central.writeUInt32LE(0x02014b50, 0);
      central.writeUInt32LE(crc32(d), 16);
      central.writeUInt32LE(d.length, 20);
      central.writeUInt32LE(d.length, 24);
      central.writeUInt16LE(n.length, 28);
      central.writeUInt32LE(at, 42);
      put(Buffer.concat([local, n, d]));
      return Buffer.concat([central, n]);
    };
    const shownDirectory = Buffer.concat(Object.entries(shown).map(([name, text]) => entry(name, text)));
    const hiddenDirectory = Buffer.concat(Object.entries(hidden).map(([name, text]) => entry(name, text)));
    const shownAt = at;
    put(shownDirectory);
    put(Buffer.alloc(4)); // ends the shown directory
    const hiddenAt = at;
    put(hiddenDirectory);
    const zip64End = Buffer.alloc(56);
    zip64End.writeUInt32LE(0x06064b50, 0);
    zip64End.writeBigUInt64LE(44n, 4);
    zip64End.writeBigUInt64LE(BigInt(Object.keys(hidden).length), 24);
    zip64End.writeBigUInt64LE(BigInt(Object.keys(hidden).length), 32);
    zip64End.writeBigUInt64LE(BigInt(hiddenDirectory.length), 40);
    zip64End.writeBigUInt64LE(BigInt(hiddenAt), 48);
    const zip64EndAt = at;
    put(zip64End);
    const locator = Buffer.alloc(20);
    locator.writeUInt32LE(0x07064b50, 0);
    locator.writeBigUInt64LE(BigInt(zip64EndAt), 8);
    locator.writeUInt32LE(1, 16);
    put(locator);
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(0xffff, 8);
    end.writeUInt16LE(Object.keys(shown).length, 10);
    end.writeUInt32LE(at - shownAt, 12);
    end.writeUInt32LE(shownAt, 16);
    put(end);
    return new Uint8Array(Buffer.concat(chunks));
  }

  it("calls damaged an archive whose end record sends JSZip to a directory the guard does not read", async () => {
    const shared = { "[Content_Types].xml": CONTENT_TYPES, "_rels/.rels": RELS };
    const shown = { ...shared, "word/document.xml": documentXml("<w:p><w:r><w:t>Decoy</w:t></w:r></w:p>") };
    const readable = twoDirectories(shown, { ...shared, "word/document.xml": documentXml("<w:p><w:r><w:t>Hidden</w:t></w:r></w:p>") });
    // JSZip, and so mammoth, read the second directory.
    expect(await (await JSZip.loadAsync(readable)).file("word/document.xml")?.async("string")).toContain("Hidden");
    expect(guardError(readable)?.code).toBe("unsupported_file");
    const bomb = twoDirectories(shown, { ...shared, "word/document.xml": BOMB_XML });
    expect(guardError(bomb)?.code).toBe("unsupported_file");
    const started = Date.now();
    expect((await failure(extractTextFromFile(bomb, "cv.docx"))).code).toBe("unsupported_file");
    expect(Date.now() - started).toBeLessThan(2000);
  });
});

describe("ordinary Word documents with large pictures and fonts still pass", () => {
  /** Incompressible bytes behind a PNG signature: a photo's size and ratio. */
  function photo(bytes: number): Uint8Array {
    const data = new Uint8Array(bytes);
    for (let i = 0; i < bytes; i += 65536) crypto.getRandomValues(data.subarray(i, Math.min(bytes, i + 65536)));
    data.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    return data;
  }

  it("passes a docx-package document with a 3 MB photo, a header, a footer and a link", async () => {
    const doc = new Document({
      sections: [
        {
          headers: { default: new Header({ children: [new Paragraph("Maya Okafor — CV")] }) },
          footers: { default: new Footer({ children: [new Paragraph("Page 1")] }) },
          children: [
            new Paragraph({ children: [new ImageRun({ type: "png", data: photo(3_000_000), transformation: { width: 120, height: 120 } })] }),
            new Paragraph({ children: [new TextRun({ text: "Maya Okafor", bold: true })] }),
            new Paragraph({ children: [new ExternalHyperlink({ link: "https://linkedin.com/in/maya", children: [new TextRun("linkedin.com/in/maya")] })] }),
          ],
        },
      ],
    });
    const data = new Uint8Array(await Packer.toBuffer(doc));
    const entries = checkZipArchive(data);
    expect(entries.some((e) => /^word\/media\//.test(e.name) && e.uncompressedSize >= 3_000_000)).toBe(true);
    const file = await extractTextFromFile(data, "cv.docx");
    expect(file.text).toContain("Maya Okafor");
    expect(file.text).toContain("linkedin.com/in/maya");
  });

  it("passes a package laid out as Word writes it, with embedded fonts and photos over 2 MB", async () => {
    const wordRels = rels([
      ["styles", "styles.xml"],
      ["settings", "settings.xml"],
      ["webSettings", "webSettings.xml"],
      ["fontTable", "fontTable.xml"],
      ["theme", "theme/theme1.xml"],
      ["numbering", "numbering.xml"],
      ["footnotes", "footnotes.xml"],
      ["endnotes", "endnotes.xml"],
      ["header", "header1.xml"],
      ["image", "media/image1.jpeg"],
      ["hyperlink", "https://www.linkedin.com/in/maya-okafor?x=1&amp;y=2", ' TargetMode="External"'],
      ["customXml", "../customXml/item1.xml"],
    ]);
    const data = await pkg({
      "[Content_Types].xml": CONTENT_TYPES,
      "_rels/.rels": rels([
        ["officeDocument", "word/document.xml"],
        ["http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties", "docProps/core.xml"],
        ["extended-properties", "docProps/app.xml"],
        ["http://schemas.openxmlformats.org/package/2006/relationships/metadata/thumbnail", "docProps/thumbnail.emf"],
      ]),
      "word/document.xml": documentXml(`<w:p><w:r><w:t>Maya Okafor</w:t></w:r></w:p><w:p><w:r><w:t>Senior Data Analyst</w:t></w:r></w:p>`),
      "word/_rels/document.xml.rels": wordRels,
      "word/styles.xml": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles xmlns:w="${W}"/>`,
      "word/fontTable.xml": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:fonts xmlns:w="${W}"/>`,
      "word/_rels/fontTable.xml.rels": rels([
        ["font", "fonts/font1.odttf"],
        ["font", "fonts/font2.odttf"],
      ]),
      "word/fonts/font1.odttf": photo(2_300_000),
      "word/fonts/font2.odttf": photo(200_000),
      "word/media/image1.jpeg": photo(3_000_000),
      "word/header1.xml": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:hdr xmlns:w="${W}"/>`,
      "word/_rels/header1.xml.rels": rels([["image", "media/image1.jpeg"]]),
      "docProps/thumbnail.emf": photo(2_200_000),
      "customXml/item1.xml": "<b:Sources xmlns:b=\"http://schemas.openxmlformats.org/officeDocument/2006/bibliography\"/>",
    });
    expect(data.byteLength).toBeLessThan(10 * 1024 * 1024);
    expect(() => checkZipArchive(data)).not.toThrow();
    const file = await extractTextFromFile(data, "cv.docx");
    expect(file.text).toBe("Maya Okafor\n\nSenior Data Analyst");
  });
});
