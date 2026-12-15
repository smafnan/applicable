/**
 * Matching-layer regression tests: keyword detection must never report a
 * keyword as present when it is not, and must keep finding true mentions.
 * Each block reproduces one finding from the ATS review and pins the
 * legitimate cases that have to keep working.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { emptyProfile, newId, profileToResume } from "@/lib/resume";
import type { JobKeyword, KeywordCategory, MasterProfile } from "@/lib/types";
import {
  checkIntegrity,
  expandVariants,
  finalizeKeywords,
  findKeyword,
  isVerbatimQuote,
  matchProfileKeywords,
  mergeMatches,
  tokenize,
  trustedVariant,
  usableKeywords,
} from "./index";
import { tokenizeDetailed } from "./normalize";

const find = (text: string, term: string, category?: KeywordCategory, variants: string[] = []) =>
  findKeyword(text, { term, variants, category });
const count = (text: string, term: string, category?: KeywordCategory, variants: string[] = []) =>
  find(text, term, category, variants).count;
const kind = (text: string, term: string, category?: KeywordCategory, variants: string[] = []) =>
  find(text, term, category, variants).matchType;

function kw(term: string, category: KeywordCategory, variants: string[] = []): JobKeyword {
  const id = `kw_${term.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;
  return { id, term, variants, category, importance: "must", weight: 5, frequency: 1, evidence: "" };
}

function profileWith(opts: { summary?: string; bullets?: string[]; skills?: Array<[string, string[]]> }): MasterProfile {
  const p = emptyProfile();
  p.contact = { ...p.contact, fullName: "Sam Rivera", headline: "Analyst" };
  p.summary = opts.summary ?? "";
  p.experience = [
    {
      id: newId("exp"), title: "Analyst", company: "Acme Corp", location: "", startDate: "2019", endDate: "Present", description: "",
      bullets: opts.bullets ?? [],
    },
  ];
  p.skills = (opts.skills ?? []).map(([name, skills]) => ({ id: newId("sk"), name, skills }));
  return p;
}

function statusOf(profile: MasterProfile, keywords: JobKeyword[]): Record<string, string> {
  const matches = matchProfileKeywords(profile, keywords);
  return Object.fromEntries(keywords.map((k) => [k.term, matches.find((m) => m.keywordId === k.id)!.status]));
}

/* ------------------------------------------------------------------ */
/* Finding 1: adjacent words glued into a closed-compound keyword      */
/* ------------------------------------------------------------------ */

describe("closed compounds (finding 1)", () => {
  it("does not glue two ordinary words into a product name", () => {
    for (const category of ["tool", undefined] as const) {
      expect(count("Five years of experience in design and branding", "InDesign", category)).toBe(0);
      expect(count("Managed a sales force of 40 reps", "Salesforce", category)).toBe(0);
      expect(count("Known for a solid work ethic", "SolidWorks", category)).toBe(0);
      expect(count("Identified critical success factors", "SuccessFactors", category)).toBe(0);
      expect(count("Ran 12 active campaigns", "ActiveCampaign", category)).toBe(0);
      expect(count("Built systems at scale", "AtScale", category)).toBe(0);
      expect(count("Always in tune with customer needs", "Intune", category)).toBe(0);
    }
  });

  it("still matches the name itself", () => {
    expect(kind("Layouts in InDesign and Illustrator", "InDesign", "tool")).toBe("exact");
    expect(kind("Administered Salesforce for 40 reps", "Salesforce", "tool")).toBe("exact");
    expect(kind("Modelled parts in SolidWorks", "SolidWorks", "tool")).toBe("exact");
  });

  it("keeps hyphenated and dictionary spellings of compounds", () => {
    expect(kind("Front end developer", "frontend")).toBe("exact");
    expect(kind("Senior front-end engineer", "frontend")).toBe("exact");
    expect(count("Frontend developer", "front end")).toBe(1);
    expect(count("Back end services in Go", "backend")).toBe(1);
    expect(count("Full stack engineer", "fullstack")).toBe(1);
    expect(count("Grew e-commerce revenue", "ecommerce")).toBe(1);
    expect(count("Grew ecommerce revenue", "e-commerce")).toBe(1);
  });

  it("does not report glued words as present in the profile", () => {
    const p = profileWith({
      summary: "Five years of experience in design and branding.",
      bullets: ["Managed a sales force of 40 reps", "Known for a solid work ethic"],
    });
    const ks = [kw("InDesign", "tool"), kw("Salesforce", "tool"), kw("SolidWorks", "tool"), kw("branding", "hard_skill")];
    expect(statusOf(p, ks)).toEqual({ InDesign: "missing", Salesforce: "missing", SolidWorks: "missing", branding: "exact" });
    const matches = matchProfileKeywords(p, ks);
    expect(usableKeywords(ks, matches).map((k) => k.term)).toEqual(["branding"]);
  });

  it("lets the integrity check flag a glued name added to the CV", () => {
    const p = profileWith({ summary: "Five years of experience in design and branding." });
    const ks = [kw("InDesign", "tool")];
    const r = profileToResume(p);
    r.skills = [{ id: newId("sk"), name: "Tools", skills: ["InDesign"] }];
    const flags = checkIntegrity(r, p, { keywords: ks, matches: matchProfileKeywords(p, ks), currentYear: 2026 });
    expect(flags.some((f) => f.type === "unsupported_skill" && f.text === "InDesign")).toBe(true);
  });
});

