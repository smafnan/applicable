import { describe, expect, it } from "vitest";
import { checkIntegrity, finalizeKeywords, matchProfileKeywords } from "@/lib/ats";
import { emptyProfile, newId, profileToResume } from "@/lib/resume";
import { generationOptionsSchema, jobAnalysisSchema, type JobAnalysis, type MasterProfile } from "@/lib/types";
import type { Llm, LlmRequest } from "./llm";
import { analyzeJob, careerYears, cleanLine, matchKeywords, ownWords, parseProfile, repeatsBullets, resumeForReview, rewriteText, tailorResume, tenureNote, writeCoverLetter } from "./pipeline";
import type { TailorOut } from "./schemas";

const JD = `Senior Data Analyst at Northwind. You will build dashboards in Tableau and write SQL every day.
Requirements: 5+ years of SQL, strong Tableau, Python, stakeholder management and A/B testing.
Nice to have: dbt, Snowflake, experience with forecasting.`;

/** A scripted model: answers each step from a table and records what it was asked. */
function fakeLlm(script: Record<string, unknown | ((req: LlmRequest<unknown>) => unknown)>) {
  const calls: Array<{ step: string; text: string }> = [];
  const llm: Llm = {
    model: "fake",
    async generate<T>(req: LlmRequest<T>): Promise<T> {
      calls.push({ step: req.step, text: req.user.map((b) => (b.type === "text" ? b.text : `[${b.type}]`)).join("\n") });
      const answer = script[req.step];
      if (answer === undefined) throw new Error(`unexpected step ${req.step}`);
      const value = typeof answer === "function" ? (answer as (r: LlmRequest<unknown>) => unknown)(req as LlmRequest<unknown>) : answer;
      return req.schema.parse(value);
    },
  };
  return { llm, calls };
}

function profile(): MasterProfile {
  const p = emptyProfile();
  p.contact = { ...p.contact, fullName: "Sam Rivera", email: "sam@example.com", phone: "+1 555 010 2030", location: "Austin, TX", headline: "Data Analyst" };
  p.summary = "Data analyst turning product data into decisions.";
  p.experience = [
    {
      id: "exp_1", title: "Data Analyst", company: "Acme Corp", location: "Austin, TX", startDate: "Mar 2019", endDate: "Present", description: "",
      bullets: [
        "Built 14 Tableau dashboards used by 200 sales staff, cutting reporting time by 30%.",
        "Wrote SQL pipelines and ran split tests on pricing pages with the product team.",
        "Forecasted quarterly demand in Python for a $4M product line.",
      ],
    },
  ];
  p.education = [{ id: "edu_1", degree: "BSc", field: "Statistics", institution: "UT Austin", location: "", startDate: "2014", endDate: "2018", details: [] }];
  p.skills = [{ id: newId("sk"), name: "Tools", skills: ["SQL", "Tableau", "Python", "Excel"] }];
  return p;
}

function analysis(): JobAnalysis {
  return jobAnalysisSchema.parse({
    title: "Senior Data Analyst",
    company: "Northwind",
    language: "en",
    keywords: finalizeKeywords(
      [
        { term: "SQL", importance: "must", category: "hard_skill" },
        { term: "Tableau", importance: "must", category: "tool" },
        { term: "Python", importance: "must", category: "hard_skill" },
        { term: "A/B testing", importance: "preferred", category: "methodology" },
        { term: "stakeholder management", importance: "preferred", category: "soft_skill" },
        { term: "Snowflake", importance: "bonus", category: "tool" },
        { term: "forecasting", importance: "bonus", category: "hard_skill" },
      ],
      JD,
      { title: "Senior Data Analyst" },
    ),
  });
}

const options = generationOptionsSchema.parse({});
const NOW = new Date("2026-12-09T00:00:00Z");

const goodDraft: TailorOut = {
  headline: "Data Analyst | SQL, Tableau, A/B Testing",
  summary: "Data Analyst with 7 years of experience in SQL, Tableau and Python. Builds dashboards and runs A/B testing and forecasting that turn product data into decisions, including 14 Tableau dashboards used by 200 sales staff.",
  experience: [
    {
      id: "exp_1",
      description: "",
      bullets: [
        "Built 14 Tableau dashboards used by 200 sales staff, cutting reporting time by 30%.",
        "Wrote SQL pipelines and ran A/B testing on pricing pages with the product team.",
        "Delivered quarterly demand forecasting in Python for a $4M product line.",
      ],
    },
  ],
  skills: [{ name: "Tools", skills: ["SQL", "Tableau", "Python", "A/B testing", "Forecasting"] }],
  education: [{ id: "edu_1", details: [] }],
  projects: [],
  certificationIds: [],
  customSections: [],
  sectionOrder: ["summary", "experience", "skills", "education"],
  notes: ["You have no Snowflake experience in your profile."],
};

