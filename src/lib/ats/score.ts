/**
 * Deterministic ATS / recruiter-search score for a CV against one job.
 * Same input, same score: no AI involved. Four categories:
 *   keywords (45)  – does the CV contain what the posting asks for?
 *   placement (20) – are the keywords where parsers and recruiters weigh them?
 *   format (15)    – can a parser read the document reliably?
 *   content (20)   – is the writing specific, quantified and concise?
 */
import type { DesignSpec } from "@/lib/design/spec";
import { sectionTitle, visibleSections } from "@/lib/resume";
import type {
  AtsCategory,
  AtsCheck,
  AtsReport,
  JobAnalysis,
  JobKeyword,
  KeywordCoverage,
  KeywordMatch,
  ResumeDoc,
  ResumeZone,
  SectionKind,
} from "@/lib/types";
import { RESUME_ZONES } from "@/lib/types";
import { findKeyword, indexText } from "./match";
import { countWords, tokenizeDetailed } from "./normalize";
import { resumeZones } from "./text";

export const CATEGORY_WEIGHTS: Record<AtsCategory, number> = { keywords: 45, placement: 20, format: 15, content: 20 };

export interface ScoreOptions {
  /** Profile ↔ job matches: lets suggestions tell "add it" from "that's a real gap". */
  matches?: KeywordMatch[];
  /** The design the CV will be exported with, for the layout check. */
  design?: Pick<DesignSpec, "layout" | "header" | "ats">;
}

interface Scored extends AtsCheck {
  fix: string;
}

const HARD = new Set(["hard_skill", "tool", "methodology", "certification", "domain", "language"]);
const VARIANT_CREDIT = 0.85;

const HEADINGS: Record<SectionKind, string[]> = {
  summary: ["summary", "professional summary", "profile", "professional profile", "about", "about me", "career summary", "executive summary", "objective", "career objective", "personal statement", "personal profile"],
  experience: ["experience", "work experience", "professional experience", "employment history", "work history", "employment", "career history", "relevant experience"],
  education: ["education", "education and training", "education & training", "academic background", "academic qualifications", "qualifications", "education and qualifications"],
  skills: ["skills", "technical skills", "core skills", "key skills", "core competencies", "competencies", "skills & tools", "skills and tools", "areas of expertise", "professional skills", "expertise", "skills & expertise"],
  projects: ["projects", "selected projects", "key projects", "personal projects", "project experience", "relevant projects"],
  certifications: ["certifications", "certificates", "licenses & certifications", "licenses and certifications", "certifications & licenses", "professional certifications", "training & certifications", "courses", "training", "certifications and training"],
  languages: ["languages", "language skills"],
};

const WEAK_OPENERS = /^(responsible for|duties included?|worked on|worked with|helped|assisted( with| in)?|tasked with|in charge of|participated in|involved in|was |were |i |my |we |our )/i;
const CLICHES = [
  "team player", "hard-working", "hardworking", "hard worker", "results-driven", "results-oriented", "result-oriented",
  "go-getter", "detail-oriented", "self-motivated", "self-starter", "think outside the box", "synergy", "dynamic individual",
  "proven track record", "highly motivated", "passionate about", "excellent communication skills", "fast learner",
  "strong work ethic", "go above and beyond", "seasoned professional", "guru", "ninja", "rockstar",
];
const QUANT_RE = /[$€£¥₹]\s?\d|\d+(?:[.,]\d+)?\s?(?:%|percent\b|k\b|m\b|bn\b|x\b|\+)|(?<![\p{L}\d])(?!(?:19|20)\d{2}(?!\d))\d+(?:[.,]\d+)*(?![\p{L}\d])/iu;
const ODD_CHARS = /[─-╿▀-▟-�]|\p{Extended_Pictographic}/u;
const TITLE_STOP = new Set(["of", "and", "the", "a", "an", "for", "in", "to", "at", "with", "m", "f", "d", "w", "x", "remote", "hybrid"]);