/* ------------------------------------------------------------------ */
/* Finding 2: dictionary short forms matched as ordinary words         */
/* ------------------------------------------------------------------ */

describe("acronyms and short forms (finding 2)", () => {
  it("does not read ordinary words as acronyms", () => {
    const rest = "Coordinated with the rest of the engineering team";
    expect(count(rest, "REST API")).toBe(0);
    expect(count(rest, "REST API", "hard_skill", ["REST"])).toBe(0);
    expect(count(rest, "RESTful APIs", "hard_skill", ["REST"])).toBe(0);
    expect(count(rest, "REST API", "hard_skill", ["rest"])).toBe(0);
    expect(count("Ran bi-weekly sprint reviews", "Business Intelligence")).toBe(0);
    expect(count("Ran bi-weekly sprint reviews", "BI")).toBe(0);
    expect(count("Scaled the cluster from 20 to 200 nodes", "Node.js", "tool")).toBe(0);
    expect(count("Scaled the cluster from 20 to 200 nodes", "Node.js")).toBe(0);
    expect(count("Curriculum Vitae (CV) available on request", "Computer Vision")).toBe(0);
    expect(count("Active TS/SCI clearance", "TypeScript", "tool")).toBe(0);
    expect(count("Managed a budget of CAD 2M", "Computer-Aided Design")).toBe(0);
    expect(count("Prepared 500 ml doses", "Machine Learning")).toBe(0);
    expect(count("Prepared 500 ml doses", "ML")).toBe(0);
    expect(count("Reviewed 300 PRs a quarter", "Public Relations")).toBe(0);
    expect(count("Daily stand-up at 9:30 AM, reviews at 5 PM", "PM")).toBe(0);
    expect(count("Worked as PM for the payments squad", "PM")).toBe(1);
    expect(count("Main POC for three vendors", "Proof of Concept")).toBe(0);
  });

  it("still matches acronyms written as acronyms", () => {
    expect(kind("Built REST APIs in Python.", "REST API")).toBe("exact");
    expect(kind("Designed a RESTful API for billing", "REST API")).toBe("variant");
    expect(kind("Designed RESTful APIs", "REST API", "tool")).toBe("variant");
    expect(kind("Built REST services", "REST API")).toBe("variant");
    expect(kind("Built BI dashboards", "Business Intelligence")).toBe("variant");
    expect(kind("Built BI dashboards", "BI")).toBe("exact");
    expect(kind("Shipped ML models to production", "Machine Learning")).toBe("variant");
    expect(kind("AI-powered search", "AI")).toBe("exact");
    expect(kind("Drafted plans in CAD", "Computer-Aided Design")).toBe("variant");
    expect(kind("Led QA for releases", "Quality Assurance")).toBe("variant");
    expect(kind("Ran SEO campaigns", "Search Engine Optimization")).toBe("variant");
    expect(count("tools: bi, sql, python", "BI")).toBe(1);
  });

  it("matches Node.js as a name, not as a plural noun", () => {
    expect(count("Built services in NodeJS", "Node.js", "tool")).toBe(1);
    expect(kind("built services in node.js", "Node.js", "tool")).toBe("exact");
    expect(count("Skills: Python, Node, React", "Node.js", "tool")).toBe(1);
    expect(count("Backend in Node and Express", "Node.js", "tool")).toBe(1);
  });

  it("keeps the capitalised spelling of dictionary acronyms", () => {
    const forms = expandVariants("REST API", ["rest"]);
    expect(forms).toContain("REST");
    expect(forms).not.toContain("rest");
    expect(expandVariants("Business Intelligence")).toContain("BI");
    expect(expandVariants("Computer Vision")).not.toContain("CV");
    expect(expandVariants("TypeScript").map((f) => f.toLowerCase())).not.toContain("ts");
  });

  it("does not report acronym look-alikes as present in the profile", () => {
    const p = profileWith({
      bullets: ["Coordinated with the rest of the engineering team", "Ran bi-weekly sprint reviews", "Scaled the cluster from 20 to 200 nodes"],
    });
    const ks = [kw("REST API", "hard_skill", ["REST"]), kw("Business Intelligence", "domain"), kw("Node.js", "tool")];
    expect(statusOf(p, ks)).toEqual({ "REST API": "missing", "Business Intelligence": "missing", "Node.js": "missing" });
  });
});

