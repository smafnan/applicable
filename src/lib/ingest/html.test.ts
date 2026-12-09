import { describe, expect, it } from "vitest";
import { extractJobFromHtml, parseJsonLenient, parseLinkedInTitle } from "./html";

/** The repair pass as it was before it was made linear: the reference for the same results. */
function referenceRepair(text: string): unknown {
  let repaired = "";
  let inString = false;
  let escaped = false;
  for (const ch of text) {
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
      if (ch === "\n") repaired += "\\n";
      else if (ch === "\r") repaired += "\\r";
      else if (ch === "\t") repaired += "\\t";
      else repaired += ch;
      continue;
    }
    if (ch === '"') inString = true;
    if (ch === "}" || ch === "]") repaired = repaired.replace(/,\s*$/, "");
    repaired += ch;
  }
  try {
    return JSON.parse(repaired);
  } catch {
    return undefined;
  }
}

function referenceLinkedIn(title: string) {
  const m = /^(.+?) hiring (.+?) in (.+?) \| LinkedIn$/i.exec(title);
  return m ? { company: m[1], title: m[2], location: m[3] } : null;
}

/** Deterministic pseudo-random generator, so a failure can be replayed. */
function random(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

const BODY = "We are looking for a data analyst to join our growing team and own reporting for the commercial teams. ".repeat(6);

function page(head: string, body = ""): string {
  return `<!doctype html><html><head>${head}</head><body>${body}</body></html>`;
}

describe("lenient JSON-LD parsing", () => {
  it("repairs trailing commas and raw line breaks in strings", () => {
    expect(parseJsonLenient('{"a": [1, 2, ], "b": {"c": "x",\n },}')).toEqual({ a: [1, 2], b: { c: "x" } });
    expect(parseJsonLenient('{"text": "line one\nline\ttwo"}')).toEqual({ text: "line one\nline\ttwo" });
    expect(parseJsonLenient('<!--{"a": 1,}-->')).toEqual({ a: 1 });
    expect(parseJsonLenient('{"a": "x,", }')).toEqual({ a: "x," });
    expect(parseJsonLenient('{"a": "q\\"],", "b": [1, ]}')).toEqual({ a: 'q"],', b: [1] });
    expect(parseJsonLenient("[1,,]")).toBeUndefined();
  });

  it("gives the same result as the previous repair pass on random input", () => {
    const tokens = ["{", "}", "[", "]", ",", ", ", " ", "\n", "\t", " ", ":", "1", '"a"', '"b\n"', '"c\\""', '"d,"', '"e]"', "true", "\\"];
    const next = random(42);
    for (let n = 0; n < 4000; n++) {
      const length = 1 + Math.floor(next() * 14);
      const text = Array.from({ length }, () => tokens[Math.floor(next() * tokens.length)]).join("");
      let expected: unknown;
      try {
        expected = JSON.parse(text.trim());
      } catch {
        expected = referenceRepair(text.trim());
      }
      expect(parseJsonLenient(text), JSON.stringify(text)).toEqual(expected);
    }
  });

  it("repairs a large malformed block in linear time", () => {
    // ",1" × m then "]" × m used to take about m² steps: 120,000 characters took 4 s.
    const m = 200_000;
    const raw = "[".repeat(m) + "1" + ",1".repeat(m) + "]".repeat(m) + "x";
    const started = Date.now();
    expect(parseJsonLenient(raw)).toBeUndefined();
    expect(Date.now() - started).toBeLessThan(1500);
  });

  it("skips a JSON-LD block over 1 MB instead of parsing it", () => {
    const posting = { "@type": "JobPosting", title: "Data Analyst", description: BODY, filler: "x".repeat(1_100_000) };
    const job = extractJobFromHtml(page(`<script type="application/ld+json">${JSON.stringify(posting)}</script>`), "https://example.com/job");
    expect(job.source).not.toBe("json-ld");
  });

  it("still reads a normal JobPosting with a trailing comma", () => {
    const json = `{"@context": "https://schema.org", "@type": "JobPosting", "title": "Data Analyst", "hiringOrganization": {"name": "Acme"}, "description": "<p>${BODY}</p>",}`;
    const job = extractJobFromHtml(page(`<script type="application/ld+json">${json}</script>`), "https://example.com/job");
    expect(job).toMatchObject({ source: "json-ld", title: "Data Analyst", company: "Acme" });
    expect(job.text).toContain("own reporting for the commercial teams");
  });
});

describe("page titles", () => {
  it("reads a LinkedIn job title", () => {
    const job = extractJobFromHtml(
      page('<meta property="og:title" content="Acme Corp hiring Senior Data Analyst in Berlin, Germany | LinkedIn">', `<main><p>${BODY}</p></main>`),
      "https://www.linkedin.com/jobs/view/1",
    );
    expect(job).toMatchObject({ company: "Acme Corp", title: "Senior Data Analyst", location: "Berlin, Germany" });
  });

  it("splits LinkedIn titles exactly as the previous pattern did", () => {
    // "İ" lower-cases to two characters, so positions found in a lower-cased copy would be off.
    const tokens = ["Acme", "Data", " hiring ", " HIRING ", " in ", " In ", " | LinkedIn", " | linkedin", " ", "x", "in", "hiring", "İş", "İ"];
    const next = random(7);
    for (let n = 0; n < 5000; n++) {
      const length = 1 + Math.floor(next() * 9);
      const title = Array.from({ length }, () => tokens[Math.floor(next() * tokens.length)])
        .join("")
        .replace(/\s+/g, " ")
        .trim();
      expect(parseLinkedInTitle(title), JSON.stringify(title)).toEqual(referenceLinkedIn(title));
    }
  });

  it("reads LinkedIn titles with a Turkish dotted capital I", () => {
    expect(parseLinkedInTitle("İş Bankası hiring İnsan Kaynakları Uzmanı in İstanbul, Türkiye | LinkedIn")).toEqual({
      company: "İş Bankası",
      title: "İnsan Kaynakları Uzmanı",
      location: "İstanbul, Türkiye",
    });
  });

  it("handles a huge adversarial og:title quickly", () => {
    // 'x hiring y in ' repeated made the old pattern backtrack in cubic time: 11,200 characters took 0.6 s.
    const title = "x hiring y in ".repeat(40_000);
    const started = Date.now();
    const job = extractJobFromHtml(page(`<meta property="og:title" content="${title}"><title>${title}</title>`, `<main><p>${BODY}</p></main>`), "https://example.com/job");
    expect(Date.now() - started).toBeLessThan(3000);
    expect(job.title.length).toBeLessThanOrEqual(300);
  });

  it("keeps ordinary titles", () => {
    const job = extractJobFromHtml(page("<title>Job Application for Data Analyst at Acme</title>", `<main><p>${BODY}</p></main>`), "https://boards.example.com/acme/jobs/1");
    expect(job).toMatchObject({ title: "Data Analyst", company: "Acme" });
  });
});
