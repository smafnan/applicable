import { describe, expect, it } from "vitest";
import { emptyProfile, newId, profileToResume } from "@/lib/resume";
import type { JobKeyword, MasterProfile } from "@/lib/types";
import {
  checkIntegrity,
  dateKey,
  extractNumbers,
  finalizeKeywords,
  findKeyword,
  isVerbatimQuote,
  matchProfileKeywords,
  mergeMatches,
  resumeToPlainText,
  scoreResume,
} from "./index";

const hit = (text: string, term: string, variants: string[] = []) => findKeyword(text, { term, variants });

describe("findKeyword", () => {
  it("matches the posting's wording as exact, ignoring case and plural", () => {
    expect(hit("Built REST APIs in Python.", "REST API").matchType).toBe("exact");
    expect(hit("python, sql", "Python").count).toBe(1);
  });
  it("matches acronyms, synonyms and word families as variants", () => {
    expect(hit("Ran SEO campaigns", "Search Engine Optimization").matchType).toBe("variant");
    expect(hit("Search engine optimisation lead", "SEO").matchType).toBe("variant");
    expect(hit("Forecasted quarterly revenue", "forecasting").matchType).toBe("variant");
    expect(hit("Experienced in JS and TS", "JavaScript").matchType).toBe("variant");
  });
  it("treats spaced, hyphenated and closed compounds alike", () => {
    expect(hit("Front end developer", "frontend").count).toBe(1);
    expect(hit("Frontend developer", "front-end").count).toBe(1);
  });
  it("does not match inside other words", () => {
    expect(hit("Javascript developer", "Java").count).toBe(0);
    expect(hit("Reactive programming", "React").count).toBe(0);
    expect(hit("I go to market weekly", "Go").count).toBe(0);
    expect(hit("ready to go live", "Go").count).toBe(0);
  });
  it("needs name-like use for ambiguous short names", () => {
    expect(hit("Languages: Go, Python, R", "Go").count).toBe(1);
    expect(hit("Languages: Go, Python, R", "R").count).toBe(1);
    expect(hit("Reported to C-level", "C").count).toBe(0);
    expect(hit("Skills: Excel, Word", "Excel").count).toBe(1);
    expect(hit("I excel at planning", "Excel").count).toBe(0);
  });
  it("keeps symbols that distinguish technologies", () => {
    expect(hit("C++ and C# services", "C++").count).toBe(1);
    expect(hit("C# services", "C++").count).toBe(0);
    expect(hit("Built .NET services", ".NET").count).toBe(1);
    expect(hit("Node.js and nodejs", "Node.js").count).toBe(2);
  });
});

const JD = `Senior Data Analyst at Northwind. You will build dashboards in Tableau and write SQL every day.
Requirements: 5+ years of SQL, strong Tableau, Python, stakeholder management and A/B testing.
Nice to have: dbt, Snowflake, experience with forecasting.`;

function keywords(): JobKeyword[] {
  return finalizeKeywords(
    [
      { term: "SQL", importance: "must", category: "hard_skill" },
      { term: "Tableau", importance: "must", category: "tool" },
      { term: "Python", importance: "must", category: "hard_skill" },
      { term: "A/B testing", importance: "preferred", category: "methodology" },
      { term: "stakeholder management", importance: "preferred", category: "soft_skill" },
      { term: "dbt", importance: "bonus", category: "tool" },
      { term: "Snowflake", importance: "bonus", category: "tool" },
      { term: "forecasting", importance: "bonus", category: "hard_skill" },
      { term: "Kubernetes", importance: "must", category: "tool" },
      { term: "sql", importance: "preferred" },
      { term: "experience", importance: "must" },
    ],
    JD,
    { title: "Senior Data Analyst" },
  );
}

function profile(): MasterProfile {
  const p = emptyProfile();
  p.contact = { ...p.contact, fullName: "Sam Rivera", email: "sam@example.com", phone: "+1 555 010 2030", location: "Austin, TX", headline: "Data Analyst" };
  p.summary = "Data analyst with 6 years of experience turning product data into decisions.";
  p.experience = [
    {
      id: newId("exp"), title: "Data Analyst", company: "Acme Corp", location: "Austin, TX", startDate: "Mar 2019", endDate: "Present", description: "",
      bullets: [
        "Built 14 Tableau dashboards used by 200 sales staff, cutting reporting time by 30%.",
        "Wrote SQL pipelines and ran split tests on pricing pages with the product team.",
        "Forecasted quarterly demand in Python for a $4M product line.",
      ],
    },
  ];
  p.education = [{ id: newId("edu"), degree: "BSc", field: "Statistics", institution: "UT Austin", location: "", startDate: "2014", endDate: "2018", details: [] }];
  p.skills = [{ id: newId("sk"), name: "Tools", skills: ["SQL", "Tableau", "Python", "Excel"] }];
  return p;
}