/* ------------------------------------------------------------------ */
/* Finding 4: .NET and web or email domains                            */
/* ------------------------------------------------------------------ */

describe(".NET (finding 4)", () => {
  it("does not read a domain as .NET", () => {
    expect(count("jane.doe@comcast.net | linkedin.com/in/jane", ".NET", "tool")).toBe(0);
    expect(count("Portfolio: behance.net/jane", ".NET", "tool")).toBe(0);
    expect(count("Contact: sam@example.net", ".NET")).toBe(0);
    expect(count("See www.example.net for samples", ".NET")).toBe(0);
    expect(tokenize("jane.doe@comcast.net")).not.toContain("dotnet");
  });

  it("matches every spelling of .NET", () => {
    for (const text of ["Built .NET services", "Built ASP.NET services", "Maintained VB.NET tools", "Wrote dotnet CLI tools", "Migrated to .Net Core", "C#/.NET, SQL Server", "ASP.NET Core APIs", "Used ADO.NET"]) {
      expect(count(text, ".NET", "tool")).toBe(1);
    }
    expect(count("ASP.NET Core APIs", "ASP.NET", "tool")).toBe(1);
    expect(count("Built .NET services", "ASP.NET", "tool")).toBe(0);
  });

  it("does not report .NET from an e-mail address in the profile", () => {
    const p = profileWith({ bullets: ["Built dashboards in Tableau"] });
    p.rawText = "Sam Rivera | jane.doe@comcast.net | behance.net/sam";
    expect(statusOf(p, [kw(".NET", "tool")])).toEqual({ ".NET": "missing" });
  });
});

/* ------------------------------------------------------------------ */
/* Finding 5: word families, plurals, letters and line starts          */
/* ------------------------------------------------------------------ */

