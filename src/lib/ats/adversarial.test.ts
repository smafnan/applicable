/**
 * Adversarial checks of the ATS engine, written independently of the review
 * findings and of the fixes' own tests. Every block attacks one rule from
 * both sides: what must NOT match (or must be flagged) and what MUST match
 * (or must not be flagged). The product promise behind them: a keyword is
 * never reported present when the profile lacks it, and the profile's own
 * content is never flagged as invented.
 */
import { describe, expect, it } from "vitest";
import { emptyProfile, newId, profileToResume } from "@/lib/resume";
import type { CoverLetter, JobKeyword, KeywordCategory, MasterProfile } from "@/lib/types";
import {
  checkCoverLetterIntegrity,
  checkIntegrity,
  dateKey,
  finalizeKeywords,
  findKeyword,
  indexText,
  isVerbatimQuote,
  matchProfileKeywords,
  mergeMatches,
  profileToPlainText,
  scoreResume,
  usableKeywords,
} from "./index";

type Case = [text: string, term: string, category: KeywordCategory | undefined, variants?: string[]];

const hits = (text: string, term: string, category?: KeywordCategory, variants: string[] = []) =>
  findKeyword(text, { term, variants, category }).count;

function kw(term: string, category: KeywordCategory, variants: string[] = []): JobKeyword {
  const id = `kw_${term.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;
  return { id, term, variants, category, importance: "must", weight: 5, frequency: 1, evidence: "" };
}

function simpleProfile(bullets: string[], startDate = "2019"): MasterProfile {
  const p = emptyProfile();
  p.contact = { ...p.contact, fullName: "Alex Moreno", headline: "Analyst" };
  p.experience = [
    { id: newId("exp"), title: "Analyst", company: "Fabrikam", location: "", startDate, endDate: "Present", description: "", bullets },
  ];
  return p;
}

/** Flags raised when the profile's first role's bullets are replaced by `cv`. */
function figureFlags(profileBullets: string[], cv: string[]) {
  const p = simpleProfile(profileBullets);
  const r = profileToResume(p);
  r.experience[0].bullets = cv;
  return checkIntegrity(r, p, { currentYear: 2026 });
}

const letter = (paragraphs: string[]): CoverLetter => ({
  date: "", recipientName: "", recipientTitle: "", company: "", companyAddress: "", subject: "", greeting: "",
  paragraphs, closing: "", signature: "",
});

/* ------------------------------------------------------------------ */
/* Tool names that are ordinary words                                  */
/* ------------------------------------------------------------------ */

describe("tool names that are ordinary words", () => {
  it.each<Case>([
    ["Acted swift and decisive on outages", "Swift", "tool"],
    ["Rust prevention coating for steel bridges", "Rust", "tool"],
    ["Teams of 12 engineers reported to me", "Teams", "tool"],
    ["Access to finance was limited for small firms", "Access", "tool"],
    ["Outlook for the quarter was positive", "Outlook", "tool"],
    ["Linked in-house teams with outside vendors", "LinkedIn", "tool"],
    ["Reduced the work day to 7 hours", "Workday", "tool"],
  ])("does not read prose as a name: %s (%s)", (text, term, category) => {
    expect(hits(text, term, category)).toBe(0);
  });

  it.each<Case>([
    ["Tools: Excel, Word, Access, Outlook", "Access", "tool"],
    ["Tools: Excel, Word, Access, Outlook", "Outlook", "tool"],
    ["Microsoft Excel (advanced)", "Excel", "tool"],
    ["Languages: Go, Rust, Swift", "Swift", "language"],
    ["Skills: drive, docs, sheets", "Drive", "tool"],
    ["google drive, dropbox, box", "Drive", "tool"],
    ["Excel dashboards for the CFO, refreshed weekly", "Excel", "tool"],
    ["Spark Streaming jobs for clickstream data", "Spark", "tool"],
  ])("still reads names in lists and name contexts: %s (%s)", (text, term, category) => {
    expect(hits(text, term, category)).toBeGreaterThan(0);
  });
});

/* ------------------------------------------------------------------ */
/* Lists of ordinary words (soft skills, strengths, hobbies)           */
/* ------------------------------------------------------------------ */

describe("lists that hold ordinary words, not tools", () => {
  it.each<Case>([
    ["Strengths: drive, focus, resilience", "Drive", "tool"],
    ["Strengths: drive, focus, resilience", "Google Drive", "tool", ["Drive"]],
    ["Soft skills: drive, focus, empathy", "Drive", "tool"],
    ["Strengths: Drive, Focus, Resilience", "Focus", "tool"],
    ["Interests: Go, chess, hiking", "Go", "language"],
    ["Hobbies: chess, go, sailing", "Go", "language"],
    ["Interests: sketch, origami, rust restoration", "Sketch", "tool"],
    ["Values: lean, focus, impact", "Lean", "tool"],
    ["Location: Spring, TX", "Spring", "tool"],
    ["Options: A, B, C", "C", "language"],
    ["Ratings: A, B, C, D", "C", "language"],
  ])("does not read %s as naming %s", (text, term, category, variants) => {
    expect(hits(text, term, category, variants)).toBe(0);
  });

  it.each<Case>([
    ["Soft skills: stakeholder management, negotiation", "stakeholder management", "soft_skill"],
    ["Values: lean, focus, impact", "Lean", "methodology"],
    ["Interests: NLP research, chess", "natural language processing", "hard_skill"],
    ["Languages: C, R, Python", "C", "language"],
    ["Languages: C, R, Python", "R", "language"],
    ["Programming: C, D, Rust", "C", "language"],
  ])("still finds real skills in such lists: %s (%s)", (text, term, category) => {
    expect(hits(text, term, category)).toBeGreaterThan(0);
  });
});

/* ------------------------------------------------------------------ */
/* Acronyms                                                            */
/* ------------------------------------------------------------------ */

describe("acronyms", () => {
  it.each<Case>([
    ["Took a well-earned rest after the launch", "REST API", "hard_skill", ["REST"]],
    ["Made it work across three teams", "IT", "hard_skill"],
    ["Spent 1 hr daily on support tickets", "HR", "hard_skill"],
    ["Daily stand-up at 5 PM", "PM", "hard_skill"],
    ["Drained the sap from maple trees", "SAP", "tool"],
  ])("does not read an ordinary word or a time as an acronym: %s (%s)", (text, term, category, variants) => {
    expect(hits(text, term, category, variants)).toBe(0);
  });

  it.each<Case>([
    ["Designed REST endpoints for billing", "REST API", "hard_skill", ["REST"]],
    ["Led the AI roadmap for search", "artificial intelligence", "hard_skill"],
    ["Trained ML models on sales data", "machine learning", "hard_skill"],
    ["wrote sql queries daily", "SQL", "hard_skill"],
    ["Deployed on aws lambda", "AWS", "tool"],
    ["Led IT support for 300 staff", "IT", "hard_skill"],
    ["Partnered with HR on hiring", "HR", "hard_skill"],
    ["Implemented SAP S/4HANA for finance", "SAP", "tool"],
    ["Produced CAD drawings for 40 sites", "CAD", "tool"],
  ])("matches acronyms written as acronyms: %s (%s)", (text, term, category, variants) => {
    expect(hits(text, term, category, variants)).toBeGreaterThan(0);
  });

  it("ignores an ambiguous short form supplied as a variant of a long form", () => {
    expect(hits("Screened 300 CVs per month", "Computer Vision", "hard_skill", ["CV"])).toBe(0);
    expect(hits("Updated my CV weekly", "Computer Vision (CV)", "hard_skill")).toBe(0);
    expect(hits("Senior PM at Acme", "Product Manager", "qualification", ["PM"])).toBe(0);
    expect(hits("BA (Hons) English Literature", "Business Analyst", "qualification", ["BA"])).toBe(0);
  });

  it("keeps the long form, and the short form when the posting's own term is the short form", () => {
    expect(hits("Built Computer Vision pipelines", "Computer Vision", "hard_skill", ["CV"])).toBe(1);
    expect(hits("Computer Vision (CV) research", "Computer Vision (CV)", "hard_skill")).toBe(1);
    expect(hits("Built CV pipelines", "CV", "hard_skill")).toBe(1);
    expect(hits("Senior Product Manager", "Product Manager", "qualification", ["PM"])).toBe(1);
  });
});

/* ------------------------------------------------------------------ */
/* Compounds                                                           */
/* ------------------------------------------------------------------ */

describe("compounds written with a hyphen, a space or closed", () => {
  it.each<Case>([
    ["Senior front end engineer", "front-end", "hard_skill"],
    ["Fullstack developer", "full stack", "hard_skill"],
    ["Full-stack developer", "fullstack", "hard_skill"],
    ["Ran an e commerce store", "e-commerce", "domain"],
    ["Dashboards in PowerBI", "Power BI", "tool"],
    ["Built back-end services", "backend", "hard_skill"],
  ])("matches %s for %s", (text, term, category) => {
    expect(hits(text, term, category)).toBeGreaterThan(0);
  });

  it.each<Case>([
    ["Linked in-house teams with vendors", "LinkedIn", "tool"],
    ["Built a share point of view on pricing", "SharePoint", "tool"],
    ["Opened a word press release", "WordPress", "tool"],
  ])("does not glue %s into %s", (text, term, category) => {
    expect(hits(text, term, category)).toBe(0);
  });
});

/* ------------------------------------------------------------------ */
/* Names with symbols, dots and single letters                         */
/* ------------------------------------------------------------------ */

describe("C++, C#, .NET, Node.js, Next.js, Vue.js, Objective-C, F#, Go, R", () => {
  it.each<Case>([
    ["Wrote C++17 code for trading", "C++", "language"],
    ["Maintained C/C++ firmware", "C", "language"],
    ["Wrote F# scripts for pricing", "F#", "language"],
    ["Built iOS apps in Objective-C", "Objective-C", "language"],
    ["Built ASP.NET MVC apps", ".NET", "tool"],
    ["Wrote C#/.NET services", "C#", "language"],
    ["Built APIs with Node", "Node.js", "tool"],
    ["Built APIs with nodejs", "Node.js", "tool"],
    ["Shipped NextJS sites", "Next.js", "tool"],
    ["Senior Next JS developer", "Next.js", "tool"],
    ["Skills: next js, react", "Next.js", "tool"],
    ["Built SPAs in Vue", "Vue.js", "tool"],
    ["Built SPAs in VueJS", "Vue.js", "tool"],
    ["Wrote Golang services", "Go", "language"],
    ["Statistical modelling in R and Python", "R", "language"],
    ["Experience with R, SQL and Tableau", "R", "language"],
    ["Migrated services from Python to Go", "Go", "language"],
    ["Wir nutzen Go für Microservices", "Go", "language"],
    ["React Native apps for iOS", "React", "tool"],
  ])("matches %s for %s", (text, term, category) => {
    expect(hits(text, term, category)).toBeGreaterThan(0);
  });

  it.each<Case>([
    ["C# services on Azure", "C", "language"],
    ["Built iOS apps in Objective-C", "C", "language"],
    ["R&D budget of $2M", "R", "language"],
    ["Earned grade F in chemistry", "F#", "language"],
    ["Wrote Java services", "JavaScript", "tool"],
    ["C# services on Azure", "C++", "language"],
    ["Each node of the graph", "Node.js", "tool"],
    ["Next, we migrated the database", "Next.js", "tool"],
    ["Wrote the next JS bundle loader", "Next.js", "tool"],
    ["Joined the go-to-market team", "Go", "language"],
    ["Ready To Go Live", "Go", "language"],
    ["Played Pokémon Go with the team", "Go", "language"],
    ["React quickly to incidents", "React", "tool"],
    ["Plan B was ready", "B", "language"],
  ])("does not match %s for %s", (text, term, category) => {
    expect(hits(text, term, category)).toBe(0);
  });
});

/* ------------------------------------------------------------------ */
/* Plural and verb forms of ordinary skills                            */
/* ------------------------------------------------------------------ */

describe("plural and verb forms of ordinary skills", () => {
  it.each<Case>([
    ["Built monthly forecasts for retail", "forecasting", "hard_skill"],
    ["Owned budgets of $2M", "budgeting", "hard_skill"],
    ["Built weekly reports for the board", "reporting", "hard_skill"],
    ["Stakeholder engagement across 4 regions", "stakeholder management", "soft_skill"],
    ["Strong stakeholders management", "stakeholder management", "soft_skill"],
  ])("matches %s for %s", (text, term, category) => {
    expect(hits(text, term, category)).toBeGreaterThan(0);
  });

  it.each<Case>([
    ["Entered a new market in Spain", "marketing", "hard_skill"],
    ["Accounted for 40% of revenue", "accounting", "hard_skill"],
    ["Reports to the CFO weekly", "reporting", "hard_skill"],
    // word order changed: the deterministic engine does not claim it (the AI may, with a quote)
    ["Managed stakeholders across 4 regions", "stakeholder management", "soft_skill"],
  ])("does not match %s for %s", (text, term, category) => {
    expect(hits(text, term, category)).toBe(0);
  });

  it("lets a reordered phrase through only with a verbatim quote", () => {
    const p = simpleProfile(["Managed stakeholders across 4 regions and 3 time zones"]);
    const ks = [kw("stakeholder management", "soft_skill")];
    const m = matchProfileKeywords(p, ks);
    expect(m[0].status).toBe("missing");
    const quoted = mergeMatches(m, [{ keywordId: ks[0].id, status: "supported", evidence: "Managed stakeholders across 4 regions" }], p);
    expect(quoted[0].status).toBe("supported");
    const invented = mergeMatches(m, [{ keywordId: ks[0].id, status: "supported", evidence: "Managed stakeholders across 9 regions" }], p);
    expect(invented[0].status).toBe("missing");
  });
});

/* ------------------------------------------------------------------ */
/* German, French, Chinese and Japanese text                           */
/* ------------------------------------------------------------------ */

describe("German and French CV sentences", () => {
  it.each<Case>([
    ["Kenntnisse in Excel und Word", "Word", "tool"],
    ["Pflege der Excel-Datei für das Controlling", "Excel", "tool"],
    ["Einführung von Teams-Besprechungen", "Teams", "tool"],
    ["Analyse de données avec Python et SQL", "Python", "hard_skill"],
    ["Automatisation du provisioning avec Chef et Ansible", "Chef", "tool"],
  ])("matches %s for %s", (text, term, category) => {
    expect(hits(text, term, category)).toBeGreaterThan(0);
  });

  it.each<Case>([
    ["Leitung von zwei Teams mit 12 Mitarbeitern", "Teams", "tool"],
    ["Aufbau eines Teams von 5 Personen", "Teams", "tool"],
    ["J'ai occupé le poste de Chef de projet", "Chef", "tool"],
    ["Refonte du site en vue de la migration", "Vue.js", "tool"],
  ])("does not match %s for %s", (text, term, category) => {
    expect(hits(text, term, category)).toBe(0);
  });

  it("checks German and French figures by value and unit", () => {
    expect(figureFlags(["Umsatz um 25 Prozent gesteigert"], ["Umsatz um 25 % gesteigert"])).toEqual([]);
    expect(figureFlags(["Umsatz um 25 Prozent gesteigert"], ["Umsatz um 35 % gesteigert"]).map((f) => f.text)).toEqual(["35 %"]);
    expect(figureFlags(["Réduction des coûts de 15 pour cent"], ["Réduction des coûts de 15 %"])).toEqual([]);
    expect(figureFlags(["Leitung eines Teams von 8 Entwicklern"], ["Leitung eines Teams von 18 Entwicklern"]).map((f) => f.text)).toEqual(["18"]);
  });
});

describe("Chinese and Japanese posting sentences", () => {
  it("keeps the keywords a Chinese posting really contains, and drops the rest", () => {
    const jd = "熟悉机器学习和深度学习，有TensorFlow或PyTorch项目经验，了解大语言模型者优先。";
    const terms = finalizeKeywords(
      [
        { term: "机器学习" }, { term: "深度学习" }, { term: "TensorFlow", category: "tool" }, { term: "PyTorch", category: "tool" },
        { term: "大语言模型" }, { term: "Kubernetes", category: "tool" }, { term: "自然语言处理" },
      ],
      jd,
    ).map((k) => k.term);
    expect(terms).toEqual(expect.arrayContaining(["机器学习", "深度学习", "TensorFlow", "PyTorch", "大语言模型"]));
    expect(terms).not.toContain("Kubernetes");
    expect(terms).not.toContain("自然语言处理");
  });

  it("keeps the keywords a Japanese posting really contains, and drops the rest", () => {
    const jd = "AWSでのインフラ構築経験、JavaまたはGoでの開発経験。Kubernetesの知識があれば尚可。";
    const terms = finalizeKeywords(
      [
        { term: "AWS", category: "tool" }, { term: "Java", category: "hard_skill" }, { term: "Go", category: "language" },
        { term: "JavaScript", category: "hard_skill" }, { term: "Kubernetes", category: "tool" }, { term: "インフラ構築" },
        { term: "Docker", category: "tool" },
      ],
      jd,
    ).map((k) => k.term);
    expect(terms).toEqual(expect.arrayContaining(["AWS", "Java", "Go", "Kubernetes", "インフラ構築"]));
    expect(terms).not.toContain("JavaScript");
    expect(terms).not.toContain("Docker");
  });

  it.each<[string, string, KeywordCategory | undefined, number]>([
    ["Pythonを用いたデータ分析の経験", "データ分析", "hard_skill", 1],
    ["Pythonを用いたデータ分析の経験", "Python", "hard_skill", 1],
    ["技能：Excel、Word、PowerPoint", "Word", "tool", 1],
    ["Javaの経験が3年以上", "JavaScript", "hard_skill", 0],
    ["负责项目经理工作", "项目管理", "hard_skill", 0],
    ["负责项目管理工作", "项目管理", "hard_skill", 1],
  ])("%s / %s", (text, term, category, expected) => {
    expect(hits(text, term, category)).toBe(expected);
  });
});

/* ------------------------------------------------------------------ */
/* Figures: units, currencies, ranges, multipliers                     */
/* ------------------------------------------------------------------ */

describe("figures with units, currencies, ranges and multipliers", () => {
  it.each<[profile: string, cv: string]>([
    ["Managed a $2.5M budget", "Managed a $2,500,000 budget"],
    ["Raised €1.2 million in seed funding", "Raised €1.2M in seed funding"],
    ["Cut latency from 1.2 s to 300 ms", "Cut latency to 300ms"],
    ["Cut latency from 1.2 s to 300 ms", "Cut latency to 0.3 seconds"],
    ["Saved 20–30% on cloud spend", "Saved 30% on cloud spend"],
    ["Tripled revenue in two years", "Grew revenue 3x"],
    ["Served 10,000 users", "Served 10k users"],
    ["Stored 2 TB of logs", "Stored 2,000 GB of logs"],
    ["Shipped 12 releases", "Shipped a dozen releases"],
    ["Managed budgets of $20–30M", "Managed a $20M budget"],
    ["Hired 5-10k contractors", "Hired 5k contractors"],
    ["Sold to 2–3 million users", "Sold to 2 million users"],
    ["Managed a 500K budget", "Managed a €500K budget"],
    ["Managed a $500K budget", "Managed a 500K USD budget"],
    ["Answered calls 24/7 for ISO 27001 audits", "Answered calls 24/7 for ISO 27001 audits"],
    ["Used Python 3 and Windows 11", "Used Python 3 and Windows 11"],
  ])("accepts %s rewritten as %s", (profile, cv) => {
    expect(figureFlags([profile], [cv])).toEqual([]);
  });

  it.each<[profile: string, cv: string, flagged: string]>([
    ["Cut latency from 1.2 s to 300 ms", "Cut latency to 250ms", "250ms"],
    ["Saved 20–30% on cloud spend", "Saved 25% on cloud spend", "25%"],
    ["Grew revenue 3x with a team of 4", "Grew revenue 4x", "4x"],
    ["Ran a $4 million product line", "Ran a $40M product line", "$40M"],
    ["Served 10 users in the pilot", "Served 10k users", "10k"],
    ["Delivered 30 projects", "Improved margin by 30%", "30%"],
    ["Reduced build time by 40 minutes", "Reduced build time by 40 hours", "40 hours"],
    ["Managed budgets of $20–30M", "Managed a $25M budget", "$25M"],
    ["Increased sign-ups by 1.5x", "Increased sign-ups by 150%", "150%"],
  ])("flags %s rewritten as %s", (profile, cv, flagged) => {
    expect(figureFlags([profile], [cv]).map((f) => f.text)).toEqual([flagged]);
  });

  it("flags an amount moved to another currency, and names the profile's", () => {
    const flags = figureFlags(["Managed a $500K budget and £500K in grants"], ["Managed a €500K budget"]);
    expect(flags.map((f) => [f.text, f.severity])).toEqual([["€500K", "high"]]);
    expect(flags[0].reason).toContain("$ / £");
  });

  it("does not let an unrelated figure back a claim about years of experience", () => {
    const p = simpleProfile(["Built 12 dashboards"], "2018");
    const r = profileToResume(p);
    r.summary = "Analyst with 12 years of experience.";
    expect(checkIntegrity(r, p, { currentYear: 2026 }).map((f) => f.text)).toEqual(["12"]);
    r.summary = "Analyst with 8 years of experience.";
    expect(checkIntegrity(r, p, { currentYear: 2026 })).toEqual([]);
    const stated = simpleProfile(["Built 12 dashboards"], "");
    stated.summary = "Analyst with 12 years of experience across retail and banking.";
    const s = profileToResume(stated);
    s.summary = "Analyst with 12 years of experience.";
    expect(checkIntegrity(s, stated, { currentYear: 2026 })).toEqual([]);
  });
});

/* ------------------------------------------------------------------ */
/* Dates                                                               */
/* ------------------------------------------------------------------ */

describe("dates in several formats and languages", () => {
  it.each<[string, string]>([
    ["2019-03", "March 2019"],
    ["03/2019", "Mar 2019"],
    ["3.2019", "Mar. 2019"],
    ["März 2019", "03/2019"],
    ["Mai 2019", "May 2019"],
    ["Okt. 2019", "Oct 2019"],
    ["janv. 2020", "Jan 2020"],
    ["févr. 2020", "Feb 2020"],
    ["juin 2020", "June 2020"],
    ["juillet 2020", "07/2020"],
    ["Dezember 2021", "Dec 2021"],
    ["diciembre 2021", "12/2021"],
    ["heute", "Present"],
  ])("treats %s and %s as the same date", (a, b) => {
    expect(dateKey(a)).toBe(dateKey(b));
  });

  it.each<[string, string]>([
    ["Mar 2019", "May 2019"],
    ["juin 2020", "juillet 2020"],
    ["2019", "2020"],
  ])("tells %s from %s", (a, b) => {
    expect(dateKey(a)).not.toBe(dateKey(b));
  });

  it("does not flag a German start date rewritten in another format, but flags a changed one", () => {
    const p = simpleProfile(["Built dashboards"], "März 2019");
    const r = profileToResume(p);
    r.experience[0].startDate = "03/2019";
    expect(checkIntegrity(r, p, { currentYear: 2026 })).toEqual([]);
    r.experience[0].startDate = "Mai 2019";
    expect(checkIntegrity(r, p, { currentYear: 2026 }).map((f) => f.type)).toEqual(["changed_fact"]);
  });
});

/* ------------------------------------------------------------------ */
/* Quotes stitched from fragments                                      */
/* ------------------------------------------------------------------ */

describe("quotes stitched from fragments", () => {
  const text = [
    "Led the migration of 40 legacy services to Kubernetes, cutting hosting costs by 22% within a year.",
    "Mentored four junior engineers and ran the weekly architecture review.",
    "负责数据平台的架构设计，带领5人团队完成迁移。",
  ].join("\n");

  it.each([
    "Led the migration of 40 legacy services to Kubernetes",
    "led the migration of 40 legacy services ... cutting hosting costs by 22%",
    "“Mentored four junior engineers … ran the weekly architecture review”",
    "负责数据平台的架构设计 ... 带领5人团队完成迁移",
  ])("accepts %s", (q) => {
    expect(isVerbatimQuote(q, text)).toBe(true);
  });

  it.each([
    "cutting hosting costs by 22% ... Led the migration of 40 legacy services",
    "Led the migration of 40 legacy services ... Mentored four junior engineers",
    "Led ... migration ... Kubernetes ... costs",
    "Led the migration ... services ... to Kubernetes, cutting ... hosting costs by 22%",
    "ed the migration of 40 legacy services",
    "Led the migration of 400 legacy services to Kubernetes",
    "Mentored four junior engineers and ran the weekly code review",
  ])("rejects %s", (q) => {
    expect(isVerbatimQuote(q, text)).toBe(false);
  });
});

/* ------------------------------------------------------------------ */
/* Skills entries and cover letters                                    */
/* ------------------------------------------------------------------ */

describe("skills entries in a tailored CV", () => {
  const p = simpleProfile(["Built Excel dashboards for the CFO", "Wrote ETL jobs in Python and SQL"]);
  p.skills = [
    { id: "s1", name: "Tools", skills: ["excel", "power bi", "python (pandas, numpy)", "SQL"] },
    { id: "s2", name: "Languages", skills: ["German (C1)", "French"] },
  ];
  const ks = [
    kw("Excel", "tool"), kw("Power BI", "tool"), kw("Python", "hard_skill"), kw("pandas", "tool"), kw("Tableau", "tool"),
    kw("Snowflake", "tool"), kw("ETL", "hard_skill"), kw("German", "language"), kw("Spanish", "language"),
  ];
  const opts = { keywords: ks, matches: matchProfileKeywords(p, ks), currentYear: 2026 };
  const flagsFor = (skill: string) => {
    const r = profileToResume(p);
    r.skills = [{ id: "s", name: "Tools", skills: [skill] }];
    return checkIntegrity(r, p, opts);
  };

  it.each(["Excel", "Microsoft Excel", "Excel (advanced)", "PowerBI", "Python (pandas)", "German (C1)", "SQL, Python", "ETL"])(
    "accepts %s",
    (skill) => {
      expect(flagsFor(skill)).toEqual([]);
    },
  );

  it.each<[string, "high" | "medium"]>([
    ["Python / Tableau", "high"],
    ["Excel, Snowflake", "high"],
    ["Spanish (B2)", "high"],
    ["Kubernetes", "medium"],
    ["Excel & Looker", "medium"],
  ])("flags %s", (skill, severity) => {
    expect(flagsFor(skill).map((f) => f.severity)).toEqual([severity]);
  });

  it("passes the unmodified CV", () => {
    expect(checkIntegrity(profileToResume(p), p, opts)).toEqual([]);
  });
});

describe("cover letters: the employer's facts and the candidate's claims", () => {
  const p = simpleProfile(["Grew activation by 40% across 3 markets", "Managed a team of 6 analysts"], "2018");
  const ks = [kw("Kubernetes", "tool"), kw("Data Engineer", "qualification")];
  const jobText =
    "Contoso Health reaches 3 million patients across 12 countries. Founded in 2009, we have 4,500 employees. " +
    "You will lead a team of 8 engineers on Kubernetes.";
  const opts = { keywords: ks, matches: matchProfileKeywords(p, ks), currentYear: 2026, jobText, jobTitle: "Senior Data Engineer (Kubernetes)" };
  const flagged = (para: string) => checkCoverLetterIntegrity(letter([para]), p, opts).map((f) => f.text);

  it.each([
    "Contoso Health reaches 3 million patients across 12 countries.",
    "Since its founding in 2009, Contoso has grown to 4,500 employees.",
    "I grew activation by 40% across 3 markets.",
    "Your 4,500 employees deserve better tooling.",
    "I am excited to apply for the Senior Data Engineer role.",
    "Contoso erreicht 3 Millionen Patienten.",
    "With my 8 years of experience, I can help Contoso.",
  ])("accepts %s", (para) => {
    expect(flagged(para)).toEqual([]);
  });

  it.each<[string, string]>([
    ["I led a team of 8 engineers.", "8"],
    ["I grew activation by 12%.", "12%"],
    ["I have run Kubernetes clusters for years.", "Kubernetes"],
    ["Ich habe ein Team von 8 Ingenieuren geleitet.", "8"],
    ["With my 11 years of experience, I can help Contoso.", "11"],
  ])("flags %s", (para, text) => {
    expect(flagged(para)).toEqual([text]);
  });
});

/* ------------------------------------------------------------------ */
/* End to end                                                          */
/* ------------------------------------------------------------------ */

describe("end to end: a realistic profile and posting", () => {
  function profile(): MasterProfile {
    const p = emptyProfile();
    p.contact = {
      ...p.contact,
      fullName: "Dana R. Whitfield",
      headline: "Senior Data Analyst",
      email: "dana.whitfield@comcast.net",
      phone: "+1 (512) 555-0148",
      location: "Austin, TX 78701",
      links: [{ label: "Portfolio", url: "behance.net/danaw" }, { label: "LinkedIn", url: "linkedin.com/in/danaw" }],
    };
    p.summary =
      "Data analyst with 7 years of experience turning messy product data into decisions. " +
      "Known for a solid work ethic and staying in tune with customer needs.";
    p.experience = [
      {
        id: "e1", title: "Senior Data Analyst", company: "Northwind Traders", location: "Austin, TX", startDate: "03/2021", endDate: "Present",
        description: "Analytics lead for a sales force of 40 reps.",
        bullets: [
          "Built 14 Tableau dashboards used by 200 sales staff, cutting reporting time by 30%.",
          "Wrote SQL and Python pipelines feeding a Snowflake warehouse of 2 TB.",
          "Reacted quickly to data incidents and coordinated with the rest of the engineering team.",
          "Ran bi-weekly forecasting reviews with Finance; forecasts landed within 5% of actuals.",
          "Managed stakeholders across 4 regions and reported to the VP of Sales.",
        ],
      },
      {
        id: "e2", title: "Data Analyst", company: "Contoso", location: "Dallas, TX", startDate: "Jun 2018", endDate: "Feb 2021", description: "",
        bullets: [
          "Scaled the reporting cluster from 20 to 200 nodes after a Series B round.",
          "Built pricing models in excel and automated them with VBA macros.",
          "Five years of experience in design and branding work for internal reports.",
        ],
      },
    ];
    p.education = [
      { id: "ed1", degree: "BSc", field: "Statistics", institution: "University of Texas at Austin", location: "Austin, TX", startDate: "2014", endDate: "2018", details: ["Thesis on time-series forecasting"] },
    ];
    p.skills = [
      { id: "s1", name: "Tools", skills: ["excel", "tableau", "power bi", "snowflake", "git"] },
      { id: "s2", name: "Languages", skills: ["SQL", "Python (pandas, numpy)"] },
      { id: "s3", name: "Strengths", skills: ["drive", "focus", "curiosity"] },
    ];
    p.projects = [
      {
        id: "p1", name: "Churn model", role: "Lead", url: "", startDate: "2022", endDate: "2023", description: "Predicted churn for 12,000 accounts.",
        bullets: ["Raised recall from 0.61 to 0.78"], technologies: ["Python", "scikit-learn", "dbt"],
      },
    ];
    p.certifications = [{ id: "c1", name: "Tableau Desktop Specialist", issuer: "Tableau", date: "Nov 2022", credentialId: "", url: "" }];
    p.languages = [{ id: "l1", language: "English", proficiency: "Native" }, { id: "l2", language: "German", proficiency: "Professional (C1)" }];
    p.rawText = [
      "Dana R. Whitfield | dana.whitfield@comcast.net | +1 (512) 555-0148 | Austin, TX 78701",
      "behance.net/danaw | linkedin.com/in/danaw",
      "Senior Data Analyst, Northwind Traders, 03/2021 – Present",
    ].join("\n");
    return p;
  }

  const JD = `Senior Data Analyst — Northwind Traders (Austin, TX)
We are looking for a Senior Data Analyst to join our analytics team.
Requirements: 5+ years with SQL and Python, Tableau or Power BI, Excel, Snowflake, dbt and Git.
You will build forecasting models, own stakeholder management with Sales and Finance, and support our Salesforce admins.
Nice to have: R, React, REST APIs, .NET, Node.js, Kubernetes, InDesign, SolidWorks, Business Intelligence (BI), Go, Google Drive, A/B testing, Spanish.`;

  const keywords = finalizeKeywords(
    (
      [
        ["SQL", "hard_skill", "must"], ["Python", "hard_skill", "must"], ["Tableau", "tool", "must"], ["Power BI", "tool", "preferred"],
        ["Excel", "tool", "must"], ["Snowflake", "tool", "preferred"], ["dbt", "tool", "preferred"], ["Git", "tool", "preferred"],
        ["forecasting", "hard_skill", "must"], ["stakeholder management", "soft_skill", "must"], ["Salesforce", "tool", "preferred"],
        ["R", "language", "bonus"], ["React", "tool", "bonus"], ["REST APIs", "hard_skill", "bonus", ["REST"]], [".NET", "tool", "bonus"],
        ["Node.js", "tool", "bonus"], ["Kubernetes", "tool", "bonus"], ["InDesign", "tool", "bonus"], ["SolidWorks", "tool", "bonus"],
        ["Business Intelligence (BI)", "domain", "bonus"], ["Go", "language", "bonus"], ["Google Drive", "tool", "bonus", ["Drive"]],
        ["A/B testing", "methodology", "bonus"], ["Spanish", "language", "bonus"],
      ] as Array<[string, KeywordCategory, "must" | "preferred" | "bonus", string[]?]>
    ).map(([term, category, importance, variants]) => ({ term, category, importance, variants })),
    JD,
    { title: "Senior Data Analyst" },
  );
  const PRESENT = ["SQL", "Python", "Tableau", "Excel", "forecasting", "Power BI", "Snowflake", "dbt", "Git"];

  it("keeps every keyword of the posting", () => {
    expect(keywords).toHaveLength(24);
  });

  it("reports exactly the keywords the profile contains", () => {
    const p = profile();
    const matches = matchProfileKeywords(p, keywords);
    const status = Object.fromEntries(keywords.map((k) => [k.term, matches.find((m) => m.keywordId === k.id)!.status]));
    for (const k of keywords) expect(status[k.term], k.term).toBe(PRESENT.includes(k.term) ? "exact" : "missing");
    expect(usableKeywords(keywords, matches).map((k) => k.term).sort()).toEqual([...PRESENT].sort());
  });

  it("scores the untouched CV without crediting a keyword the profile lacks", () => {
    const p = profile();
    const matches = matchProfileKeywords(p, keywords);
    const report = scoreResume(profileToResume(p), { keywords, title: "Senior Data Analyst", language: "en" }, { matches });
    const found = report.coverage.filter((c) => c.found).map((c) => c.term);
    expect(found.sort()).toEqual([...PRESENT].sort());
    expect(report.score).toBeGreaterThan(50);
  });

  it("raises no integrity flag on the untouched CV", () => {
    const p = profile();
    const matches = matchProfileKeywords(p, keywords);
    const opts = { keywords, matches, currentYear: 2026, jobTitle: "Senior Data Analyst" };
    expect(checkIntegrity(profileToResume(p), p, opts)).toEqual([]);
    expect(checkIntegrity(profileToResume(p), p, { currentYear: 2026 })).toEqual([]);
  });

  it("flags each look-alike keyword when it is written into the CV", () => {
    const p = profile();
    const matches = matchProfileKeywords(p, keywords);
    const r = profileToResume(p);
    const lookAlikes = ["Salesforce", "React", "REST APIs", ".NET", "Node.js", "InDesign", "SolidWorks", "R", "Google Drive"];
    r.skills.push({ id: "s9", name: "More", skills: lookAlikes });
    const flagged = checkIntegrity(r, p, { keywords, matches, currentYear: 2026 }).filter((f) => f.type === "unsupported_skill").map((f) => f.text);
    expect(flagged.sort()).toEqual([...lookAlikes].sort());
  });

  it("keeps the contact line out of the evidence text's figures and keywords", () => {
    const p = profile();
    expect(findKeyword(profileToPlainText(p), kw(".NET", "tool")).count).toBe(0);
    const r = profileToResume(p);
    r.experience[0].bullets[0] = "Built 14 Tableau dashboards used by 555 sales staff, cutting reporting time by 30%.";
    expect(checkIntegrity(r, p, { currentYear: 2026 }).map((f) => f.text)).toEqual(["555"]);
  });
});

describe("end to end: a German profile", () => {
  const p = emptyProfile();
  p.contact = { ...p.contact, fullName: "Jana Becker", headline: "Senior Datenanalystin", email: "jana.becker@web.de", phone: "+49 30 1234567", location: "Berlin" };
  p.summary =
    "Datenanalystin mit 8 Jahren Erfahrung in der Analyse von Vertriebsdaten. Leitung von zwei Teams mit insgesamt 9 Mitarbeitenden.";
  p.experience = [
    {
      id: "e1", title: "Senior Datenanalystin", company: "Muster GmbH", location: "Berlin", startDate: "März 2018", endDate: "heute", description: "",
      bullets: [
        "Aufbau von 12 Dashboards in Power BI für den Vertrieb.",
        "Umsatzprognosen mit Python und SQL, Abweichung unter 5 Prozent.",
        "Pflege der Excel-Datei für das Controlling.",
      ],
    },
  ];
  p.skills = [{ id: "s1", name: "Kenntnisse", skills: ["SQL", "Python", "Power BI", "Excel"] }];
  p.languages = [{ id: "l1", language: "Deutsch", proficiency: "Muttersprache" }, { id: "l2", language: "Englisch", proficiency: "C1" }];
  p.rawText = "Jana Becker | jana.becker@web.de | +49 30 1234567 | Berlin";
  const ks = [
    kw("SQL", "hard_skill"), kw("Python", "hard_skill"), kw("Power BI", "tool"), kw("Excel", "tool"),
    kw("Microsoft Teams", "tool", ["Teams", "MS Teams"]), kw("Tableau", "tool"), kw("Scrum", "methodology"),
  ];
  const matches = matchProfileKeywords(p, ks);
  const opts = { keywords: ks, matches, currentYear: 2026 };

  it("finds the tools the profile names, and not a team of people as Microsoft Teams", () => {
    expect(Object.fromEntries(ks.map((k, i) => [k.term, matches[i].status]))).toEqual({
      SQL: "exact", Python: "exact", "Power BI": "exact", Excel: "exact", "Microsoft Teams": "missing", Tableau: "missing", Scrum: "missing",
    });
  });

  it("accepts the untouched CV and a faithful reformatting", () => {
    expect(checkIntegrity(profileToResume(p), p, opts)).toEqual([]);
    const r = profileToResume(p);
    r.experience[0].startDate = "03/2018";
    r.experience[0].bullets[1] = "Umsatzprognosen mit Python und SQL, Abweichung unter 5 %.";
    r.summary = "Datenanalystin mit 8 Jahren Erfahrung; Leitung von zwei Teams mit insgesamt 9 Mitarbeitenden.";
    expect(checkIntegrity(r, p, opts)).toEqual([]);
  });

  it("flags inflated years and gap tools", () => {
    const r = profileToResume(p);
    r.summary = "Datenanalystin mit 12 Jahren Erfahrung, sicher in Microsoft Teams und Tableau.";
    expect(checkIntegrity(r, p, opts).map((f) => f.text).sort()).toEqual(["12", "Microsoft Teams", "Tableau"]);
  });
});

/* ------------------------------------------------------------------ */
/* Performance                                                         */
/* ------------------------------------------------------------------ */

describe("performance", () => {
  const SENTENCES = [
    "Built 14 Tableau dashboards used by 200 sales staff, cutting reporting time by 30%.",
    "Wrote SQL and Python pipelines feeding a Snowflake warehouse of 2 TB.",
    "Coordinated with the rest of the engineering team on REST APIs and Node.js services.",
    "Ran bi-weekly forecasting reviews with Finance; forecasts landed within 5% of actuals.",
    "Managed stakeholders across 4 regions and reported to the VP of Sales.",
    "Skills: excel, word, spark, go, rust, r, sql, swift, power bi, kubernetes, docker",
    "Led a team of 6 engineers delivering C#/.NET and C++ components for Objective-C clients.",
    "Designed front-end features in React and Next.js with TypeScript and GraphQL.",
    "负责数据分析和报告，熟悉SQL和Python。",
    "Reacted quickly to production incidents and drove the post-mortem process.",
  ];
  const TERMS = [
    "SQL", "Python", "Tableau", "Power BI", "Excel", "Snowflake", "dbt", "Git", "forecasting", "stakeholder management", "Salesforce",
    "Business Intelligence (BI)", "R", "React", "REST API", ".NET", "Node.js", "Kubernetes", "InDesign", "SolidWorks", "Go",
    "A/B testing", "Spanish", "Docker", "TypeScript", "GraphQL", "C#", "C++", "Objective-C", "Next.js", "machine learning",
    "data analysis", "customer success", "project management", "Agile", "Scrum", "JIRA", "Confluence", "AWS", "Azure", "GCP",
    "Spark", "Rust", "Swift", "数据分析",
  ];
  const CATEGORIES: Array<KeywordCategory | undefined> = ["hard_skill", "tool", "language", "methodology", "soft_skill", undefined];

  function cv(words: number, salt: string): string {
    const out: string[] = [];
    let n = 0;
    for (let i = 0; n < words; i++) {
      const s = SENTENCES[i % SENTENCES.length] + (i % 7 === 6 ? `\n- Item ${salt} ${i}\n` : " ");
      out.push(s);
      n += s.split(/\s+/).filter(Boolean).length;
    }
    return out.join("");
  }

  // Other test files run in parallel and only ever add time, so the fastest
  // run is the honest cost; a retry covers a run that lands in a load spike.
  // A real slowdown still fails every attempt.
  it("indexes a 1,500-word CV and matches 45 keywords well under 50 ms", { retry: 2 }, () => {
    expect(TERMS).toHaveLength(45);
    // warm up the module code once, as the app does on its first check
    const warm = indexText(cv(1500, "warm-up"));
    for (const term of TERMS) findKeyword(warm, { term });
    const times: number[] = [];
    for (let run = 0; run < 9; run++) {
      // new text and new keyword spellings each run: nothing is served from a cache
      const text = cv(1500, `run-${run}`);
      const start = performance.now();
      const idx = indexText(text);
      TERMS.forEach((term, i) => findKeyword(idx, { term, variants: [`${term} ${run}`], category: CATEGORIES[i % CATEGORIES.length] }));
      times.push(performance.now() - start);
    }
    expect(Math.min(...times)).toBeLessThan(50);
  });
});