describe("analyzeJob", () => {
  it("keeps only keywords that are in the posting and computes the rest", async () => {
    const { llm } = fakeLlm({
      "analyze-job": {
        isJobPosting: true, title: "Senior Data Analyst", company: "Northwind", location: "", workMode: "unspecified", seniority: "Senior", employmentType: "",
        summary: "Analyst role.", responsibilities: ["- Build dashboards"], mustHaves: ["SQL"], niceToHaves: [], yearsExperience: "5+ years", education: "",
        keywords: [
          { term: "SQL", variants: [], category: "hard_skill", importance: "must", evidence: "write SQL every day" },
          { term: "Kubernetes", variants: ["k8s"], category: "tool", importance: "must", evidence: "" },
        ],
        companyValues: [], companyAbout: "", hiringContact: "", language: "EN", spelling: "unknown",
      },
    });
    const a = await analyzeJob({ llm }, { text: JD });
    expect(a.keywords.map((k) => k.term)).toEqual(["SQL"]);
    expect(a.keywords[0].frequency).toBe(2);
    expect(a.responsibilities).toEqual(["Build dashboards"]);
    expect(a.language).toBe("en");
    await expect(analyzeJob({ llm }, { text: "too short" })).rejects.toMatchObject({ code: "bad_request" });
  });
});

describe("matchKeywords", () => {
  it("asks the model only about soft gaps and verifies its quotes", async () => {
    const a = analysis();
    const id = (term: string) => a.keywords.find((k) => k.term === term)!.id;
    const { llm, calls } = fakeLlm({
      "match-keywords": {
        matches: [
          { keywordId: id("stakeholder management"), supported: true, quote: "ran split tests on pricing pages with the product team" },
          { keywordId: id("Snowflake"), supported: true, quote: "Wrote SQL pipelines" },
        ],
      },
    });
    const matches = await matchKeywords({ llm }, { profile: profile(), analysis: a });
    const status = (term: string) => matches.find((m) => m.keywordId === id(term))!.status;
    expect(status("stakeholder management")).toBe("supported");
    expect(status("Snowflake")).toBe("missing"); // a named tool is never upgraded
    expect(calls[0].text).not.toContain('"term": "Snowflake"');
    expect(calls[0].text).not.toContain("sam@example.com");
  });
});

describe("tailorResume", () => {
  const a = analysis();
  const p = profile();
  const matches = matchProfileKeywords(p, a.keywords);
  const req = { profile: p, analysis: a, matches, options };

  it("merges model text onto profile facts and needs no revision for a clean draft", async () => {
    const { llm, calls } = fakeLlm({ "tailor-draft": goodDraft, "tailor-audit": { issues: [] } });
    const res = await tailorResume({ llm, now: NOW }, req);
    expect(calls.map((c) => c.step)).toEqual(["tailor-draft", "tailor-audit"]);
    expect(res.resume.experience[0]).toMatchObject({ title: "Data Analyst", company: "Acme Corp", startDate: "Mar 2019" });
    expect(res.resume.contact.fullName).toBe("Sam Rivera");
    expect(res.resume.contact.headline).toBe("Data Analyst | SQL, Tableau, A/B Testing");
    expect(res.integrity).toEqual([]);
    expect(calls[0].text).toContain('"never"');
    expect(calls[0].text).toContain("Snowflake");
    expect(calls[0].text).toContain('"totalYearsOfExperience": 7');
    expect(calls[0].text).not.toContain("sam@example.com");
  });

  it("revises once when the draft invents a number or uses a gap keyword", async () => {
    const bad: TailorOut = {
      ...goodDraft,
      summary: "Data Analyst with 7 years of experience in SQL, Tableau, Python and Snowflake, saving 45% of reporting time.",
      skills: [{ name: "Tools", skills: ["SQL", "Tableau", "Python", "Snowflake"] }],
    };
    const { llm, calls } = fakeLlm({ "tailor-draft": bad, "tailor-audit": { issues: [] }, "tailor-revise": goodDraft });
    const res = await tailorResume({ llm, now: NOW }, req);
    // The corrected version is fact-checked again.
    expect(calls.map((c) => c.step)).toEqual(["tailor-draft", "tailor-audit", "tailor-revise", "tailor-audit"]);
    expect(calls[2].text).toContain("45%");
    expect(res.integrity).toEqual([]);
    expect(res.resume.summary).not.toContain("Snowflake");
  });

  it("returns what is still wrong as flags when the revision does not fix it", async () => {
    const bad: TailorOut = { ...goodDraft, summary: goodDraft.summary + " Grew revenue by 45%." };
    const { llm } = fakeLlm({
      "tailor-draft": bad,
      "tailor-audit": {
        issues: [
          { location: "Summary", text: "Builds dashboards", type: "unsupported_claim", severity: "medium", reason: "x", fix: "y" },
          { location: "Summary", text: "words that are not in the draft", type: "unsupported_claim", severity: "high", reason: "x", fix: "y" },
        ],
      },
      "tailor-revise": bad,
    });
    const res = await tailorResume({ llm, now: NOW }, req);
    expect(res.integrity.map((f) => [f.source, f.text])).toEqual([["deterministic", "45%"], ["ai", "Builds dashboards"]]);
    expect(res.notes.join(" ")).toContain("could not be fully verified");
    expect(res.audit).toBe("complete");
  });

  it("keeps a finding whose quote the model tidied, on the line it names, and drops invented quotes", async () => {
    const { llm } = fakeLlm({
      "tailor-draft": goodDraft,
      "tailor-audit": {
        issues: [
          { location: "Summary", text: "builds dashboards, runs A/B tests", type: "unsupported_claim", severity: "medium", reason: "x", fix: "y" },
          { location: "Summary", text: "led a team of forty engineers", type: "unsupported_claim", severity: "high", reason: "x", fix: "y" },
          { location: "Nowhere › bullet 9", text: "builds dashboards, runs A/B tests", type: "unsupported_claim", severity: "high", reason: "x", fix: "y" },
        ],
      },
      "tailor-revise": goodDraft,
    });
    const res = await tailorResume({ llm, now: NOW }, req);
    const ai = res.integrity.filter((f) => f.source === "ai");
    expect(ai.map((f) => [f.location, f.text])).toEqual([["Summary", res.resume.summary]]);
  });

  it("says when the AI fact-check could not run", async () => {
    const { llm } = fakeLlm({ "tailor-draft": goodDraft, "tailor-revise": goodDraft });
    const res = await tailorResume({ llm, now: NOW }, req);
    expect(res.audit).toBe("incomplete");
    expect(res.notes[0]).toContain("did not finish");
  });

  it("never lets a gap keyword into the skills list, and ignores model-supplied facts", async () => {
    const sneaky = { ...goodDraft, skills: [{ name: "Tools", skills: ["SQL", "Snowflake", "sql"] }], experience: [{ id: "exp_1", description: "", bullets: goodDraft.experience[0].bullets, title: "VP Data" }] };
    const { llm } = fakeLlm({ "tailor-draft": sneaky, "tailor-audit": { issues: [] }, "tailor-revise": sneaky });
    const res = await tailorResume({ llm, now: NOW }, req);
    expect(res.resume.skills[0].skills).toEqual(["SQL"]);
    expect(res.resume.experience[0].title).toBe("Data Analyst");
    expect(res.notes.join(" ")).toContain("Snowflake");
  });
});

