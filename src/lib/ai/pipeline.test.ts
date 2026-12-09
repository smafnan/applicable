import { describe, expect, it } from "vitest";
import { finalizeKeywords, matchProfileKeywords } from "@/lib/ats";
import { emptyProfile, newId } from "@/lib/resume";
import { generationOptionsSchema, jobAnalysisSchema, type JobAnalysis, type MasterProfile } from "@/lib/types";
import type { Llm, LlmRequest } from "./llm";
import { analyzeJob, careerYears, cleanLine, matchKeywords, parseProfile, rewriteText, tailorResume, writeCoverLetter } from "./pipeline";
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
    expect(calls.map((c) => c.step)).toEqual(["tailor-draft", "tailor-audit", "tailor-revise"]);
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
    const { llm, calls } = fakeLlm({ "cover-draft": draft, "cover-revise": fixed });
    const res = await writeCoverLetter({ llm, now: NOW }, { profile: p, analysis: a, matches, resume: { ...p, sectionOrder: [], hiddenSections: [], sectionTitles: {} }, options });
    expect(calls.map((c) => c.step)).toEqual(["cover-draft", "cover-revise"]);
    expect(calls[1].text).toContain("99%");
    expect(res.coverLetter.paragraphs).toHaveLength(3);
    expect(res.coverLetter.signature).toBe("Sam Rivera");
    expect(res.coverLetter.company).toBe("Northwind");
    expect(res.coverLetter.date).toBe("9 December 2026");
    expect(res.integrity).toEqual([]);
  });
});

describe("helpers", () => {
  it("drops rewrites that add numbers", async () => {
    const { llm } = fakeLlm({ rewrite: { options: ["Cut reporting time by 30% with 14 dashboards", "Cut reporting time by 50%", "- **Cut** reporting time by 30%"] } });
    const res = await rewriteText({ llm }, { text: "Built 14 dashboards, cutting reporting time by 30%.", kind: "bullet", instruction: "", jobTitle: "", keywords: [], factsContext: "" });
    expect(res.options).toEqual(["Cut reporting time by 30% with 14 dashboards", "Cut reporting time by 30%"]);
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
    expect(cleanLine("  - **Led** the\n team ")).toBe("Led the team");
  });
});