describe("finalizeKeywords", () => {
  const ks = keywords();
  it("drops keywords that are not in the posting, generic words and duplicates", () => {
    const terms = ks.map((k) => k.term);
    expect(terms).not.toContain("Kubernetes");
    expect(terms).not.toContain("experience");
    expect(terms.filter((t) => t.toLowerCase() === "sql")).toHaveLength(1);
  });
  it("computes frequency, weight and evidence from the posting", () => {
    const sql = ks.find((k) => k.term === "SQL")!;
    expect(sql.frequency).toBe(2);
    expect(sql.importance).toBe("must");
    expect(sql.weight).toBeGreaterThan(ks.find((k) => k.term === "dbt")!.weight);
    expect(sql.id).toBe("kw_sql");
    expect(JD.replace(/\s+/g, " ")).toContain(sql.evidence.replace(/…/g, "").trim());
  });
});

describe("profile matching", () => {
  const ks = keywords();
  const p = profile();
  const matches = matchProfileKeywords(p, ks);
  const status = (term: string) => matches.find((m) => m.keywordId === ks.find((k) => k.term === term)!.id)!.status;
  it("finds exact, variant and missing keywords", () => {
    expect(status("SQL")).toBe("exact");
    expect(status("forecasting")).toBe("variant");
    expect(status("A/B testing")).toBe("variant"); // "split tests"
    expect(status("Snowflake")).toBe("missing");
  });
  it("lets the AI upgrade a gap only with a real quote", () => {
    const id = ks.find((k) => k.term === "stakeholder management")!.id;
    const fake = mergeMatches(matches, [{ keywordId: id, status: "supported", evidence: "Managed senior stakeholders across regions" }], p);
    expect(fake.find((m) => m.keywordId === id)!.status).toBe("missing");
    const real = mergeMatches(matches, [{ keywordId: id, status: "supported", evidence: "ran split tests on pricing pages with the product team" }], p);
    expect(real.find((m) => m.keywordId === id)!.status).toBe("supported");
    expect(isVerbatimQuote("Built 14 Tableau dashboards ... cutting reporting time", p.experience[0].bullets[0])).toBe(true);
  });
  it("treats confirmed skills as verified", () => {
    const withDbt = { ...p, confirmedSkills: ["dbt"] };
    const m = matchProfileKeywords(withDbt, ks);
    expect(m.find((x) => x.keywordId === "kw_dbt")!.status).toBe("exact");
  });
});

describe("scoreResume", () => {
  const ks = keywords();
  const p = profile();
  const analysis = { keywords: ks, title: "Senior Data Analyst", language: "en" };
  const base = scoreResume(profileToResume(p), analysis);
  it("reports coverage and stats", () => {
    expect(base.score).toBeGreaterThan(30);
    expect(base.score).toBeLessThan(95);
    expect(base.stats.mustTotal).toBe(3);
    expect(base.stats.mustCovered).toBe(3);
    expect(base.stats.quantifiedBullets).toBe(2);
    expect(base.coverage.find((c) => c.term === "Tableau")!.zones).toEqual(expect.arrayContaining(["skills", "experience"]));
    expect(base.suggestions.length).toBeGreaterThan(0);
  });
  it("rewards using the posting's wording and placing keywords up front", () => {
    const better = profileToResume(p);
    better.contact.headline = "Senior Data Analyst";
    better.summary = "Senior Data Analyst with 6 years of experience in SQL, Tableau and Python, turning product data into decisions through A/B testing and forecasting.";
    better.experience[0].bullets[1] = "Wrote SQL pipelines and ran A/B testing on pricing pages with the product team.";
    const improved = scoreResume(better, analysis);
    expect(improved.score).toBeGreaterThan(base.score);
    expect(improved.breakdown.placement).toBeGreaterThan(base.breakdown.placement);
    expect(improved.coverage.find((c) => c.term === "A/B testing")!.matchType).toBe("exact");
  });
  it("is deterministic and penalises stuffing", () => {
    expect(scoreResume(profileToResume(p), analysis)).toEqual(base);
    const stuffed = profileToResume(p);
    stuffed.summary = Array(12).fill("SQL").join(", ");
    const r = scoreResume(stuffed, analysis);
    expect(r.checks.find((c) => c.id === "kw-stuffing")!.status).not.toBe("pass");
  });
});