describe("writeCoverLetter", () => {
  it("builds the letter around model text and revises on problems", async () => {
    const a = analysis();
    const p = profile();
    const matches = matchProfileKeywords(p, a.keywords);
    const body = (n: number) => Array(n).fill("I built Tableau dashboards with SQL and Python for the sales team at Acme Corp").join(". ") + ".";
    const draft = { recipientName: "", recipientTitle: "", subject: "Application for Senior Data Analyst", greeting: "Dear Hiring Manager,", paragraphs: ["Short.", "I raised revenue by 99%."], closing: "Sincerely," };
    const fixed = { ...draft, paragraphs: [`As a Senior Data Analyst candidate for Northwind, ${body(6)}`, body(7), body(6)] };
    const { llm, calls } = fakeLlm({ "cover-draft": draft, "cover-audit": { issues: [] }, "cover-revise": fixed });
    const res = await writeCoverLetter({ llm, now: NOW }, { profile: p, analysis: a, matches, resume: { ...p, sectionOrder: [], hiddenSections: [], sectionTitles: {} }, options });
    expect(calls.map((c) => c.step)).toEqual(["cover-draft", "cover-audit", "cover-revise", "cover-audit"]);
    expect(calls[1].text).toContain("99%");
    expect(res.coverLetter.paragraphs).toHaveLength(3);
    expect(res.coverLetter.signature).toBe("Sam Rivera");
    expect(res.coverLetter.company).toBe("Northwind");
    expect(res.coverLetter.date).toBe("9 December 2026");
    expect(res.integrity).toEqual([]);
  });

  it("does not flag figures and titles that come from the posting", async () => {
    const a = { ...analysis(), companyAbout: "Northwind supplies 2,000 hospitals across Europe." };
    const p = profile();
    const matches = matchProfileKeywords(p, a.keywords);
    const body = (n: number) => Array(n).fill("I built Tableau dashboards with SQL and Python for the sales team at Acme Corp").join(". ") + ".";
    const letter = {
      recipientName: "", recipientTitle: "", subject: "Application for Senior Data Analyst", greeting: "Dear Hiring Manager,", closing: "Sincerely,",
      paragraphs: [`Northwind supplies 2,000 hospitals, and I would like to help it plan for them as your Senior Data Analyst. ${body(5)}`, body(7), body(6)],
    };
    const { llm, calls } = fakeLlm({ "cover-draft": letter, "cover-audit": { issues: [] } });
    const res = await writeCoverLetter({ llm, now: NOW }, { profile: p, analysis: a, matches, resume: { ...p, sectionOrder: [], hiddenSections: [], sectionTitles: {} }, options });
    expect(res.integrity).toEqual([]);
    expect(calls.map((c) => c.step)).toEqual(["cover-draft", "cover-audit"]);
  });
});