const pct = (n: number) => `${Math.round(n * 100)}%`;
const quote = (terms: string[], max = 4) =>
  terms.slice(0, max).map((t) => `“${t}”`).join(", ") + (terms.length > max ? ` and ${terms.length - max} more` : "");
const statusFor = (score: number, pass: number, warn: number): AtsCheck["status"] =>
  score >= pass ? "pass" : score >= warn ? "warn" : "fail";

function check(
  id: string,
  category: AtsCategory,
  label: string,
  weight: number,
  score: number,
  thresholds: [number, number],
  detail: string,
  fix = "",
): Scored {
  const s = Math.max(0, Math.min(1, score));
  return { id, category, label, weight, score: s, status: statusFor(s, thresholds[0], thresholds[1]), detail, fix };
}

export function isEnglish(language: string | undefined): boolean {
  const l = (language ?? "").trim().toLowerCase();
  return !l || l.startsWith("en") || l === "english";
}

export function coverageFor(zones: Record<ResumeZone, string>, keywords: JobKeyword[]): KeywordCoverage[] {
  const indexed = RESUME_ZONES.filter((z) => zones[z].trim()).map((z) => [z, indexText(zones[z])] as const);
  return keywords.map((k) => {
    let count = 0;
    let exact = false;
    const found: ResumeZone[] = [];
    for (const [zone, idx] of indexed) {
      const hit = findKeyword(idx, k);
      if (hit.count === 0) continue;
      count += hit.count;
      exact ||= hit.exactCount > 0;
      found.push(zone);
    }
    return {
      keywordId: k.id,
      term: k.term,
      category: k.category,
      importance: k.importance,
      weight: k.weight,
      found: count > 0,
      matchType: count === 0 ? "none" : exact ? "exact" : "variant",
      count,
      zones: found,
    };
  });
}

function cleanTitle(title: string): string {
  return title
    .replace(/\([^)]*\)/g, " ")
    .split(/\s[-–—|@]\s|\s+at\s+/i)[0]
    .replace(/\s+/g, " ")
    .trim();
}