describe("checkIntegrity", () => {
  const ks = keywords();
  const p = profile();
  const matches = matchProfileKeywords(p, ks);
  const opts = { keywords: ks, matches, currentYear: 2026 };
  it("passes a CV built only from the profile", () => {
    expect(checkIntegrity(profileToResume(p), p, opts)).toEqual([]);
  });
  it("flags invented numbers but accepts reformatted real ones", () => {
    const r = profileToResume(p);
    r.experience[0].bullets[0] = "Built 14 Tableau dashboards for 200 staff, cutting reporting time by 45%.";
    r.experience[0].bullets[2] = "Forecasted demand in Python for a $4 million product line over 7 years.";
    const flags = checkIntegrity(r, p, opts);
    expect(flags.map((f) => f.text)).toEqual(["45%"]);
    expect(flags[0].severity).toBe("high");
    r.summary = "Analyst with 12 years of experience.";
    expect(checkIntegrity(r, p, opts).some((f) => f.text.startsWith("12"))).toBe(true);
  });
  it("flags changed facts and unsupported skills", () => {
    const r = profileToResume(p);
    r.experience[0].title = "Senior Data Analyst";
    r.experience[0].startDate = "March 2019";
    r.skills[0].skills.push("Snowflake", "Looker");
    r.summary = "Analyst experienced with dbt.";
    const flags = checkIntegrity(r, p, opts);
    expect(flags.filter((f) => f.type === "changed_fact").map((f) => f.text)).toEqual(["Senior Data Analyst"]);
    const skills = flags.filter((f) => f.type === "unsupported_skill");
    expect(skills.find((f) => f.text === "Snowflake")!.severity).toBe("high");
    expect(skills.find((f) => f.text === "Looker")!.severity).toBe("medium");
    expect(skills.some((f) => f.text === "dbt" && f.location === "Summary")).toBe(true);
  });
  it("parses numbers and dates by value", () => {
    expect(extractNumbers("$1.2M, 1,000 users, 20 percent, B2B, 24/7, P95").map((n) => [n.value, n.kind])).toEqual([[1200000, "plain"], [1000, "plain"], [20, "pct"]]);
    expect(dateKey("January 2020")).toBe(dateKey("01/2020"));
    expect(dateKey("Now")).toBe("present");
  });
});

describe("resumeToPlainText", () => {
  it("renders reading order with standard headings", () => {
    const text = resumeToPlainText(profileToResume(profile()));
    expect(text.startsWith("Sam Rivera\nData Analyst\n")).toBe(true);
    expect(text.indexOf("WORK EXPERIENCE")).toBeLessThan(text.indexOf("EDUCATION"));
    expect(text).toContain("- Built 14 Tableau dashboards");
  });
});

/* ------------------------------------------------------------------ */
/* Follow-ups from the review of the accuracy rules                    */
/* ------------------------------------------------------------------ */

describe("product names that open a line of the posting", () => {
  const jd = ["Requirements:", "- React and TypeScript experience (3+ years)", "- Excel and PowerPoint proficiency", "- Snowflake experience preferred", "- Drive results across the team"].join("\n");

  it("keeps them as keywords when the model classed them as products", () => {
    const terms = finalizeKeywords(
      [
        { term: "React", category: "tool", importance: "must" },
        { term: "Excel", category: "tool" },
        { term: "Snowflake", category: "hard_skill" },
        { term: "Kafka", category: "tool" },
      ],
      jd,
    ).map((k) => k.term);
    // The matcher alone reads a capitalised everyday word at the start of a line as that word.
    expect(findKeyword(jd, { term: "React", category: "tool" }).count).toBe(0);
    expect(terms).toEqual(expect.arrayContaining(["React", "Excel", "Snowflake"]));
    // A term the posting does not contain is still dropped.
    expect(terms).not.toContain("Kafka");
  });

  it("applies to products only, and only where a line starts with the name", () => {
    const terms = (text: string, category: "tool" | "responsibility") => finalizeKeywords([{ term: "React", category }], text).map((k) => k.term);
    expect(terms("- React and TypeScript experience", "responsibility")).toEqual([]);
    expect(terms("We react quickly to incidents.", "tool")).toEqual([]);
    expect(terms("1. React (3+ years)", "tool")).toEqual(["React"]);
  });

  it("does not change how a CV or a profile is read", () => {
    expect(findKeyword("React to incidents within 15 minutes.", { term: "React", category: "tool" }).count).toBe(0);
  });
});

describe("pairs that are not the same thing", () => {
  it("does not take AngularJS for Angular, or version control for Git", () => {
    const text = "Used version control (SVN) daily on an AngularJS app.";
    expect(findKeyword(text, { term: "Git", category: "tool" }).count).toBe(0);
    expect(findKeyword(text, { term: "Angular", category: "tool" }).count).toBe(0);
    expect(findKeyword("Built dashboards in Angular 17.", { term: "Angular", category: "tool" }).count).toBe(1);
  });
});

describe("UK and US spelling in the plural", () => {
  it("matches behaviours with behaviors, and the like", () => {
    for (const [uk, us] of [["behaviours", "behaviors"], ["colours", "colors"], ["licences", "licenses"], ["catalogues", "catalogs"], ["artefacts", "artifacts"]]) {
      expect(findKeyword(`Analysed customer ${uk} across four markets.`, { term: us, category: "hard_skill" }).count, uk).toBe(1);
    }
  });
});