describe("names in ordinary prose (finding 5)", () => {
  it("does not match a product name through its word family or plural", () => {
    expect(count("Reacted quickly to production incidents", "React", "tool")).toBe(0);
    expect(count("Reacts well under pressure", "React", "tool")).toBe(0);
    expect(count("Reacts well under pressure", "React")).toBe(0);
    expect(count("A dynamic and motivated professional", "Dynamics", "tool")).toBe(0);
    expect(count("A dynamic and motivated professional", "Dynamics")).toBe(0);
    expect(count("Program Manager for the graduate programme", "Programming", "hard_skill")).toBe(0);
    expect(count("Reported to the VP of Sales", "Reporting", "hard_skill")).toBe(0);
    expect(count("Reporting directly to the CFO", "Reporting", "hard_skill")).toBe(0);
  });

  it("keeps true uses of those words", () => {
    expect(kind("Built UIs in React and Redux", "React", "tool")).toBe("exact");
    expect(count("React, TypeScript, Node", "React", "tool")).toBe(1);
    expect(count("Implemented Microsoft Dynamics 365", "Dynamics", "tool")).toBe(1);
    expect(kind("Python programming for analytics", "Programming", "hard_skill")).toBe("exact");
    expect(kind("Built weekly reporting in Tableau", "Reporting", "hard_skill")).toBe("exact");
    expect(kind("Reported weekly KPIs to leadership", "Reporting", "hard_skill")).toBe("variant");
    expect(kind("Forecasted quarterly revenue", "forecasting", "hard_skill")).toBe("variant");
    expect(kind("Managed 4 data analysts", "data analyst", "qualification")).toBe("exact");
  });

  it("does not read initials, grades and funding rounds as languages", () => {
    expect(count("Michael R. Johnson", "R", "tool")).toBe(0);
    expect(count("Michael R. Johnson\nData Analyst", "R")).toBe(0);
    expect(count("R. Johnson, Data Analyst", "R", "tool")).toBe(0);
    expect(count("Raised a Series C round", "C", "tool")).toBe(0);
    expect(count("Charged over USB-C", "C", "tool")).toBe(0);
    expect(count("Rich in vitamin C", "C", "tool")).toBe(0);
    expect(count("Funding: Series A, Series B, Series C", "C", "tool")).toBe(0);
    expect(count("Reported to C-level executives", "C", "tool")).toBe(0);
  });

  it("matches single-letter languages used as names", () => {
    expect(count("Built models in R and Python", "R", "tool")).toBe(1);
    expect(count("Statistical analysis in R.", "R", "tool")).toBe(1);
    expect(count("Languages: Python, R", "R", "tool")).toBe(1);
    expect(count("Proficient in Python, SQL and R", "R", "tool")).toBe(1);
    expect(count("Embedded C/C++ firmware", "C", "tool")).toBe(1);
    expect(count("Wrote drivers in C for ARM boards", "C", "tool")).toBe(1);
    expect(count("R programming and Shiny apps", "R", "tool")).toBe(1);
    expect(count("- Knowledge of R is a plus", "R", "tool")).toBe(1);
    expect(count("Working knowledge of C and Python", "C", "tool")).toBe(1);
    expect(count("Wrote it in the key of C", "C", "tool")).toBe(0);
    expect(count("Passed with a grade of C", "C", "tool")).toBe(0);
    expect(count("Analysed survey data with SQL/R and Tableau", "R", "tool")).toBe(1);
    expect(count("Ran the A/B tests for the launch", "B", "tool")).toBe(0);
  });

  it("does not treat a line start as a list", () => {
    expect(count("Excel at stakeholder communication", "Excel", "tool")).toBe(0);
    expect(count("Segment customers by lifetime value", "Segment", "tool")).toBe(0);
    expect(count("Drive revenue growth", "Drive", "tool")).toBe(0);
    expect(count("- Drive revenue growth across EMEA", "Drive", "tool")).toBe(0);
    expect(count("Led the team.\nExcel at stakeholder communication", "Excel")).toBe(0);
    expect(count("Grew revenue. Drive is what I bring", "Drive", "tool")).toBe(0);
  });

  it("does not report prose look-alikes as present in the profile", () => {
    const p = profileWith({
      summary: "Reacted quickly to production incidents.",
      bullets: ["Excel at stakeholder communication", "Raised a Series C round"],
    });
    p.contact = { ...p.contact, fullName: "Michael R. Johnson" };
    p.rawText = "Michael R. Johnson\nReacts well under pressure";
    const ks = [kw("React", "tool"), kw("R", "tool"), kw("Excel", "tool"), kw("C", "tool")];
    expect(statusOf(p, ks)).toEqual({ React: "missing", R: "missing", Excel: "missing", C: "missing" });
  });
});

/* ------------------------------------------------------------------ */
/* Finding 6: names that are ordinary words, written in lowercase       */
/* ------------------------------------------------------------------ */