describe("helpers", () => {
  it("drops rewrites that add numbers", async () => {
    const { llm } = fakeLlm({ rewrite: { options: ["Cut reporting time by 30% with 14 dashboards", "Cut reporting time by 50%", "- **Cut** reporting time by 30%"] } });
    const res = await rewriteText({ llm }, { text: "Built 14 dashboards, cutting reporting time by 30%.", kind: "bullet", instruction: "", jobTitle: "", keywords: [], factsContext: "" });
    expect(res.options).toEqual(["Cut reporting time by 30% with 14 dashboards", "Cut reporting time by 30%"]);
  });
  it("drops rewrites that change the unit or currency of a figure", async () => {
    const { llm } = fakeLlm({ rewrite: { options: ["Managed a €500K budget for 500 users", "Managed a $500K budget for 500 users", "Cut latency to 500 ms for a €500K budget"] } });
    const res = await rewriteText({ llm }, { text: "Served 500 users and managed a €500K budget.", kind: "bullet", instruction: "", jobTitle: "", keywords: [], factsContext: "" });
    expect(res.options).toEqual(["Managed a €500K budget for 500 users"]);
  });
  it("assigns ids and warns when a CV import has gaps", async () => {
    const { llm } = fakeLlm({
      "parse-profile": {
        contact: { fullName: "Sam Rivera", headline: "", email: "sam@example.com", phone: "", location: "", links: [] }, summary: "",
        experience: [{ title: "Data Analyst", company: "Acme Corp", location: "", startDate: "", endDate: "", description: "", bullets: ["• Built 14 Tableau dashboards"] }],
        education: [], skills: [{ name: "Skills", skills: ["SQL"] }], projects: [], certifications: [], languages: [], custom: [], warnings: [],
      },
    });
    const res = await parseProfile({ llm, now: NOW }, { text: "Sam Rivera\nData Analyst, Acme Corp\n• Built 14 Tableau dashboards\nSkills: SQL".padEnd(80, " ") + "." });
    expect(res.profile.experience[0].id).toMatch(/^exp_/);
    expect(res.profile.experience[0].bullets).toEqual(["Built 14 Tableau dashboards"]);
    expect(res.warnings.join(" ")).toContain("no dates");
  });
  it("computes years of experience without double counting", () => {
    const exp = (startDate: string, endDate: string) => ({ ...profile().experience[0], startDate, endDate });
    expect(careerYears({ experience: [exp("Mar 2019", "Present")] }, NOW)).toBe(7);
    expect(careerYears({ experience: [exp("2015", "2018"), exp("2017", "2020")] }, NOW)).toBe(6);
    expect(careerYears({ experience: [exp("", "")] }, NOW)).toBe(0);
    // Dates as German, French and Spanish CVs write them.
    expect(careerYears({ experience: [exp("2012", "2018"), exp("2018", "heute")] }, NOW)).toBe(15);
    expect(careerYears({ experience: [exp("09/2016", "aktuell")] }, NOW)).toBe(10);
    expect(careerYears({ experience: [exp("März 2019", "Dez 2023")] }, NOW)).toBe(4);
    expect(careerYears({ experience: [exp("févr. 2020", "aujourd'hui")] }, NOW)).toBe(6);
    expect(careerYears({ experience: [exp("ene 2021", "actualidad")] }, NOW)).toBe(6);
    expect(cleanLine("  - **Led** the\n team ")).toBe("Led the team");
  });
});

/* ------------------------------------------------------------------ */
/* Regression tests for the review of the AI pipeline                  */
/* ------------------------------------------------------------------ */

/** Like fakeLlm, but every call moves a fake clock forward by the step's duration. */
function slowLlm(script: Record<string, unknown | ((req: LlmRequest<unknown>) => unknown)>, durations: Record<string, number>) {
  let now = 0;
  const { llm, calls } = fakeLlm(script);
  const timed: Llm = {
    model: "fake",
    async generate<T>(req: LlmRequest<T>): Promise<T> {
      now += durations[req.step] ?? 1_000;
      return llm.generate(req);
    },
  };
  return { llm: timed, calls, clock: () => now };
}