export function scoreResume(
  resume: ResumeDoc,
  analysis: Pick<JobAnalysis, "keywords" | "title" | "language">,
  opts: ScoreOptions = {},
): AtsReport {
  const zones = resumeZones(resume);
  const keywords = analysis.keywords;
  const coverage = coverageFor(zones, keywords);
  const english = isEnglish(analysis.language);
  const checks: Scored[] = [];

  const bullets = [
    ...resume.experience.flatMap((x) => x.bullets),
    ...resume.projects.flatMap((p) => p.bullets),
    ...resume.custom.flatMap((s) => s.items.flatMap((i) => i.bullets)),
  ]
    .map((b) => b.trim())
    .filter(Boolean);
  const quantified = bullets.filter((b) => QUANT_RE.test(b)).length;
  const bodyText = RESUME_ZONES.map((z) => zones[z]).join("\n");
  const wordCount = countWords(bodyText);
  const must = coverage.filter((c) => c.importance === "must");
  const preferred = coverage.filter((c) => c.importance === "preferred");
  const found = coverage.filter((c) => c.found);
  const missing = coverage.filter((c) => !c.found);

  /* ---------------------------- keywords ---------------------------- */
  if (keywords.length > 0) {
    const total = coverage.reduce((s, c) => s + c.weight, 0) || 1;
    const got = coverage.reduce((s, c) => s + c.weight * (c.matchType === "exact" ? 1 : c.matchType === "variant" ? VARIANT_CREDIT : 0), 0);
    const weighted = got / total;
    checks.push(
      check("kw-coverage", "keywords", "Keyword coverage", 6, weighted, [0.75, 0.5],
        `Your CV contains ${found.length} of ${coverage.length} keywords from the posting (${pct(weighted)} weighted by importance).`,
        missing.length ? `Cover more of the posting's keywords where they are true for you: ${quote(missing.slice().sort((a, b) => b.weight - a.weight).map((c) => c.term), 5)}.` : ""),
    );
    if (must.length > 0) {
      const covered = must.filter((c) => c.found);
      const gaps = must.filter((c) => !c.found).map((c) => c.term);
      checks.push(
        check("kw-must", "keywords", "Must-have requirements", 5, covered.length / must.length, [0.8, 0.6],
          gaps.length === 0
            ? `All ${must.length} must-have keywords are in your CV.`
            : `${covered.length} of ${must.length} must-have keywords are in your CV. Missing: ${quote(gaps, 6)}.`,
          ""),
      );
    }
    if (found.length > 0) {
      const variantOnly = found.filter((c) => c.matchType === "variant");
      checks.push(
        check("kw-exact", "keywords", "Posting's own wording", 1.5, 1 - variantOnly.length / found.length, [0.75, 0.5],
          variantOnly.length === 0
            ? "Matched keywords use the same wording as the posting."
            : `${variantOnly.length} keyword${variantOnly.length === 1 ? " appears" : "s appear"} only in a different wording than the posting uses: ${quote(variantOnly.map((c) => c.term))}.`,
          variantOnly.length ? `Use the posting's exact wording for ${quote(variantOnly.map((c) => c.term))}: literal-match filters and recruiter searches look for those exact words.` : ""),
      );
    }
    const limit = Math.max(5, Math.round(wordCount / 90));
    const stuffed = coverage.filter((c) => c.count > limit && c.term.length > 2);
    checks.push(
      check("kw-stuffing", "keywords", "Natural keyword use", 1.5, 1 - stuffed.length * 0.34, [0.99, 0.6],
        stuffed.length === 0
          ? "No keyword is repeated often enough to look like stuffing."
          : `${quote(stuffed.map((c) => `${c.term} ×${c.count}`))} repeated unusually often.`,
        stuffed.length ? `Reduce repetition of ${quote(stuffed.map((c) => c.term))}: recruiters and newer ATS penalise keyword stuffing.` : ""),
    );
  }

  /* ---------------------------- placement --------------------------- */
  const title = cleanTitle(analysis.title);
  if (title) {
    const want = tokenizeDetailed(title).filter((t) => !TITLE_STOP.has(t.norm));
    if (want.length > 0) {
      const share = (text: string) => {
        const have = new Set(tokenizeDetailed(text).map((t) => t.stem));
        return want.filter((t) => have.has(t.stem)).length / want.length;
      };
      const phrase = { term: title };
      const inHeadline = zones.headline ? findKeyword(zones.headline, phrase).count > 0 : false;
      const inSummary = zones.summary ? findKeyword(zones.summary, phrase).count > 0 : false;
      const score = inHeadline ? 1 : Math.max(inSummary ? 0.75 : 0, share(zones.headline) * 0.85, share(`${zones.headline}\n${zones.summary}`) * 0.6);
      checks.push(
        check("pl-title", "placement", "Job title match", 3, score, [0.85, 0.5],
          inHeadline
            ? `Your headline carries the job title “${title}”.`
            : inSummary
              ? `The job title “${title}” is in your summary but not in your headline.`
              : `The job title “${title}” does not appear in your headline or summary.`,
          inHeadline ? "" : `Put the target title “${title}” in your headline, if it honestly describes the work you do: title match is the strongest single signal in recruiter search.`),
      );
    }
  }
  if (found.length > 0) {
    const top = found.slice().sort((a, b) => b.weight - a.weight);
    const target = Math.min(5, found.length);
    const inTop = top.filter((c) => c.zones.includes("headline") || c.zones.includes("summary"));
    checks.push(
      check("pl-summary", "placement", "Keywords up front", 3, zones.summary || zones.headline ? inTop.length / target : 0, [0.8, 0.4],
        zones.summary
          ? `${inTop.length} job keyword${inTop.length === 1 ? "" : "s"} in your headline and summary (aim for ${target} of the most important).`
          : "There is no summary: the top of the page is where parsers and recruiters look first.",
        inTop.length >= target ? "" : `Work your strongest matching keywords into the summary: ${quote(top.filter((c) => !inTop.includes(c)).map((c) => c.term))}.`),
    );
    const hard = found.filter((c) => HARD.has(c.category));
    if (hard.length > 0) {
      const listed = hard.filter((c) => c.zones.includes("skills") || c.zones.includes("certifications") || (c.category === "language" && c.zones.includes("other")));
      const unlisted = hard.filter((c) => !listed.includes(c));
      checks.push(
        check("pl-skills", "placement", "Skills section", 2, listed.length / hard.length, [0.7, 0.4],
          `${listed.length} of ${hard.length} matched skills and tools are listed in your skills section.`,
          unlisted.length ? `List ${quote(unlisted.map((c) => c.term))} in your skills section: many ATS read skills from that section first.` : ""),
      );
      const proven = hard.filter((c) => c.zones.includes("experience") || c.zones.includes("projects"));
      const unproven = hard.filter((c) => !proven.includes(c) && c.importance !== "bonus");
      checks.push(
        check("pl-context", "placement", "Skills shown in context", 3, Math.min(1, proven.length / hard.length / 0.7), [0.85, 0.5],
          `${proven.length} of ${hard.length} matched skills appear inside your experience or projects, not only in a list.`,
          unproven.length ? `Show ${quote(unproven.map((c) => c.term))} in a real bullet (what you did with it and the result), not only in the skills list.` : ""),
      );
    }
    const recent = resume.experience[0];
    if (recent && zones.experience) {
      const recentIdx = indexText([recent.title, recent.description, ...recent.bullets].join("\n"));
      const n = keywords.filter((k) => findKeyword(recentIdx, k).count > 0).length;
      const targetRecent = Math.max(1, Math.min(5, Math.ceil(found.length * 0.3)));
      checks.push(
        check("pl-recent", "placement", "Most recent role", 1.5, n / targetRecent, [0.99, 0.5],
          `Your most recent role mentions ${n} job keyword${n === 1 ? "" : "s"} (aim for at least ${targetRecent}).`,
          n >= targetRecent ? "" : "Lead your most recent role with the work most relevant to this job: recency carries extra weight."),
      );
    }
  }

  /* ----------------------------- format ----------------------------- */
  const c = resume.contact;
  const contactParts: Array<[string, boolean]> = [
    ["full name", !!c.fullName.trim()],
    ["email", /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(c.email.trim())],
    ["phone", c.phone.replace(/\D/g, "").length >= 7],
    ["location", !!c.location.trim()],
  ];
  const missingContact = contactParts.filter(([, ok]) => !ok).map(([n]) => n);
  checks.push(
    check("fmt-contact", "format", "Contact details", 3, 1 - missingContact.length / contactParts.length, [0.99, 0.7],
      missingContact.length === 0 ? "Name, email, phone and location are all present." : `Missing or invalid: ${missingContact.join(", ")}.`,
      missingContact.length ? `Add your ${missingContact.join(", ")}: applications are filtered and contacted by these fields.` : ""),
  );
  const visible = visibleSections(resume);
  const essentials: Array<[string, boolean]> = [
    ["work experience", visible.includes("experience") || visible.includes("projects")],
    ["education", visible.includes("education")],
    ["skills", visible.includes("skills")],
  ];
  const missingSections = essentials.filter(([, ok]) => !ok).map(([n]) => n);
  checks.push(
    check("fmt-sections", "format", "Core sections", 2, 1 - missingSections.length / essentials.length, [0.99, 0.6],
      missingSections.length === 0 ? "Experience, education and skills sections are present." : `Missing section: ${missingSections.join(", ")}.`,
      missingSections.length ? `Add a ${missingSections.join(" and ")} section: parsers expect it.` : ""),
  );
  if (english) {
    const odd = visible
      .filter((k) => !k.startsWith("custom:"))
      .map((k) => [k as SectionKind, sectionTitle(resume, k)] as const)
      .filter(([k, t]) => !HEADINGS[k].includes(t.trim().toLowerCase().replace(/\s+/g, " ")));
    const standard = visible.filter((k) => !k.startsWith("custom:")).length || 1;
    checks.push(
      check("fmt-headings", "format", "Standard headings", 2, 1 - odd.length / standard, [0.99, 0.6],
        odd.length === 0 ? "Section headings use names every ATS recognises." : `Unusual heading${odd.length === 1 ? "" : "s"}: ${quote(odd.map(([, t]) => t))}.`,
        odd.length ? `Rename ${quote(odd.map(([, t]) => t))} to a standard heading (for example “Work Experience”, “Education”, “Skills”) so parsers file the content correctly.` : ""),
    );
  }
  if (resume.experience.length > 0) {
    const shape = (d: string) =>
      /present|current|now|today|ongoing/i.test(d) ? "now" : /^\s*\p{L}{3,}\.?\s+\d{4}\s*$/u.test(d) ? "mon-yyyy" : /^\s*\d{1,2}[/.-]\d{4}\s*$/.test(d) ? "mm-yyyy" : /^\s*\d{4}\s*$/.test(d) ? "yyyy" : /\d{4}/.test(d) ? "other" : "none";
    const noStart = resume.experience.filter((x) => shape(x.startDate) === "none" || shape(x.startDate) === "now");
    const shapes = new Set(resume.experience.flatMap((x) => [shape(x.startDate), shape(x.endDate)]).filter((s) => s !== "now" && s !== "none"));
    const score = 1 - noStart.length / resume.experience.length - (shapes.size > 1 ? 0.25 : 0);
    checks.push(
      check("fmt-dates", "format", "Dates", 2, score, [0.99, 0.6],
        noStart.length ? `${noStart.length} role${noStart.length === 1 ? " has" : "s have"} no readable start date.` : shapes.size > 1 ? "Dates are written in mixed formats." : "Every role has dates in one consistent format.",
        noStart.length ? "Give every role a start and end date (for example “Mar 2021 – Present”): ATS compute your years of experience from them." : shapes.size > 1 ? "Write all dates in one format, for example “Mar 2021”." : ""),
    );
  }
  {
    const score = wordCount < 150 ? 0.2 : wordCount < 300 ? 0.65 : wordCount <= 1000 ? 1 : wordCount <= 1300 ? 0.7 : 0.4;
    checks.push(
      check("fmt-length", "format", "Length", 2, score, [0.99, 0.6],
        `The CV is ${wordCount} words${wordCount < 300 ? ": thin for most roles" : wordCount > 1000 ? ": long for a recruiter's first read" : ", a good length"}.`,
        wordCount < 300 ? "Add more detail on what you did and achieved in each role (aim for 400–800 words)." : wordCount > 1000 ? "Trim older or less relevant detail (aim for 400–800 words, two pages at most)." : ""),
    );
  }
  {
    const everything = `${c.fullName}\n${bodyText}`;
    const bad = ODD_CHARS.test(everything);
    checks.push(
      check("fmt-chars", "format", "Parser-safe characters", 1, bad ? 0.4 : 1, [0.99, 0.6],
        bad ? "The text contains emoji or special symbols that some parsers turn into garbage." : "No symbols that confuse parsers.",
        bad ? "Remove emoji and decorative symbols from the CV text." : ""),
    );
  }
  if (opts.design) {
    const d = opts.design;
    let score = d.layout.type === "single" ? 1 : 0.85;
    if (d.header.photo !== "none") score -= 0.2;
    if (d.ats.safety === "medium") score = Math.min(score, 0.8);
    if (d.ats.safety === "low") score = Math.min(score, 0.5);
    checks.push(
      check("fmt-layout", "format", "Layout", 2, score, [0.95, 0.7],
        d.layout.type === "single"
          ? "Single-column layout: the safest structure for every ATS."
          : "Two-column layout: text is exported in reading order, but a few older parsers still mix columns.",
        score >= 0.95 ? "" : d.header.photo !== "none" ? "For online application forms, use a design without a photo and with a single column, or upload the ATS-safe Word export." : "For online application forms, upload the ATS-safe Word export or switch to a single-column design."),
    );
  }

  /* ----------------------------- content ---------------------------- */
  {
    const words = countWords(resume.summary);
    const on = visible.includes("summary");
    const score = !on || words === 0 ? 0 : words < 20 ? 0.5 : words <= 95 ? 1 : words <= 130 ? 0.7 : 0.4;
    checks.push(
      check("ct-summary", "content", "Summary", 2, score, [0.99, 0.5],
        words === 0 || !on ? "No summary." : `Summary is ${words} words${words < 20 ? ": too short to position you" : words > 95 ? ": too long to scan" : ""}.`,
        words === 0 || !on ? "Add a 3–4 line summary that names your role, years of experience and strongest matching skills." : words < 20 ? "Extend the summary to 40–80 words." : words > 95 ? "Cut the summary to 40–80 words." : ""),
    );
  }
  if (resume.experience.length > 0) {
    const okCount = resume.experience.filter((x) => { const n = x.bullets.filter((b) => b.trim()).length; return n >= 2 && n <= 8; }).length;
    const okLength = bullets.filter((b) => { const n = countWords(b); return n >= 6 && n <= 38; }).length;
    const score = bullets.length === 0 ? 0 : (okCount / resume.experience.length + okLength / bullets.length) / 2;
    const longest = bullets.filter((b) => countWords(b) > 38).length;
    checks.push(
      check("ct-bullets", "content", "Bullet points", 2.5, score, [0.85, 0.5],
        bullets.length === 0 ? "Your roles have no bullet points." : `${bullets.length} bullets; ${okCount} of ${resume.experience.length} roles have 2–8 bullets${longest ? `; ${longest} bullet${longest === 1 ? " is" : "s are"} longer than two lines` : ""}.`,
        bullets.length === 0 ? "Describe each role with 3–6 bullet points: parsers and recruiters read bullets far better than paragraphs." : score < 0.85 ? "Keep 3–6 bullets per role, each one or two lines long." : ""),
    );
  }
  if (bullets.length > 0) {
    const share = quantified / bullets.length;
    checks.push(
      check("ct-quantified", "content", "Measurable results", 3, share / 0.35, [0.99, 0.45],
        `${quantified} of ${bullets.length} bullets include a number.`,
        share >= 0.35 ? "" : "Add real figures to more bullets (team size, volume, money, time saved, % change). Only use numbers you can stand behind."),
    );
    if (english) {
      const weak = bullets.filter((b) => WEAK_OPENERS.test(b));
      checks.push(
        check("ct-verbs", "content", "Strong openings", 2, 1 - (weak.length / bullets.length) * 2.5, [0.9, 0.5],
          weak.length === 0 ? "Bullets open with action verbs." : `${weak.length} bullet${weak.length === 1 ? " opens" : "s open"} weakly (for example “${weak[0].split(/\s+/).slice(0, 3).join(" ")}…”).`,
          weak.length ? "Start bullets with a direct action verb (Led, Built, Reduced…) instead of “Responsible for” or “Helped”." : ""),
      );
      const first = new Map<string, number>();
      for (const b of bullets) {
        const w = b.split(/\s+/)[0]?.toLowerCase().replace(/[^\p{L}]/gu, "");
        if (w) first.set(w, (first.get(w) ?? 0) + 1);
      }
      const [topWord, topCount] = [...first.entries()].sort((a, b) => b[1] - a[1])[0] ?? ["", 0];
      const tooMany = topCount > Math.max(3, Math.ceil(bullets.length * 0.2));
      checks.push(
        check("ct-variety", "content", "Varied wording", 1, tooMany ? 0.5 : 1, [0.99, 0.4],
          tooMany ? `${topCount} bullets start with “${topWord}”.` : "Bullet openings are varied.",
          tooMany ? `Vary your verbs: ${topCount} bullets start with “${topWord}”.` : ""),
      );
    }
  }
  if (english) {
    const lower = bodyText.toLowerCase();
    const hits = CLICHES.filter((p) => lower.includes(p));
    const firstPerson = (bodyText.match(/(^|[\s(])(I|my|me)(?=[\s,.'’])/gm) ?? []).filter((m) => /I|my|me/.test(m)).length;
    const penalties = hits.length + (firstPerson > 2 ? 1 : 0);
    checks.push(
      check("ct-fillers", "content", "No filler", 1.5, 1 - penalties * 0.25, [0.99, 0.5],
        penalties === 0 ? "No clichés or first-person filler." : [hits.length ? `Clichés: ${quote(hits)}` : "", firstPerson > 2 ? "written in first person (“I”, “my”)" : ""].filter(Boolean).join("; ") + ".",
        penalties === 0 ? "" : hits.length ? `Replace ${quote(hits)} with evidence: a concrete result shows the trait better than the label.` : "Drop “I” and “my”: CV bullets read stronger without a subject."),
    );
  }

  /* ------------------------------ totals ---------------------------- */
  const breakdown = { keywords: 0, placement: 0, format: 0, content: 0 } as Record<AtsCategory, number>;
  let totalWeight = 0;
  let total = 0;
  const catWeight = new Map<AtsCategory, number>();
  for (const cat of Object.keys(CATEGORY_WEIGHTS) as AtsCategory[]) {
    const own = checks.filter((k) => k.category === cat);
    const w = own.reduce((s, k) => s + k.weight, 0);
    catWeight.set(cat, w);
    if (w === 0) continue;
    const score = own.reduce((s, k) => s + k.score * k.weight, 0) / w;
    breakdown[cat] = Math.round(score * 100);
    total += score * CATEGORY_WEIGHTS[cat];
    totalWeight += CATEGORY_WEIGHTS[cat];
  }
  const score = totalWeight ? Math.round((total / totalWeight) * 100) : 0;

  /* ---------------------------- suggestions ------------------------- */
  const suggestions: string[] = [];
  if (missing.length > 0) {
    const byWeight = missing.slice().sort((a, b) => b.weight - a.weight);
    if (opts.matches) {
      const status = new Map(opts.matches.map((m) => [m.keywordId, m.status]));
      const usable = byWeight.filter((k) => (status.get(k.keywordId) ?? "missing") !== "missing");
      const gaps = byWeight.filter((k) => (status.get(k.keywordId) ?? "missing") === "missing" && k.importance !== "bonus");
      if (usable.length) suggestions.push(`Your profile backs up ${quote(usable.map((k) => k.term), 5)}, but this CV doesn't mention ${usable.length === 1 ? "it" : "them"}. Add ${usable.length === 1 ? "it" : "them"} to a relevant bullet or the skills section.`);
      if (gaps.length) suggestions.push(`The posting asks for ${quote(gaps.map((k) => k.term), 5)}, which your profile doesn't show. If you do have ${gaps.length === 1 ? "it" : "them"}, mark “I have this” and regenerate; otherwise leave ${gaps.length === 1 ? "it" : "them"} out.`);
    } else {
      const mustGaps = byWeight.filter((k) => k.importance === "must");
      if (mustGaps.length) suggestions.push(`Must-have keywords not in the CV: ${quote(mustGaps.map((k) => k.term), 6)}. Add them only where they are true for you.`);
    }
  }
  const impact = (k: Scored) => ((1 - k.score) * k.weight * CATEGORY_WEIGHTS[k.category]) / (catWeight.get(k.category) || 1);
  for (const k of checks.filter((x) => x.status !== "pass" && x.fix && !(x.id === "kw-coverage" && suggestions.length)).sort((a, b) => impact(b) - impact(a))) {
    if (suggestions.length >= 7) break;
    suggestions.push(k.fix);
  }

  return {
    score,
    breakdown,
    coverage,
    checks: checks.map(({ fix: _fix, ...k }) => k),
    suggestions,
    stats: {
      wordCount,
      bulletCount: bullets.length,
      quantifiedBullets: quantified,
      mustTotal: must.length,
      mustCovered: must.filter((x) => x.found).length,
      preferredTotal: preferred.length,
      preferredCovered: preferred.filter((x) => x.found).length,
    },
  };
}