describe("lowercase names in lists (finding 6)", () => {
  const list = "tools: excel, word, spark, go, rust, r, sql, swift";
  const terms = ["Excel", "Word", "Spark", "Go", "Rust", "R", "SQL", "Swift"];

  it("matches every name in a lowercase skills list", () => {
    for (const t of terms) expect(count(list, t, "tool"), t).toBe(1);
    for (const t of terms) expect(count(list, t), t).toBe(1);
  });

  it("matches names in other list and name contexts", () => {
    expect(count("excel, word, powerpoint, outlook", "Excel", "tool")).toBe(1);
    expect(count("Built pricing models in excel", "Excel", "tool")).toBe(1);
    expect(count("Wrote services using go", "Go", "tool")).toBe(1);
    expect(count("Office: excel", "Excel", "tool")).toBe(1);
    expect(count("• Excel", "Excel", "tool")).toBe(1);
    expect(count("Excel (advanced)", "Excel", "tool")).toBe(1);
    expect(count("Advanced Excel", "Excel", "tool")).toBe(1);
    expect(count("Skills: Excel, Word", "Excel")).toBe(1);
    expect(count("Python | Spark | Airflow", "Spark", "tool")).toBe(1);
    expect(count("Polish: Native", "Polish", "language")).toBe(1);
  });

  it("accepts a sentence-initial name followed by what only a product has", () => {
    expect(count("- Excel models for pricing", "Excel", "tool")).toBe(1);
    expect(count("Excel skills required", "Excel", "tool")).toBe(1);
    expect(count("Cleaned the data for analysis. Spark jobs ran nightly", "Spark", "tool")).toBe(1);
    expect(count("Drive integration across teams", "Drive", "tool")).toBe(0);
    expect(count("Segment users by lifetime value", "Segment", "tool")).toBe(0);
    expect(count("Spark interest in data literacy", "Spark", "tool")).toBe(0);
  });

  it("reads a Latin word inside Chinese or Japanese prose as a name", () => {
    expect(count("熟练使用excel和word", "Excel", "tool")).toBe(1);
    expect(count("熟练使用excel和word", "Word", "tool")).toBe(1);
    expect(count("B轮和C轮融资", "C", "tool")).toBe(0);
  });

  it("still rejects ordinary words in running prose", () => {
    expect(count("I excel at planning", "Excel", "tool")).toBe(0);
    expect(count("Took swift action on incidents", "Swift", "tool")).toBe(0);
    expect(count("Ready to go live next week", "Go", "tool")).toBe(0);
    expect(count("Built the go to market plan", "Go", "tool")).toBe(0);
    expect(count("Worked in teams of five", "Teams", "tool")).toBe(0);
    expect(count("Known for drive, energy and focus", "Drive", "tool")).toBe(0);
    expect(count("Gave my word to the client", "Word", "tool")).toBe(0);
    expect(count("Polish the pitch deck", "Polish", "language")).toBe(0);
  });

  it("finds a lowercase skills list in the profile and does not flag it", () => {
    const p = profileWith({ bullets: ["Built pricing models in excel"], skills: [["tools", ["excel", "word", "spark", "go", "rust", "r", "sql", "swift"]]] });
    const ks = terms.map((t) => kw(t, "tool"));
    const status = statusOf(p, ks);
    for (const t of terms) expect(status[t], t).toBe("exact");
    expect(checkIntegrity(profileToResume(p), p, { keywords: ks, matches: matchProfileKeywords(p, ks), currentYear: 2026 })).toEqual([]);
  });
});

/* ------------------------------------------------------------------ */
/* Finding 9: scripts written without spaces, and accents               */
/* ------------------------------------------------------------------ */

const ZH_JD = "岗位职责：负责数据分析和报告，熟悉SQL和Python，参与项目管理，熟练使用Tableau。";
const JA_JD = "データ分析の経験があり、SQLとPythonを使用できる方。";