describe("AI fact-check", () => {
  const a = analysis();
  const p = profile();
  const matches = matchProfileKeywords(p, a.keywords);
  const req = { profile: p, analysis: a, matches, options };
  const issue = (location: string, text: string, severity: "high" | "medium" | "low" = "high", type = "unsupported_claim") => ({ location, text, type, severity, reason: "Not in the record.", fix: "Use the record." });

  it("keeps an AI finding that merely contains the text of an unrelated rule-engine flag", async () => {
    const draft: TailorOut = {
      ...goodDraft,
      experience: [
        {
          id: "exp_1",
          description: "",
          bullets: [
            "Built 14 Tableau dashboards used by 200 sales staff, cutting reporting time by 30%.",
            "Wrote SQL pipelines and ran A/B testing on 4 pricing pages with the product team.",
            "Delivered quarterly demand forecasting in Python, used by 14 regional teams.",
          ],
        },
      ],
    };
    const audit = { issues: [issue("Work Experience › Acme Corp › bullet 3", "used by 14 regional teams", "high", "unverified_metric")] };
    const { llm } = fakeLlm({ "tailor-draft": draft, "tailor-audit": audit, "tailor-revise": draft });
    const res = await tailorResume({ llm, now: NOW }, req);
    expect(res.integrity.some((f) => f.source === "ai" && f.text === "used by 14 regional teams")).toBe(true);
  });

  it("re-checks a revision, so a reworded claim is still caught", async () => {
    const claim = (verb: string): TailorOut => ({
      ...goodDraft,
      experience: [{ id: "exp_1", description: "", bullets: [`${verb} the analytics team, wrote SQL pipelines and ran A/B testing on pricing pages.`, ...goodDraft.experience[0].bullets.slice(0, 1), ...goodDraft.experience[0].bullets.slice(2)] }],
    });
    let audits = 0;
    const { llm, calls } = fakeLlm({
      "tailor-draft": claim("Led"),
      "tailor-revise": claim("Headed"),
      "tailor-audit": () => {
        audits++;
        return { issues: [issue("Work Experience › Acme Corp › bullet 1", audits === 1 ? "Led the analytics team" : "Headed the analytics team")] };
      },
    });
    const res = await tailorResume({ llm, now: NOW }, req);
    expect(calls.map((c) => c.step)).toEqual(["tailor-draft", "tailor-audit", "tailor-revise", "tailor-audit"]);
    const ai = res.integrity.filter((f) => f.source === "ai");
    expect(ai).toHaveLength(1);
    expect(res.resume.experience[0].bullets.join(" ")).toContain(ai[0].text);
  });

  it("retries a failed audit once and says so when it still fails", async () => {
    let tries = 0;
    const { llm } = fakeLlm({
      "tailor-draft": goodDraft,
      "tailor-audit": () => {
        tries++;
        throw new Error("overloaded");
      },
    });
    const res = await tailorResume({ llm, now: NOW }, req);
    expect(tries).toBe(2);
    expect(res.notes[0]).toMatch(/fact-check did not finish/);
  });

  it("succeeds when the retry of the audit works, without a note", async () => {
    let tries = 0;
    const { llm } = fakeLlm({
      "tailor-draft": goodDraft,
      "tailor-audit": () => {
        tries++;
        if (tries === 1) throw new Error("overloaded");
        return { issues: [] };
      },
    });
    const res = await tailorResume({ llm, now: NOW }, req);
    expect(res.notes.join(" ")).not.toMatch(/fact-check did not finish/);
  });

  it("audits rewritten custom-section bullets", async () => {
    const withAwards: MasterProfile = { ...p, custom: [{ id: "sec_1", title: "Awards", items: [{ id: "item_1", heading: "Analyst of the Year", subheading: "", date: "2023", bullets: ["Recognised for dashboard work."] }] }] };
    const draft: TailorOut = { ...goodDraft, customSections: [{ id: "sec_1", include: true, items: [{ id: "item_1", include: true, bullets: ["Recognised company-wide for leading the enterprise analytics transformation."] }] }] };
    const { llm, calls } = fakeLlm({
      "tailor-draft": draft,
      "tailor-audit": { issues: [issue("Awards › Analyst of the Year › bullet 1", "leading the enterprise analytics transformation")] },
      "tailor-revise": draft,
    });
    const res = await tailorResume({ llm, now: NOW }, { ...req, profile: withAwards, matches: matchProfileKeywords(withAwards, a.keywords) });
    expect(calls[1].text).toContain("Awards › Analyst of the Year › bullet 1: Recognised company-wide");
    expect(res.integrity.some((f) => f.source === "ai" && f.location.startsWith("Awards"))).toBe(true);
  });

  it("records that findings in a CV section called “Cover letter” are about the CV (follow-up 14)", async () => {
    const titled: MasterProfile = { ...p, custom: [{ id: "sec_1", title: "Cover letter", items: [{ id: "item_1", heading: "Highlights", subheading: "", date: "", bullets: ["Recognised for dashboard work."] }] }] };
    const draft: TailorOut = { ...goodDraft, customSections: [{ id: "sec_1", include: true, items: [{ id: "item_1", include: true, bullets: ["Recognised company-wide for leading the enterprise analytics transformation."] }] }] };
    const { llm } = fakeLlm({
      "tailor-draft": draft,
      "tailor-audit": { issues: [issue("Cover letter › Highlights › bullet 1", "leading the enterprise analytics transformation")] },
      "tailor-revise": draft,
    });
    const res = await tailorResume({ llm, now: NOW }, { ...req, profile: titled, matches: matchProfileKeywords(titled, a.keywords) });
    const ai = res.integrity.filter((f) => f.source === "ai");
    expect(ai.map((f) => [f.location, f.doc])).toEqual([["Cover letter › Highlights › bullet 1", "resume"]]);
    expect(res.integrity.every((f) => f.doc === "resume")).toBe(true);
  });

  it("fact-checks the cover letter and keeps unresolved findings as flags", async () => {
    const body = (n: number) => Array(n).fill("I built Tableau dashboards with SQL and Python for the sales team at Acme Corp").join(". ") + ".";
    const letter = {
      recipientName: "", recipientTitle: "", subject: "Senior Data Analyst", greeting: "Dear Hiring Manager,", closing: "Sincerely,",
      paragraphs: [`For the Senior Data Analyst role at Northwind: at Acme I led the analytics function. ${body(5)}`, body(7), body(6)],
    };
    const { llm, calls } = fakeLlm({
      "cover-draft": letter,
      "cover-audit": { issues: [issue("Cover letter › paragraph 1", "at Acme I led the analytics function")] },
      "cover-revise": letter,
    });
    const res = await writeCoverLetter({ llm, now: NOW }, { profile: p, analysis: a, matches, resume: { ...p, sectionOrder: [], hiddenSections: [], sectionTitles: {} }, options });
    expect(calls.map((c) => c.step)).toContain("cover-audit");
    expect(calls.find((c) => c.step === "cover-revise")!.text).toContain("at Acme I led the analytics function");
    expect(res.integrity.some((f) => f.source === "ai" && f.location === "Cover letter › paragraph 1")).toBe(true);
    expect(res.integrity.every((f) => f.doc === "letter")).toBe(true);
    expect(calls.every((c) => !c.text.includes("sam@example.com") && !c.text.includes("555 010"))).toBe(true);
  });
});

