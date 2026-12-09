import { Document, Packer, Paragraph, TextRun } from "docx";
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