describe("text without spaces (finding 9)", () => {
  it("separates Latin runs from Han, Kana and Thai text", () => {
    expect(tokenize("熟悉SQL和Python")).toEqual(expect.arrayContaining(["sql", "python"]));
    expect(count("熟悉SQL和Python", "SQL", "hard_skill")).toBe(1);
    expect(count("熟悉SQL和Python", "Python", "hard_skill")).toBe(1);
    expect(count("熟练使用Tableau。", "Tableau", "tool")).toBe(1);
    expect(count("SQLとPythonを使用", "Python", "hard_skill")).toBe(1);
  });

  it("finds Chinese, Japanese and Thai keywords on word boundaries", () => {
    expect(count(ZH_JD, "数据分析", "hard_skill")).toBe(1);
    expect(count(ZH_JD, "项目管理", "hard_skill")).toBe(1);
    expect(count(JA_JD, "データ分析", "hard_skill")).toBe(1);
    expect(count("ประสบการณ์ด้านการวิเคราะห์ข้อมูล", "การวิเคราะห์ข้อมูล", "hard_skill")).toBe(1);
    expect(count(ZH_JD, "机器学习", "hard_skill")).toBe(0);
    expect(count(ZH_JD, "据分", "hard_skill")).toBe(0);
  });

  it("keeps every keyword of a Chinese or Japanese posting", () => {
    const zh = finalizeKeywords(
      ["数据分析", "SQL", "Python", "项目管理", "Tableau"].map((term) => ({ term, category: "hard_skill" as const })),
      ZH_JD,
    );
    expect(zh.map((k) => k.term).sort()).toEqual(["Python", "SQL", "Tableau", "数据分析", "项目管理"].sort());
    const ja = finalizeKeywords(
      ["データ分析", "SQL", "Python"].map((term) => ({ term, category: "hard_skill" as const })),
      JA_JD,
    );
    expect(ja.map((k) => k.term).sort()).toEqual(["Python", "SQL", "データ分析"].sort());
  });

  it("folds accents for comparison but keeps the written form", () => {
    expect(kind("Gestion de proyectos ágiles", "gestión de proyectos", "hard_skill")).toBe("exact");
    expect(kind("Experiencia en gestión de proyectos", "Gestion de proyectos", "hard_skill")).toBe("exact");
    expect(count("Lived in İstanbul", "istanbul")).toBe(1);
    expect(count("Straße und Verkehr", "strasse")).toBe(1);
    expect(tokenizeDetailed("Gestión")[0].raw).toBe("Gestión");
    const p = profileWith({ bullets: ["Experiencia en gestión de proyectos"] });
    const m = matchProfileKeywords(p, [kw("Gestion de proyectos", "hard_skill")]);
    expect(m[0].status).toBe("exact");
    expect(m[0].evidence).toContain("gestión de proyectos");
  });
});

describe("text without spaces, without Intl.Segmenter (finding 9)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it("falls back to character tokens and still finds keywords", async () => {
    vi.resetModules();
    vi.stubGlobal("Intl", { ...Intl, Segmenter: undefined });
    const fresh = await import("./match");
    const { tokenize: tokenizeFallback } = await import("./normalize");
    expect(tokenizeFallback("数据分析")).toEqual(["数", "据", "分", "析"]);
    expect(fresh.findKeyword(ZH_JD, { term: "数据分析", category: "hard_skill" }).count).toBe(1);
    expect(fresh.findKeyword(ZH_JD, { term: "SQL", category: "hard_skill" }).count).toBe(1);
    expect(fresh.findKeyword(JA_JD, { term: "データ分析" }).count).toBe(1);
    expect(fresh.findKeyword(ZH_JD, { term: "机器学习" }).count).toBe(0);
    const { finalizeKeywords: finalize } = await import("./keywords");
    const terms = ["数据分析", "SQL", "Python", "项目管理", "Tableau", "跨部门沟通协调"];
    const found = finalize(terms.map((term) => ({ term, category: "hard_skill" as const })), ZH_JD + "具备跨部门沟通协调能力。");
    expect(found.map((k) => k.term).sort()).toEqual([...terms].sort());
    const { isVerbatimQuote: quoteCheck } = await import("./matchProfile");
    expect(quoteCheck("负责数据分析和报告", ZH_JD)).toBe(true);
    expect(quoteCheck("数据分析", ZH_JD)).toBe(false);
  });
});

/* ------------------------------------------------------------------ */
/* Finding 11: quotes stitched together with ellipses                   */
/* ------------------------------------------------------------------ */