describe("time budget", () => {
  const a = analysis();
  const p = profile();
  const matches = matchProfileKeywords(p, a.keywords);
  const req = { profile: p, analysis: a, matches, options };
  const bad: TailorOut = { ...goodDraft, summary: goodDraft.summary + " Grew revenue by 45%." };

  it("skips the revision when it cannot finish before the deadline and returns the checked draft", async () => {
    const { llm, calls, clock } = slowLlm({ "tailor-draft": bad, "tailor-audit": { issues: [] }, "tailor-revise": goodDraft }, { "tailor-draft": 150_000, "tailor-audit": 60_000 });
    const res = await tailorResume({ llm, now: NOW, clock, deadline: 280_000 }, req);
    expect(calls.map((c) => c.step)).toEqual(["tailor-draft", "tailor-audit"]);
    expect(res.integrity.map((f) => f.text)).toContain("45%");
    expect(clock()).toBeLessThan(280_000);
  });

  it("revises and re-checks when there is time", async () => {
    const { llm, calls } = slowLlm({ "tailor-draft": bad, "tailor-audit": { issues: [] }, "tailor-revise": goodDraft }, { "tailor-draft": 40_000, "tailor-audit": 20_000, "tailor-revise": 40_000 });
    const res = await tailorResume({ llm, now: NOW, clock: () => 0, deadline: 280_000 }, req);
    expect(calls.map((c) => c.step)).toEqual(["tailor-draft", "tailor-audit", "tailor-revise", "tailor-audit"]);
    expect(res.integrity).toEqual([]);
  });

  it("passes the remaining time to each call", async () => {
    const seen: Array<number | undefined> = [];
    const llm: Llm = {
      model: "fake",
      async generate<T>(r: LlmRequest<T>): Promise<T> {
        seen.push(r.timeoutMs);
        return r.schema.parse({ options: ["Built fourteen dashboards"] });
      },
    };
    await rewriteText({ llm, clock: () => 1_000, deadline: 100_000 }, { text: "Built 14 dashboards.", kind: "bullet", instruction: "", jobTitle: "", keywords: [], factsContext: "" });
    expect(seen[0]).toBe(94_000);
    await expect(rewriteText({ llm, clock: () => 90_000, deadline: 100_000 }, { text: "x", kind: "bullet", instruction: "", jobTitle: "", keywords: [], factsContext: "" })).rejects.toMatchObject({ code: "timeout" });
  });
});

describe("privacy", () => {
  it("removes email and phone from the CV text before import and fills them in from the text", async () => {
    const { llm, calls } = fakeLlm({
      "parse-profile": {
        contact: { fullName: "Sam Rivera", headline: "", email: "[email]", phone: "", location: "", links: [] }, summary: "",
        experience: [{ title: "Data Analyst", company: "Acme Corp", location: "", startDate: "2019", endDate: "Present", description: "", bullets: ["Built 14 Tableau dashboards"] }],
        education: [], skills: [], projects: [], certifications: [], languages: [], custom: [], warnings: [],
      },
    });
    const cv = "Sam Rivera\nsam@example.com · +1 555 010 2030\nData Analyst, Acme Corp, 2019 – Present\n• Built 14 Tableau dashboards\nSkills: SQL, Tableau";
    const res = await parseProfile({ llm, now: NOW }, { text: cv });
    expect(calls[0].text).not.toContain("sam@example.com");
    expect(calls[0].text).not.toContain("555 010 2030");
    expect(calls[0].text).toContain("[email]");
    expect(res.profile.contact.email).toBe("sam@example.com");
    expect(res.profile.contact.phone).toBe("+1 555 010 2030");
    expect(res.profile.rawText).toContain("sam@example.com"); // kept in the browser for evidence, never sent
  });

  it("strips contact details from rewrite facts", async () => {
    const { llm, calls } = fakeLlm({ rewrite: { options: ["Built fourteen Tableau dashboards"] } });
    await rewriteText({ llm }, { text: "Built 14 dashboards.", kind: "bullet", instruction: "", jobTitle: "", keywords: [], factsContext: "Sam Rivera sam@example.com +1 555 010 2030\nBuilt 14 Tableau dashboards" });
    expect(calls[0].text).not.toContain("sam@example.com");
    expect(calls[0].text).not.toContain("555 010 2030");
  });
});

describe("flag locations", () => {
  it("labels the review the way the rule engine labels its flags, and tells apart entries with the same name", () => {
    const p = profile();
    p.experience.push(
      { id: "exp_2", title: "Junior Analyst", company: "Acme Corp", location: "", startDate: "2017", endDate: "Feb 2019", description: "Reporting team", bullets: ["Cleaned survey data."] },
      { id: "exp_3", title: "", company: "", location: "", startDate: "2016", endDate: "2017", description: "", bullets: ["Freelance reports."] },
    );
    p.education.push({ id: "edu_2", degree: "MSc", field: "Statistics", institution: "UT Austin", location: "", startDate: "2018", endDate: "2019", details: ["Thesis on forecasting"] });
    p.education[0].details = ["Dean's list"];
    p.projects = [{ id: "pr_1", name: "", role: "", url: "", startDate: "", endDate: "", description: "Side project", bullets: ["Built a scraper."], technologies: [] }];
    p.custom = [{ id: "sec_1", title: "Awards", items: [{ id: "item_1", heading: "", subheading: "", date: "", bullets: ["Analyst of the year."] }] }];
    const r = profileToResume(p);
    // An invented figure in every line, so the rule engine flags every line.
    const add = (s: string) => `${s.replace(/\.$/, "")} for 97 teams.`;
    for (const x of r.experience) {
      if (x.description) x.description = add(x.description);
      x.bullets = x.bullets.map(add);
    }
    for (const e of r.education) e.details = e.details.map(add);
    for (const x of r.projects) {
      x.description = add(x.description);
      x.bullets = x.bullets.map(add);
    }
    for (const s of r.custom) for (const item of s.items) item.bullets = item.bullets.map(add);
    r.skills.push({ id: "sk_2", name: "", skills: ["Kubernetes"] });
    const review = resumeForReview(r).split("\n");
    const flags = checkIntegrity(r, p, { currentYear: 2026 }).filter((f) => f.type !== "changed_fact");
    expect(flags.length).toBe(12);
    for (const f of flags) expect(review.filter((line) => line.startsWith(`${f.location}: `))).toHaveLength(1);
    expect(flags.map((f) => f.location)).toEqual(expect.arrayContaining([
      "Work Experience › Acme Corp (Data Analyst) › bullet 1",
      "Work Experience › Acme Corp (Junior Analyst) › description",
      "Work Experience › Acme Corp (Junior Analyst) › bullet 1",
      "Work Experience › role › bullet 1",
      "Education › UT Austin (BSc) › detail 1",
      "Education › UT Austin (MSc) › detail 1",
      "Projects › project › bullet 1",
      "Awards › item › bullet 1",
      "Skills",
    ]));
  });
});

/* ------------------------------------------------------------------ */
/* Guards that matter most with a small local model                    */
/* ------------------------------------------------------------------ */

describe("intro line that repeats the bullets", () => {
  const bullets = ["Managed the reporting suite for 1,200 business customers, from discovery to release.", "Ran 60 customer interviews that reshaped the dashboard and reduced support tickets by 25%."];

  it("recognises one bullet repeated, and several strung together", () => {
    expect(repeatsBullets(bullets[1], bullets)).toBe(true);
    expect(repeatsBullets("Ran 60 customer interviews that reshaped the dashboard", bullets)).toBe(true);
    expect(repeatsBullets("Managed the reporting suite for 1,200 business customers, from discovery to release, and ran 60 customer interviews that reshaped the dashboard and reduced support tickets by 25%.", bullets)).toBe(true);
    // One whole bullet and the start of the next, as a small model wrote it.
    expect(repeatsBullets("Managed the reporting suite for 1,200 business customers, from discovery to release, and ran 60 customer interviews.", bullets)).toBe(true);
  });

  it("keeps an intro line that says something of its own", () => {
    expect(repeatsBullets("Product lead for the reporting suite of a 300-person software company.", bullets)).toBe(false);
    expect(repeatsBullets("Managed the reporting suite for 1,200 business customers, from discovery to release, across two acquisitions.", bullets)).toBe(false);
    expect(repeatsBullets("", bullets)).toBe(false);
    expect(repeatsBullets("Owned the roadmap.", [])).toBe(false);
  });

  it("is left out of the tailored CV", async () => {
    const p = profile();
    const a = analysis();
    const draft: TailorOut = { ...goodDraft, experience: [{ ...goodDraft.experience[0], description: goodDraft.experience[0].bullets[0] }] };
    const { llm } = fakeLlm({ "tailor-draft": draft, "tailor-audit": { issues: [] } });
    const res = await tailorResume({ llm, now: NOW }, { profile: p, analysis: a, matches: matchProfileKeywords(p, a.keywords), options });
    expect(res.resume.experience[0].description).toBe("");
    expect(res.resume.experience[0].bullets).toHaveLength(3);
  });
});