describe("verbatim quotes (finding 11)", () => {
  const p = profileWith({
    summary: "Data analyst who turns product data into decisions for growth teams.",
    bullets: [
      "Built 14 Tableau dashboards used by 200 sales staff, cutting reporting time by 30%.",
      "Shipped two mobile applications to the app stores with a team of four.",
      "Supported 200 enterprise customers through the migration to the new platform.",
      "Reduced the average batch size by half without losing accuracy.",
    ],
  });
  const text = [p.summary, ...p.experience[0].bullets].join("\n");

  it("rejects single words and fragments stitched across lines", () => {
    expect(isVerbatimQuote("a ... e ... i ... o ... t ... n ... s", text)).toBe(false);
    expect(isVerbatimQuote("Built ... applications ... customers ... size", text)).toBe(false);
    expect(isVerbatimQuote("Built 14 Tableau dashboards ... two mobile applications to the app stores", text)).toBe(false);
    expect(isVerbatimQuote("cutting reporting time by 30% ... built 14 Tableau dashboards", text)).toBe(false);
    expect(isVerbatimQuote("Built 14 Tableau ... used by 200 ... sales staff, cutting ... reporting time by 30%", text)).toBe(false);
    expect(isVerbatimQuote("Built 14 ... by 200 sales staff", text)).toBe(false);
    expect(isVerbatimQuote("uilt 14 Tableau dashboards used", text)).toBe(false);
  });

  it("accepts contiguous quotes and ordered fragments from one line", () => {
    expect(isVerbatimQuote("Shipped two mobile applications to the app stores", text)).toBe(true);
    expect(isVerbatimQuote("“Built 14 Tableau dashboards used by 200 sales staff”", text)).toBe(true);
    expect(isVerbatimQuote("Built 14 Tableau dashboards ... cutting reporting time", text)).toBe(true);
    expect(isVerbatimQuote("Built 14 Tableau dashboards … 200 sales staff … reporting time by 30%", text)).toBe(true);
    expect(isVerbatimQuote("...supported 200 enterprise customers through the migration...", text)).toBe(true);
  });

  it("accepts quotes across a hard-wrapped line of the original CV", () => {
    const raw = "Led a cross-functional team of 12 engineers to deliver\nthe new billing platform on time and under budget.\nManaged vendor contracts.";
    expect(isVerbatimQuote("team of 12 engineers to deliver the new billing platform", raw)).toBe(true);
    expect(isVerbatimQuote("Led a cross-functional team ... the new billing platform", raw)).toBe(true);
    expect(isVerbatimQuote("on time and under budget ... Managed vendor contracts", raw)).toBe(false);
  });

  it("measures Chinese quotes in words, not Latin characters", () => {
    const zh = "负责数据分析和报告，熟悉SQL和Python。\n参与项目管理工作，带领五人团队完成交付。";
    expect(isVerbatimQuote("负责数据分析和报告", zh)).toBe(true);
    expect(isVerbatimQuote("负责数据分析 ... 熟悉SQL和Python", zh)).toBe(true);
    expect(isVerbatimQuote("负责数据分析 ... 带领五人团队完成交付", zh)).toBe(false);
    expect(isVerbatimQuote("数据分析", zh)).toBe(false);
  });

  it("does not let a stitched quote upgrade a gap", () => {
    const ks = [kw("customer success", "domain")];
    const matches = matchProfileKeywords(p, ks);
    expect(matches[0].status).toBe("missing");
    const stitched = mergeMatches(matches, [{ keywordId: ks[0].id, status: "supported", evidence: "Built ... applications ... customers ... size" }], p);
    expect(stitched[0].status).toBe("missing");
    const real = mergeMatches(matches, [{ keywordId: ks[0].id, status: "supported", evidence: "Supported 200 enterprise customers through the migration" }], p);
    expect(real[0].status).toBe("supported");
  });
});

/* ------------------------------------------------------------------ */
/* Robustness                                                           */
/* ------------------------------------------------------------------ */

describe("robustness", () => {
  it("handles words that name built-in object properties", () => {
    expect(() => tokenize("Wrote a class constructor and toString, valueOf, hasOwnProperty")).not.toThrow();
    expect(count("Wrote a class constructor", "constructor", "hard_skill")).toBe(1);
    expect(count("toString and valueOf", "toString", "tool")).toBe(1);
  });
});

/* ------------------------------------------------------------------ */
/* Performance: these run on every keystroke                            */
/* ------------------------------------------------------------------ */