describe("fact-check findings about the candidate's own words", () => {
  const a = analysis();
  const own = "Built 14 Tableau dashboards used by 200 sales staff, cutting reporting time by 30%.";
  const finding = (location: string, text: string, type = "unverified_metric") => ({ location, text, type, severity: "medium" as const, reason: "The record does not specify this.", fix: "Remove it." });

  it("drops a finding that quotes a line copied from the same role of the record", async () => {
    const p = profile();
    const { llm, calls } = fakeLlm({
      "tailor-draft": goodDraft,
      "tailor-audit": { issues: [finding("Work Experience › Acme Corp › bullet 1", own), finding("Work Experience › Acme Corp › bullet 1", "cutting reporting time by 30%")] },
    });
    const res = await tailorResume({ llm, now: NOW }, { profile: p, analysis: a, matches: matchProfileKeywords(p, a.keywords), options });
    expect(res.integrity.filter((f) => f.source === "ai")).toEqual([]);
    // Nothing is wrong with the draft, so it is not sent back for a second version.
    expect(calls.map((c) => c.step)).toEqual(["tailor-draft", "tailor-audit"]);
    expect(res.notes.join(" ")).not.toContain("could not be fully verified");
  });

  it("keeps a finding about a line moved under another employer", async () => {
    const p = profile();
    const moved = "Managed a team of 12 analysts across three regional offices.";
    p.experience.push({ id: "exp_2", title: "Analyst", company: "Globex", location: "", startDate: "Jan 2016", endDate: "Feb 2019", description: "", bullets: [moved] });
    const draft: TailorOut = {
      ...goodDraft,
      experience: [
        { id: "exp_1", description: "", bullets: [moved, ...goodDraft.experience[0].bullets] },
        { id: "exp_2", description: "", bullets: ["Reported weekly sales figures to regional managers."] },
      ],
    };
    const { llm } = fakeLlm({ "tailor-draft": draft, "tailor-revise": draft, "tailor-audit": { issues: [finding("Work Experience › Acme Corp › bullet 1", moved, "unsupported_claim")] } });
    const res = await tailorResume({ llm, now: NOW }, { profile: p, analysis: a, matches: matchProfileKeywords(p, a.keywords), options });
    expect(res.integrity.some((f) => f.source === "ai" && f.text === moved)).toBe(true);
  });

  it("keeps a finding about a line the draft has added to, whichever part it quotes", async () => {
    const p = profile();
    const padded = "Built 14 Tableau dashboards used by 200 sales staff, cutting reporting time by 30%, and led a team of nine analysts.";
    const draft: TailorOut = { ...goodDraft, experience: [{ id: "exp_1", description: "", bullets: [padded, ...goodDraft.experience[0].bullets.slice(1)] }] };
    const quoted = "Built 14 Tableau dashboards used by 200 sales staff";
    const { llm } = fakeLlm({ "tailor-draft": draft, "tailor-revise": draft, "tailor-audit": { issues: [finding("Work Experience › Acme Corp › bullet 1", quoted, "unsupported_claim")] } });
    const res = await tailorResume({ llm, now: NOW }, { profile: p, analysis: a, matches: matchProfileKeywords(p, a.keywords), options });
    expect(res.integrity.some((f) => f.source === "ai" && f.text === quoted)).toBe(true);
    expect(ownWords(p, res.resume)(quoted)).toBe(false);
  });

  it("applies to whole lines only: not to reworded lines, and not to a stray number or word", () => {
    const p = profile();
    const resume = profileToResume(p);
    const isOwn = ownWords(p, resume);
    expect(isOwn(own)).toBe(true);
    expect(isOwn("cutting reporting time by 30%")).toBe(true);
    expect(isOwn("Built 14 Tableau dashboards used by 250 sales staff")).toBe(false);
    expect(isOwn("200 sales staff")).toBe(false);
    // A summary counts when it is, as a whole, a line of the record.
    const line = "Forecasted quarterly demand in Python for a $4M product line.";
    expect(ownWords(p, { ...resume, summary: line })("Forecasted quarterly demand in Python")).toBe(true);
    expect(ownWords(p, { ...resume, summary: `${line} Trusted by 40 executives.` })("Forecasted quarterly demand in Python")).toBe(false);
  });
});

describe("years of experience the candidate did not state", () => {
  it("tells the candidate when the CV says more years than their profile does", async () => {
    const p = profile();
    p.summary = "Data analyst with 5 years of experience turning product data into decisions.";
    const a = analysis();
    const { llm } = fakeLlm({ "tailor-draft": goodDraft, "tailor-audit": { issues: [] } });
    const res = await tailorResume({ llm, now: NOW }, { profile: p, analysis: a, matches: matchProfileKeywords(p, a.keywords), options });
    expect(res.notes.join(" ")).toContain("Your profile says 5 years of experience; your role dates add up to 7, and the CV says 7.");
  });

  it("says nothing when the profile states no figure, or the CV does not go above it", () => {
    const p = profile();
    const resume = profileToResume(p);
    expect(tenureNote(p, { ...resume, summary: "Data Analyst with 7 years of experience." }, NOW)).toBeNull();
    p.summary = "Data analyst with 8 years of experience.";
    expect(tenureNote(p, { ...resume, summary: "Data Analyst with 7 years of experience." }, NOW)).toBeNull();
    expect(tenureNote(p, { ...resume, summary: "Datenanalyst mit 9 Jahren Erfahrung." }, NOW)).toContain("the CV says 9");
  });
});

describe("stray labels in a cover letter", () => {
  it("drops a paragraph that is only a label or a sign-off", async () => {
    const a = analysis();
    const p = profile();
    const body = (n: number) => Array(n).fill("I built Tableau dashboards with SQL and Python for the sales team at Acme Corp").join(". ") + ".";
    const draft = {
      recipientName: "",
      recipientTitle: "",
      subject: "Application for Senior Data Analyst",
      greeting: "Dear Hiring Manager,",
      paragraphs: [`As a Senior Data Analyst candidate for Northwind, ${body(6)}`, body(7), body(6), "closing", "Best regards,"],
      closing: "Sincerely,",
    };
    const { llm } = fakeLlm({ "cover-draft": draft, "cover-audit": { issues: [] }, "cover-revise": draft });
    const res = await writeCoverLetter({ llm, now: NOW }, { profile: p, analysis: a, matches: matchProfileKeywords(p, a.keywords), resume: profileToResume(p), options });
    expect(res.coverLetter.paragraphs).toHaveLength(3);
    expect(res.coverLetter.paragraphs.join(" ")).not.toMatch(/closing|Best regards/);
  });

  it("keeps short paragraphs in a language written without spaces", async () => {
    const a = analysis();
    const p = profile();
    const paragraphs = ["私はデータアナリストとして七年間の経験があります。", "貴社の成長に貢献したいと考えております。"];
    const draft = { recipientName: "", recipientTitle: "", subject: "応募", greeting: "採用ご担当者様", paragraphs: [...paragraphs, "敬具"], closing: "敬具" };
    const { llm } = fakeLlm({ "cover-draft": draft, "cover-audit": { issues: [] }, "cover-revise": draft });
    const res = await writeCoverLetter({ llm, now: NOW }, { profile: p, analysis: a, matches: matchProfileKeywords(p, a.keywords), resume: profileToResume(p), options });
    expect(res.coverLetter.paragraphs).toEqual(paragraphs);
  });
});