describe("performance", () => {
  it("stays linear on a long text", () => {
    const line = "Built pricing models in Excel, SQL and R for the sales team; Drive revenue growth. tools: excel, word, go\n";
    const text = line.repeat(1500);
    const ks = ["Excel", "Word", "Go", "R", "C", "Drive", "React", "Node.js", ".NET", "REST API", "Salesforce", "InDesign"].map((t) => kw(t, "tool"));
    const t0 = performance.now();
    for (const k of ks) findKeyword(text, k);
    expect(performance.now() - t0).toBeLessThan(3000);
  });
});

describe("different tools are never the same tool", () => {
  it("accepts only variants that name the same product", () => {
    const same: Array<[string, string]> = [
      ["Power BI", "PowerBI"], ["Power BI", "Microsoft Power BI"], ["Excel", "Microsoft Excel"], ["Apache Kafka", "Kafka"],
      ["Kubernetes", "k8s"], ["Google Cloud Platform", "GCP"], ["Python", "Python 3"], ["React", "React.js"], ["HTML", "HTML5"],
    ];
    for (const [term, v] of same) expect(trustedVariant(term, v), `${term} ~ ${v}`).toBe(true);
    const different: Array<[string, string]> = [
      ["Power BI", "Tableau"], ["Tableau", "Looker"], ["Java", "JavaScript"], ["SQL Server", "SQL"], ["Angular", "AngularJS"],
      ["Adobe Photoshop", "Adobe Illustrator"], ["AWS", "Azure"], ["Scrum", "Kanban"],
    ];
    for (const [term, v] of different) expect(trustedVariant(term, v), `${term} ~ ${v}`).toBe(false);
  });

  it("does not match a tool in the profile through a variant that names another tool", () => {
    const p = profileWith({ bullets: ["Built Power BI dashboards for the sales team"] });
    const [m] = matchProfileKeywords(p, [kw("Tableau", "tool", ["Power BI"])]);
    expect(m.status).toBe("missing");
    // Also when the model filed the tool as a skill.
    const [asSkill] = matchProfileKeywords(p, [kw("Tableau", "hard_skill", ["Power BI", "BI dashboards"])]);
    expect(asSkill.status).toBe("missing");
    // A name offered as the variant of a described skill is not taken either.
    const [viz] = matchProfileKeywords(p, [kw("data visualisation", "hard_skill", ["Power BI"])]);
    expect(viz.status).toBe("missing");
  });

  it("keeps the variants of a described skill and the same product under another spelling", () => {
    const p = profileWith({ bullets: ["Managed senior stakeholders across three regions", "Built PowerBI reports"] });
    const [soft] = matchProfileKeywords(p, [kw("stakeholder management", "soft_skill", ["managed senior stakeholders"])]);
    expect(soft.status).toBe("variant");
    const [tool] = matchProfileKeywords(p, [kw("Power BI", "tool", ["PowerBI"])]);
    expect(tool.status).not.toBe("missing");
  });

  it("does not let the AI judge a tool supported from other wording, whatever its category", () => {
    const p = profileWith({ bullets: ["Built Power BI dashboards for the sales team"] });
    const tableau = { ...kw("Tableau", "hard_skill"), evidence: "Experience with Tableau or a similar BI tool" };
    const missing = matchProfileKeywords(p, [tableau]);
    const merged = mergeMatches(missing, [{ keywordId: tableau.id, status: "supported", evidence: "Built Power BI dashboards for the sales team" }], p, [tableau]);
    expect(merged[0].status).toBe("missing");
    // A described skill can still be judged from other wording.
    const story = kw("data storytelling", "soft_skill");
    const told = mergeMatches(matchProfileKeywords(p, [story]), [{ keywordId: story.id, status: "supported", evidence: "Built Power BI dashboards for the sales team" }], p, [story]);
    expect(told[0].status).toBe("supported");
  });

  it("still finds the term in the posting through the model's wording", () => {
    const ks = finalizeKeywords([{ term: "Power BI", category: "tool", variants: ["PowerBI"] }], "Experience with PowerBI dashboards is a plus.");
    expect(ks).toHaveLength(1);
    expect(ks[0].evidence).toMatch(/PowerBI/);
  });
});
