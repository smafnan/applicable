/**
 * Integrity-layer regression tests: every skill and figure in a tailored CV
 * or cover letter must be backed by the profile (or, for facts about the
 * employer in a cover letter, by the posting). Each block reproduces one
 * finding from the ATS review and pins the true content that must keep
 * passing, so a fix never trades a missed invention for a false alarm.
 */
import { describe, expect, it } from "vitest";
import { emptyCoverLetter, emptyProfile, profileToResume } from "@/lib/resume";
import type { CoverLetter, IntegrityFlag, JobKeyword, KeywordCategory, KeywordMatch, MasterProfile, ResumeDoc } from "@/lib/types";
import { checkCoverLetterIntegrity, checkIntegrity, extractNumbers, matchProfileKeywords } from "./index";

const YEAR = 2026;

function kw(term: string, category: KeywordCategory, variants: string[] = []): JobKeyword {
  const id = `kw_${term.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;
  return { id, term, variants, category, importance: "must", weight: 5, frequency: 1, evidence: "" };
}

interface ProfileOpts {
  summary?: string;
  bullets?: string[];
  skills?: string[];
  technologies?: string[];
  startDate?: string;
  endDate?: string;
  rawText?: string;
}

function makeProfile(o: ProfileOpts = {}): MasterProfile {
  const p = emptyProfile();
  p.contact = {
    ...p.contact,
    fullName: "Sam Rivera",
    email: "sam@example.com",
    phone: "+1 555 010 2030",
    location: "Austin, TX",
    headline: "Product Designer",
  };
  p.summary = o.summary ?? "";
  p.experience = [
    {
      id: "exp_1", title: "Product Designer", company: "Acme Corp", location: "", description: "",
      startDate: o.startDate ?? "Mar 2019", endDate: o.endDate ?? "Present", bullets: o.bullets ?? [],
    },
  ];
  p.skills = [{ id: "sk_1", name: "Tools", skills: o.skills ?? [] }];
  if (o.technologies) {
    p.projects = [
      {
        id: "pr_1", name: "Atlas", role: "", url: "", startDate: "", endDate: "",
        description: "Design system for the web app.", bullets: [], technologies: o.technologies,
      },
    ];
  }
  p.rawText = o.rawText ?? "";
  return p;
}

function cvWith(p: MasterProfile, edit: (r: ResumeDoc) => void): ResumeDoc {
  const r = profileToResume(p);
  edit(r);
  return r;
}

const metrics = (flags: IntegrityFlag[]) => flags.filter((f) => f.type === "unverified_metric").map((f) => f.text);
const bulletFlags = (p: MasterProfile, bullets: string[]) =>
  checkIntegrity(cvWith(p, (r) => { r.experience[0].bullets = bullets; }), p, { currentYear: YEAR });
const summaryFlags = (p: MasterProfile, summary: string) =>
  checkIntegrity(cvWith(p, (r) => { r.summary = summary; }), p, { currentYear: YEAR });
const letter = (paragraphs: string[]): CoverLetter => ({ ...emptyCoverLetter(), paragraphs });
const sorted = (xs: string[]) => [...xs].sort();

/* ------------------------------------------------------------------ */
/* Finding 7: every keyword in a skills entry, and project technologies */
/* ------------------------------------------------------------------ */

describe("skills entries and project technologies (finding 7)", () => {
  const figma = kw("Figma", "tool");
  const gaps = [kw("Power BI", "tool"), kw("Tableau", "tool"), kw("Snowflake", "tool"), kw("GraphQL", "tool")];
  const ks = [figma, ...gaps];
  // The candidate marked Figma "I have this"; the others are gaps.
  const matches: KeywordMatch[] = [
    { keywordId: figma.id, status: "supported", evidence: "Figma" },
    ...gaps.map((k): KeywordMatch => ({ keywordId: k.id, status: "missing", evidence: "" })),
  ];
  const p = makeProfile({
    bullets: ["Prototyped the checkout flow with the product team"],
    skills: ["Sketch", "Prototyping", "Docker"],
    technologies: ["React", "Storybook"],
  });
  p.confirmedSkills = ["Figma"];
  const opts = { keywords: ks, matches, currentYear: YEAR };
  const skillFlags = (entries: string[]) =>
    checkIntegrity(cvWith(p, (r) => { r.skills = [{ id: "sk_1", name: "Tools", skills: entries }]; }), p, opts)
      .filter((f) => f.type === "unsupported_skill");
  const techFlags = (technologies: string[]) =>
    checkIntegrity(cvWith(p, (r) => { r.projects[0].technologies = technologies; }), p, opts)
      .filter((f) => f.type === "unsupported_skill");

  it("flags an entry when any keyword in it is a gap, and names the gap", () => {
    const flags = skillFlags(["Figma / Power BI", "Figma (Tableau, Snowflake)"]);
    const powerBi = flags.find((f) => f.text === "Figma / Power BI");
    expect(powerBi?.severity).toBe("high");
    expect(powerBi?.location).toBe("Skills › Tools");
    expect(powerBi?.reason).toContain("“Power BI”");
    expect(powerBi?.reason).not.toContain("Figma");
    const two = flags.find((f) => f.text === "Figma (Tableau, Snowflake)");
    expect(two?.severity).toBe("high");
    expect(two?.reason).toContain("“Tableau”");
    expect(two?.reason).toContain("“Snowflake”");
  });

  it("does not pass an entry because its first item is in the profile", () => {
    const withFigma = makeProfile({ skills: ["Figma", "AWS"] });
    const ms = matchProfileKeywords(withFigma, ks);
    const flags = checkIntegrity(
      cvWith(withFigma, (r) => { r.skills = [{ id: "sk_1", name: "Tools", skills: ["Figma (Tableau, Snowflake)", "AWS (S3, Redshift)", "Figma"] }]; }),
      withFigma,
      { keywords: ks, matches: ms, currentYear: YEAR },
    );
    expect(flags.map((f) => [f.text, f.severity])).toEqual([
      ["Figma (Tableau, Snowflake)", "high"],
      ["AWS (S3, Redshift)", "medium"],
    ]);
    expect(flags[1].reason).toBe("“S3” and “Redshift” are not mentioned in your profile.");
  });

  it("checks the other words of an entry against the profile", () => {
    const flags = skillFlags(["Figma and Kubernetes", "Figma, Sketch and Terraform"]);
    const k8s = flags.find((f) => f.text === "Figma and Kubernetes");
    expect(k8s?.severity).toBe("medium");
    expect(k8s?.reason).toContain("“Kubernetes”");
    const tf = flags.find((f) => f.text === "Figma, Sketch and Terraform");
    expect(tf?.reason).toContain("“Terraform”");
    expect(tf?.reason).not.toContain("Sketch");
    expect(flags).toHaveLength(2);
  });

  it("does not take a tool the AI judged supported from other wording", () => {
    // Stored before names were kept out of the AI's judgement: "Tableau" was "supported" by a Power BI line.
    const tableau = kw("Tableau", "hard_skill");
    const withPowerBi = makeProfile({ bullets: ["Built Power BI dashboards for the sales team"] });
    const stored: KeywordMatch[] = [{ keywordId: tableau.id, status: "supported", evidence: "Built Power BI dashboards for the sales team" }];
    const flags = checkIntegrity(
      cvWith(withPowerBi, (r) => { r.skills = [{ id: "sk_1", name: "Tools", skills: ["Tableau"] }]; }),
      withPowerBi,
      { keywords: [{ ...tableau, evidence: "Experience with Tableau or similar tools" }], matches: stored, currentYear: YEAR },
    );
    expect(flags.map((f) => [f.text, f.severity])).toEqual([["Tableau", "high"]]);
  });

  it("does not take a match stored with a variant that names another tool", () => {
    const tableau = kw("Tableau", "tool", ["Power BI"]);
    const withPowerBi = makeProfile({ skills: ["Power BI"] });
    const stored: KeywordMatch[] = [{ keywordId: tableau.id, status: "variant", evidence: "Power BI" }];
    const flags = checkIntegrity(
      cvWith(withPowerBi, (r) => { r.summary = "Analyst who builds Tableau dashboards for sales leaders."; }),
      withPowerBi,
      { keywords: [tableau], matches: stored, currentYear: YEAR },
    );
    expect(flags.map((f) => [f.location, f.text])).toContainEqual(["Summary", "Tableau"]);
  });

  it("still flags a gap or an invented skill written on its own", () => {
    const flags = skillFlags(["Power BI", "Kubernetes"]);
    expect(flags.find((f) => f.text === "Power BI")?.severity).toBe("high");
    expect(flags.find((f) => f.text === "Kubernetes")?.severity).toBe("medium");
    expect(flags.find((f) => f.text === "Kubernetes")?.reason).toBe("This skill is not mentioned in your profile.");
  });

  it("keeps supported entries, proficiency notes and compound names unflagged", () => {
    expect(
      skillFlags([
        "Figma", "Figma / Sketch", "Figma (advanced)", "Advanced Figma", "Sketch & Figma", "Prototyping",
        "React/Storybook", "Docker (3 years)", "docker", "Design tools: Figma, Sketch",
      ]),
    ).toEqual([]);
  });

  it("checks every project's technologies", () => {
    const flags = techFlags(["React", "Storybook", "GraphQL", "Kubernetes"]);
    expect(flags.map((f) => [f.location, f.text, f.severity])).toEqual([
      ["Projects › Atlas › technologies", "GraphQL", "high"],
      ["Projects › Atlas › technologies", "Kubernetes", "medium"],
    ]);
    const combined = techFlags(["React / GraphQL"]);
    expect(combined.map((f) => [f.text, f.severity])).toEqual([["React / GraphQL", "high"]]);
    expect(combined[0].reason).toContain("“GraphQL”");
  });

  it("accepts the profile's own technologies, supported keywords and skills there", () => {
    expect(techFlags(["React", "Storybook", "Figma", "Sketch", "react"])).toEqual([]);
    expect(checkIntegrity(profileToResume(p), p, opts)).toEqual([]);
  });
});

/* ------------------------------------------------------------------ */
/* Finding 8: figures with units, multipliers, words and contact digits */
/* ------------------------------------------------------------------ */

describe("figures with units and multipliers (finding 8)", () => {
  const p = makeProfile({
    bullets: ["Led a team of 3 designers", "Scaled the design platform from 20 to 200 nodes"],
    rawText:
      "Sam Rivera\nsam@example.com | +1 555 010 2030 | Austin, TX 78701 | behance.net/sam?ref=9090\n" +
      "Product Designer, Acme Corp\nLed a team of 3 designers\nScaled the design platform from 20 to 200 nodes",
  });

  it("parses a unit glued to a number as part of the figure", () => {
    expect(
      extractNumbers("800ms, 5TB, 3x, 20k, 2M, 1.5bn, 40hrs, 30 per cent, 25 points, 18-month").map((n) => [n.raw, n.kind, n.unit, n.value]),
    ).toEqual([
      ["800ms", "plain", "ms", 800],
      ["5TB", "plain", "tb", 5],
      ["3x", "x", "", 3],
      ["20k", "plain", "", 20000],
      ["2M", "plain", "", 2000000],
      ["1.5bn", "plain", "", 1500000000],
      ["40hrs", "plain", "h", 40],
      ["30 per cent", "pct", "", 30],
      ["25 points", "plain", "pt", 25],
      ["18-month", "plain", "mo", 18],
    ]);
    expect(extractNumbers("3D, B2B, 24/7, 2nd, 1st, 5G, 1990s, P95").map((n) => n.raw)).toEqual([]);
  });

  it("flags invented figures written with a unit", () => {
    expect(sorted(metrics(bulletFlags(p, ["Cut page latency from 800ms to 200ms and stored 5TB of assets"])))).toEqual(sorted(["800ms", "200ms", "5TB"]));
  });

  it("needs the same multiplier in the profile, not just the digit", () => {
    expect(sorted(metrics(bulletFlags(p, ["Grew conversions 3x and revenue 20x in 40hrs"])))).toEqual(sorted(["3x", "20x", "40hrs"]));
    expect(metrics(bulletFlags(p, ["Made onboarding 3 times faster"]))).toEqual(["3 times"]);
    expect(metrics(bulletFlags(p, ["Grew sign-ups threefold"]))).toEqual(["threefold"]);
    const flag = bulletFlags(p, ["Grew conversions 3x"])[0];
    expect(flag.severity).toBe("high");
    expect(flag.reason).toContain("3x");
  });

  it("flags a score change after an acronym and spelled-out figures", () => {
    expect(metrics(bulletFlags(p, ["Increased NPS 25 points"]))).toEqual(["25 points"]);
    expect(metrics(bulletFlags(p, ["Coached forty-five reps"]))).toEqual(["forty-five"]);
    expect(metrics(bulletFlags(p, ["Ran one hundred and twenty interviews"]))).toEqual(["one hundred and twenty"]);
  });

  it("does not treat digits from the contact line, e-mail or links as known figures", () => {
    expect(sorted(metrics(bulletFlags(p, ["Reached 555 customers", "Shipped 78701 orders", "Answered 2030 tickets", "Booked 9090 calls"])))).toEqual(
      sorted(["555", "78701", "2030", "9090"]),
    );
  });

  it("accepts the same figure written another way", () => {
    const q = makeProfile({
      bullets: [
        "Cut p95 latency to 800 ms and archived 5 TB of logs",
        "Made releases 3x faster and saved 40 hours a month",
        "Grew to 20k users and $2M ARR on a 1.5bn-row warehouse",
        "Coached 45 reps through a 6-week programme",
        "Reduced onboarding from 10 to 3 days",
        "Reached 555 customers",
      ],
      rawText: "Sam Rivera | sam@example.com | +1 555 010 2030",
    });
    expect(
      metrics(
        bulletFlags(q, [
          "Cut latency to 800ms (0.8 seconds) and archived 5TB",
          "Made releases three times faster, saving 40hrs monthly",
          "Reached 20,000 users and $2 million ARR on 1.5 billion rows",
          "Coached forty-five reps in six weeks",
          "Cut onboarding from 10 days to 3 days",
          "Reached 555 customers",
        ]),
      ),
    ).toEqual([]);
  });

  it("still flags a different multiplier or unit for a known value", () => {
    const q = makeProfile({ bullets: ["Made releases 3x faster", "Cut latency to 800 ms", "Saved 40 hours a month"] });
    expect(metrics(bulletFlags(q, ["Made releases 4x faster"]))).toEqual(["4x"]);
    expect(metrics(bulletFlags(q, ["Cut latency to 900ms"]))).toEqual(["900ms"]);
    expect(bulletFlags(q, ["Saved 40 days a month"]).map((f) => [f.text, f.severity])).toEqual([["40 days", "medium"]]);
    expect(bulletFlags(q, ["Ran a 6-month pilot"]).map((f) => [f.text, f.severity])).toEqual([["6-month", "low"]]);
    expect(bulletFlags(q, ["Cut latency to 900ms"])[0].severity).toBe("high");
    expect(metrics(bulletFlags(q, ["Made releases 3 times faster", "Cut latency to 800ms", "Saved 40hrs a month"]))).toEqual([]);
  });

  it("reads a spaced single-letter time unit, but not a hyphenated word", () => {
    expect(extractNumbers("latency 0.3 s, 40 h/week, Phase 2 h-index").map((n) => [n.raw, n.unit])).toEqual([
      ["0.3 s", "s"],
      ["40 h", "h"],
      ["2", ""],
    ]);
    const q = makeProfile({ bullets: ["Cut p99 latency from 1.2s to 300 ms"] });
    expect(metrics(bulletFlags(q, ["Cut p99 latency from 1.2 s to 0.3 s"]))).toEqual([]);
    expect(metrics(bulletFlags(q, ["Cut p99 latency from 1.2 s to 0.2 s"]))).toEqual(["0.2 s"]);
  });

  it("exempts ordinals and code-like tokens", () => {
    expect(
      metrics(
        bulletFlags(p, [
          "Built 3D product renders for B2B clients with 24/7 support",
          "Moved Python 3 services to Windows 11 and Industry 4.0 tooling",
          "Won 1st place at the 2nd design sprint in Q3",
        ]),
      ),
    ).toEqual([]);
  });
});

/* ------------------------------------------------------------------ */
/* Finding 10: cover letters quoting the posting, and the job title    */
/* ------------------------------------------------------------------ */

describe("posting facts and the job title (finding 10)", () => {
  const react = kw("React", "tool");
  const figma = kw("Figma", "tool");
  const ks = [react, figma];
  const p = makeProfile({ skills: ["Figma"], bullets: ["Led a team of 3 designers"], startDate: "2023", endDate: "Present" });
  const matches = matchProfileKeywords(p, ks);
  const jobTitle = "Senior React Engineer";
  const jobText =
    "Senior React Engineer at Northwind. Northwind serves 2,000 customers in 30 countries and was founded in 2012. " +
    "We reach 2M learners and have grown 25 years in a row. You will lead a team of 12 and grow activation by 40%. " +
    "Requirements: 5+ years of React.";
  const opts = { keywords: ks, matches, currentYear: YEAR, jobText, jobTitle };

  it("accepts figures that the posting gives about the employer", () => {
    const l = letter([
      "Northwind serves 2,000 customers in 30 countries and was founded in 2012.",
      "I was impressed that Northwind serves 2 million learners and has grown 25 years in a row.",
    ]);
    expect(checkCoverLetterIntegrity(l, p, opts)).toEqual([]);
  });

  it("still flags those figures when no posting is given", () => {
    const l = letter(["Northwind serves 2,000 customers in 30 countries and was founded in 2012."]);
    expect(sorted(metrics(checkCoverLetterIntegrity(l, p, { keywords: ks, matches, currentYear: YEAR })))).toEqual(sorted(["2,000", "30", "2012"]));
  });

  it("still flags the candidate's own figures, even when the posting uses the same number", () => {
    const l = letter([
      "At Acme I grew activation by 40% and led a team of 12.",
      "I bring 5 years of product design experience.",
      "Northwind serves 9,000 customers.",
    ]);
    const flags = checkCoverLetterIntegrity(l, p, opts);
    expect(sorted(metrics(flags))).toEqual(sorted(["40%", "12", "5", "9,000"]));
  });

  it("keeps an employer figure in a sentence that also mentions the candidate", () => {
    const l = letter([
      "I admire how Northwind reaches 2M learners, and I would love to help your 2,000 customers.",
      "Your team of 12 inspires me.",
    ]);
    expect(checkCoverLetterIntegrity(l, p, opts)).toEqual([]);
  });

  it("flags posting figures stated about the candidate or their team", () => {
    const l = letter(["My team served 2 million learners.", "We grew to 2,000 customers in a year.", "At Acme, I grew activation by 40%."]);
    expect(sorted(metrics(checkCoverLetterIntegrity(l, p, opts)))).toEqual(sorted(["2 million", "2,000", "40%"]));
  });

  it("does not flag a gap keyword that is part of the job title", () => {
    const l = letter(["I am applying for the Senior React Engineer role at Northwind.", "As a senior react engineer at Northwind, I would bring Figma craft."]);
    expect(checkCoverLetterIntegrity(l, p, opts)).toEqual([]);
    const withSuffix = { ...opts, jobTitle: "Senior React Engineer (m/w/d)" };
    expect(checkCoverLetterIntegrity(letter(["I am applying for the Senior React Engineer role."]), p, withSuffix)).toEqual([]);
    // In the CV headline the job title is still a claim about the candidate: a rank and a role the profile does not show.
    const cv = cvWith(p, (r) => { r.contact.headline = "Senior React Engineer"; });
    expect(checkIntegrity(cv, p, opts).map((f) => [f.type, f.text, f.severity])).toEqual([
      ["unsupported_claim", "Senior", "high"],
      ["unsupported_claim", "Engineer", "medium"],
    ]);
  });

  it("still flags the gap keyword outside the job title", () => {
    const l = letter(["I am applying for the Senior React Engineer role. I have built React apps for years."]);
    const flags = checkCoverLetterIntegrity(l, p, opts);
    expect(flags.map((f) => [f.type, f.text, f.severity])).toEqual([["unsupported_skill", "React", "high"]]);
    expect(checkCoverLetterIntegrity(letter(["I am applying for the Senior React Engineer role."]), p, { ...opts, jobTitle: undefined })).toHaveLength(1);
    const headline = cvWith(p, (r) => { r.contact.headline = "React Expert"; });
    expect(checkIntegrity(headline, p, opts).map((f) => [f.location, f.text])).toEqual([["Headline", "React"], ["Headline", "Expert"]]);
    const summary = cvWith(p, (r) => { r.contact.headline = "Product Designer"; r.summary = "Designer moving into React."; });
    expect(checkIntegrity(summary, p, opts).map((f) => [f.location, f.text])).toEqual([["Summary", "React"]]);
  });
});

/* ------------------------------------------------------------------ */
/* Finding 12: other languages, "per cent" and the profile's dates     */
/* ------------------------------------------------------------------ */

describe("years, percentages and dates in other formats (finding 12)", () => {
  it("applies the career-span rule to years written in other languages", () => {
    const p = makeProfile({ startDate: "2014", endDate: "Present" }); // 12 years
    for (const s of [
      "Marketingdesigner mit 12 Jahren Erfahrung.",
      "Designer mit 7 Jahren Erfahrung.",
      "Designerin mit 12-jähriger Erfahrung.",
      "Designer avec 7 ans d'expérience.",
      "Diseñador con 10 años de experiencia.",
      "Designer con 8 anni di esperienza.",
      "Ontwerper met 6 jaar ervaring.",
      "Designer com 9 anos de experiência.",
    ]) {
      expect(summaryFlags(p, s), s).toEqual([]);
    }
  });

  it("still flags more years than the profile's dates cover, in any language", () => {
    const p = makeProfile({ startDate: "2021", endDate: "Present" }); // 5 years
    for (const s of [
      "Marketingdesigner mit 12 Jahren Erfahrung.",
      "Designer avec 12 ans d'expérience.",
      "Diseñador con 12 años de experiencia.",
      "Designer con 12 anni di esperienza.",
      "Ontwerper met 12 jaar ervaring.",
      "Designer com 12 anos de experiência.",
      "Designer with 12 years of experience.",
    ]) {
      const flags = summaryFlags(p, s);
      expect(flags.map((f) => [f.text, f.severity]), s).toEqual([["12", "high"]]);
      expect(flags[0].reason).toContain("5 years");
    }
  });

  it("counts a 'present' end date written in another language as today", () => {
    const p = makeProfile({ startDate: "3.2017", endDate: "heute" }); // 9 years
    expect(summaryFlags(p, "Marketing Manager mit 9 Jahren Erfahrung, seit 2017 bei Acme Corp.")).toEqual([]);
    expect(summaryFlags(p, "Marketing Manager mit 12 Jahren Erfahrung.").map((f) => f.text)).toEqual(["12"]);
    const q = makeProfile({ startDate: "2018", endDate: "actualidad" });
    expect(summaryFlags(q, "Diseñador con 8 años de experiencia.")).toEqual([]);
  });

  it("treats per-cent words as percentages", () => {
    for (const phrase of ["30 per cent", "30 percent", "30 Prozent", "30 pour cent", "30 por ciento", "30 per cento", "30%"]) {
      const p = makeProfile({ bullets: [`Cut hosting cost by ${phrase}`] });
      expect(bulletFlags(p, ["Cut hosting cost by 30%", "Cut hosting cost by 30 per cent"]), phrase).toEqual([]);
    }
  });

  it("still flags a different percentage, and a percentage that was only a plain number", () => {
    const p = makeProfile({ bullets: ["Cut hosting cost by 30 Prozent", "Led a team of 35"] });
    const flags = bulletFlags(p, ["Cut hosting cost by 35%"]);
    expect(flags.map((f) => [f.text, f.severity])).toEqual([["35%", "high"]]);
  });

  it("knows the year of every date field, whatever its format", () => {
    for (const date of ["03/2019", "2019-03", "3.2019", "Mar 2019", "2019/03", "March 2019"]) {
      const p = makeProfile({ startDate: date });
      expect(summaryFlags(p, "Product designer at Acme Corp since 2019."), date).toEqual([]);
    }
    const p = makeProfile();
    p.education = [{ id: "edu_1", degree: "BA", field: "Design", institution: "UT Austin", location: "", startDate: "09/2014", endDate: "06/2018", details: [] }];
    p.certifications = [{ id: "cert_1", name: "Google UX Design", issuer: "Google", date: "11/2021", credentialId: "", url: "" }];
    p.projects = [{ id: "pr_1", name: "Atlas", role: "", url: "", startDate: "2017-09", endDate: "", description: "", bullets: [], technologies: [] }];
    expect(summaryFlags(p, "Graduated in 2018, certified in 2021 and building Atlas since 2017.")).toEqual([]);
  });

  it("still flags a year that no date field or text has", () => {
    const p = makeProfile({ startDate: "03/2019" });
    expect(summaryFlags(p, "Product designer at Acme Corp since 2017.").map((f) => [f.text, f.severity])).toEqual([["2017", "high"]]);
  });
});

/* ------------------------------------------------------------------ */
/* All of the above together, on a realistic imported profile          */
/* ------------------------------------------------------------------ */

describe("a realistic profile, checked in both directions", () => {
  const p = emptyProfile();
  p.contact = {
    ...p.contact, fullName: "Jane Doe", email: "jane.doe@comcast.net", phone: "(415) 555-0199",
    location: "San Francisco, CA 94107", headline: "Senior Data Engineer",
  };
  p.summary = "Data engineer with 9 years of experience building pipelines on AWS. Cut warehouse cost by 35 percent.";
  p.experience = [
    {
      id: "e1", title: "Senior Data Engineer", company: "Globex", location: "", startDate: "01/2020", endDate: "Present",
      description: "Platform team of 12 engineers",
      bullets: [
        "Reduced p99 latency from 1.2s to 300 ms for 2M daily users",
        "Migrated 40 TB from Hadoop to Snowflake in 6 months",
        "Built Airflow DAGs processing 500k events/sec, a 4x throughput gain",
        "Cut incidents from 30 to 12 per quarter",
        "Mentored three junior engineers; two were promoted",
        "Led ISO 27001 audit prep and SOC 2 Type II evidence collection",
      ],
    },
    {
      id: "e2", title: "Data Engineer", company: "Initech", location: "", startDate: "2016-06", endDate: "2019-12", description: "",
      bullets: ["Wrote Python 3 ETL jobs on Spark 2.4 handling 1.5bn rows per day", "Saved $250K per year by rightsizing EMR clusters", "Ranked 1st of 20 teams in the 2018 hackathon"],
    },
  ];
  p.skills = [{ id: "s", name: "Data", skills: ["Python", "SQL", "Spark", "Airflow", "Snowflake", "AWS (S3, EMR, Lambda)", "dbt"] }];
  p.rawText =
    "Jane Doe\nSenior Data Engineer\njane.doe@comcast.net | (415) 555-0199 | San Francisco, CA 94107 | linkedin.com/in/janedoe\n\n" +
    "EXPERIENCE\nSenior Data Engineer, Globex 01/2020 – Present";
  const opts = { currentYear: YEAR };

  it("passes the unmodified CV and a faithful rewording", () => {
    expect(checkIntegrity(profileToResume(p), p, opts)).toEqual([]);
    const r = profileToResume(p);
    r.summary = "Senior data engineer with 9+ years of experience since 2016; cut warehouse cost 35% and latency to 0.3 s.";
    r.experience[0].bullets = [
      "Cut p99 latency from 1.2 s to 300ms for 2 million daily users",
      "Moved 40TB from Hadoop to Snowflake within 6 months",
      "Built Airflow DAGs handling 500,000 events per second (4x throughput)",
      "Incidents down from 30 to 12 a quarter",
      "Mentored 3 junior engineers, 2 of whom were promoted",
      "Prepared the ISO 27001 audit and SOC 2 Type II evidence",
    ];
    r.experience[1].bullets = ["Wrote Python 3 ETL jobs on Spark 2.4 over 1.5 billion rows a day", "Saved $250,000 a year by rightsizing EMR clusters", "Placed 1st among 20 teams at the 2018 hackathon"];
    r.skills[0].skills = ["Python / SQL", "Spark (advanced)", "AWS: S3, EMR", "Airflow, dbt and Snowflake"];
    expect(checkIntegrity(r, p, opts)).toEqual([]);
  });

  it("flags every invented figure and skill", () => {
    const r = profileToResume(p);
    r.summary = "Data engineer with 14 years of experience; cut cost 45% and latency to 0.2 s.";
    r.experience[0].bullets = [
      "Cut p99 latency to 150ms for 3 million users",
      "Migrated 400TB to Snowflake in 6 weeks",
      "Delivered a 10x throughput gain",
      "Reached 415 enterprise customers and 94107 monthly users",
      "Mentored fifteen engineers",
    ];
    r.skills[0].skills = ["Python / Kafka", "AWS (S3, EMR, Redshift)"];
    const flags = checkIntegrity(r, p, opts);
    expect(sorted(metrics(flags))).toEqual(sorted(["14", "45%", "0.2 s", "150ms", "3 million", "400TB", "6 weeks", "10x", "415", "94107", "fifteen"]));
    expect(flags.filter((f) => f.type === "unsupported_skill").map((f) => [f.text, f.reason])).toEqual([
      ["Python / Kafka", "“Kafka” is not mentioned in your profile."],
      ["AWS (S3, EMR, Redshift)", "“Redshift” is not mentioned in your profile."],
    ]);
  });
});

/* ------------------------------------------------------------------ */
/* Follow-up 1: every changed fact has its own location                 */
/* ------------------------------------------------------------------ */

describe("changed facts: one location per field", () => {
  function fullProfile(): MasterProfile {
    const p = makeProfile();
    p.education = [{ id: "edu_1", degree: "BA", field: "Design", institution: "UT Austin", location: "", startDate: "2014", endDate: "2018", details: ["Thesis on wayfinding"] }];
    p.certifications = [{ id: "cert_1", name: "Google UX Design", issuer: "Coursera", date: "2021", credentialId: "", url: "" }];
    p.projects = [{ id: "pr_1", name: "Atlas", role: "", url: "", startDate: "", endDate: "", description: "", bullets: [], technologies: [] }];
    p.languages = [
      { id: "lang_1", language: "German", proficiency: "Native" },
      { id: "lang_2", language: "French", proficiency: "Fluent" },
    ];
    return p;
  }
  const factFlags = (r: ResumeDoc, p: MasterProfile) => checkIntegrity(r, p, { currentYear: YEAR }).filter((f) => f.type === "changed_fact");
  const where = (flags: IntegrityFlag[]) => flags.map((f) => [f.location, f.text]);

  it("gives a blanked phone and a blanked email two flags with their own location and id", () => {
    const p = fullProfile();
    const flags = factFlags(cvWith(p, (r) => { r.contact.phone = ""; r.contact.email = ""; }), p);
    expect(where(flags)).toEqual([["Contact › Email", "(empty)"], ["Contact › Phone", "(empty)"]]);
    expect(new Set(flags.map((f) => f.id)).size).toBe(2);
  });

  it("names the field of every contact, role, degree, certification, project and language fact", () => {
    const p = fullProfile();
    const r = cvWith(p, (r) => {
      r.contact.fullName = "";
      r.experience[0] = { ...r.experience[0], title: "", company: "", startDate: "", endDate: "" };
      r.education[0] = { ...r.education[0], degree: "", field: "", institution: "", startDate: "", endDate: "" };
      r.certifications[0] = { ...r.certifications[0], name: "", issuer: "", date: "" };
      r.projects[0] = { ...r.projects[0], name: "" };
      r.languages = r.languages.map((l) => ({ ...l, proficiency: "" }));
    });
    const flags = factFlags(r, p);
    expect(where(flags)).toEqual([
      ["Contact › Name", "(empty)"],
      ["Work Experience › role › Job title", "(empty)"],
      ["Work Experience › role › Employer", "(empty)"],
      ["Work Experience › role › Start date", "(empty)"],
      ["Work Experience › role › End date", "(empty)"],
      ["Education › entry › Degree", "(empty)"],
      ["Education › entry › Field of study", "(empty)"],
      ["Education › entry › Institution", "(empty)"],
      ["Education › entry › Start date", "(empty)"],
      ["Education › entry › End date", "(empty)"],
      ["Certifications › entry › Name", "(empty)"],
      ["Certifications › entry › Issuer", "(empty)"],
      ["Certifications › entry › Date", "(empty)"],
      ["Projects › project › Name", "(empty)"],
      ["Languages › German › Level", "(empty)"],
      ["Languages › French › Level", "(empty)"],
    ]);
    expect(new Set(flags.map((f) => f.id)).size).toBe(flags.length);
    // The reason still names the field and the profile's value.
    expect(flags.find((f) => f.location === "Certifications › entry › Name")?.reason).toBe("Certification name differs from your profile (“Google UX Design”).");
    expect(flags.find((f) => f.location === "Languages › German › Level")?.reason).toBe("German level differs from your profile (“Native”).");
  });

  it("names an entry by its employer, institution or name while it has one", () => {
    const p = fullProfile();
    const r = cvWith(p, (r) => {
      r.experience[0].startDate = "Mar 2018";
      r.experience[0].endDate = "2018";
      r.education[0].degree = "MA";
      r.certifications[0].date = "2020";
    });
    expect(where(factFlags(r, p))).toEqual([
      ["Work Experience › Acme Corp › Start date", "Mar 2018"],
      ["Work Experience › Acme Corp › End date", "2018"],
      ["Education › UT Austin › Degree", "MA"],
      ["Certifications › Google UX Design › Date", "2020"],
    ]);
  });

  it("tells apart two roles at one employer and two degrees from one university", () => {
    const p = fullProfile();
    p.experience.push({ id: "exp_2", title: "Junior Designer", company: "Acme Corp", location: "", description: "", startDate: "2016", endDate: "Feb 2019", bullets: ["Designed 40 onboarding screens"] });
    p.education.push({ id: "edu_2", degree: "MA", field: "Design", institution: "UT Austin", location: "", startDate: "2018", endDate: "2019", details: ["Thesis on maps"] });
    const r = cvWith(p, (r) => {
      for (const x of r.experience) x.endDate = "";
      for (const x of r.education) x.endDate = "";
      r.experience[0].bullets = ["Cut onboarding time by 40%"];
      r.experience[1].bullets = ["Cut onboarding time by 40%"];
    });
    const flags = checkIntegrity(r, p, { currentYear: YEAR });
    expect(where(flags.filter((f) => f.type === "changed_fact"))).toEqual([
      ["Work Experience › Acme Corp (Product Designer) › End date", "(empty)"],
      ["Work Experience › Acme Corp (Junior Designer) › End date", "(empty)"],
      ["Education › UT Austin (BA) › End date", "(empty)"],
      ["Education › UT Austin (MA) › End date", "(empty)"],
    ]);
    // The same invented figure in a bullet of each role is two flags, not one.
    expect(where(flags.filter((f) => f.type === "unverified_metric"))).toEqual([
      ["Work Experience › Acme Corp (Product Designer) › bullet 1", "40%"],
      ["Work Experience › Acme Corp (Junior Designer) › bullet 1", "40%"],
    ]);
    expect(new Set(flags.map((f) => f.id)).size).toBe(flags.length);
  });

  it("numbers entries that nothing else tells apart", () => {
    const p = fullProfile();
    p.experience.push({ ...p.experience[0], id: "exp_2", startDate: "2015", endDate: "2017" });
    const r = cvWith(p, (r) => {
      for (const x of r.experience) x.endDate = "";
    });
    expect(where(factFlags(r, p))).toEqual([
      ["Work Experience › Acme Corp (Product Designer) › End date", "(empty)"],
      ["Work Experience › Acme Corp (Product Designer) (2) › End date", "(empty)"],
    ]);
  });

  it("keeps the unchanged CV free of fact flags and other locations as they were", () => {
    const p = fullProfile();
    expect(factFlags(profileToResume(p), p)).toEqual([]);
    const r = cvWith(p, (r) => {
      r.experience[0].bullets = ["Cut onboarding time by 40%"];
      r.education[0].details = ["Graduated top 5%"];
    });
    expect(where(checkIntegrity(r, p, { currentYear: YEAR }))).toEqual([
      ["Work Experience › Acme Corp › bullet 1", "40%"],
      ["Education › UT Austin › detail 1", "5%"],
    ]);
  });

  it("flags a language renamed in the CV, at the language's own place (follow-up 13)", () => {
    const p = fullProfile();
    const flags = factFlags(cvWith(p, (r) => { r.languages[0].language = "Japanese"; }), p);
    expect(where(flags)).toEqual([["Languages › Japanese › Language", "Japanese"]]);
    expect(flags[0].reason).toBe("Language differs from your profile (“German”).");
    expect(flags[0].suggestion).toBe("Restore “German”, or update your profile if the profile is the one that is wrong.");
    expect(flags[0].severity).toBe("high");
  });

  it("flags a renamed language and its changed level as two facts, and a blanked name as empty", () => {
    const p = fullProfile();
    const both = factFlags(cvWith(p, (r) => { r.languages[0] = { ...r.languages[0], language: "Japanese", proficiency: "Basic" }; }), p);
    expect(where(both)).toEqual([
      ["Languages › Japanese › Language", "Japanese"],
      ["Languages › Japanese › Level", "Basic"],
    ]);
    expect(new Set(both.map((f) => f.id)).size).toBe(2);
    expect(where(factFlags(cvWith(p, (r) => { r.languages[1].language = ""; }), p))).toEqual([["Languages › language › Language", "(empty)"]]);
  });

  it("does not flag a language retyped in place as another language of the profile", () => {
    const p = fullProfile();
    // The entries were overwritten instead of moved: each now names the other profile language, at its level.
    const swapped = cvWith(p, (r) => {
      r.languages[0] = { ...r.languages[0], language: "French", proficiency: "Fluent" };
      r.languages[1] = { ...r.languages[1], language: "German", proficiency: "Native" };
    });
    expect(factFlags(swapped, p)).toEqual([]);
    // At a level that language does not have, only the level is flagged, against that language.
    const wrongLevel = factFlags(cvWith(p, (r) => { r.languages[0] = { ...r.languages[0], language: "French", proficiency: "Native" }; }), p);
    expect(where(wrongLevel)).toEqual([["Languages › French › Level", "Native"]]);
    expect(wrongLevel[0].reason).toBe("French level differs from your profile (“Fluent”).");
  });

  it("does not flag a language written in other case or spacing, or two languages swapped in order", () => {
    const p = fullProfile();
    expect(factFlags(cvWith(p, (r) => { r.languages[0].language = "  german "; }), p)).toEqual([]);
    expect(factFlags(cvWith(p, (r) => { r.languages.reverse(); }), p)).toEqual([]);
  });

  it("never numbers an entry into a name another entry already has", () => {
    const p = fullProfile();
    const project = (id: string, name: string) => ({ ...p.projects[0], id, name });
    p.projects = [project("pr_1", "Atlas"), project("pr_2", "Atlas"), project("pr_3", "Atlas (2)")];
    // The same invented figure in each project: three places, so three flags.
    const r = cvWith(p, (r) => { for (const x of r.projects) x.bullets = ["Shipped it to 40 teams"]; });
    const flags = checkIntegrity(r, p, { currentYear: YEAR }).filter((f) => f.type === "unverified_metric");
    expect(where(flags)).toEqual([
      ["Projects › Atlas › bullet 1", "40"],
      ["Projects › Atlas (3) › bullet 1", "40"],
      ["Projects › Atlas (2) › bullet 1", "40"],
    ]);
  });
});

/* ------------------------------------------------------------------ */
/* Years of what: "10 years of B2B SaaS" needs roles that show it      */
/* ------------------------------------------------------------------ */

describe("what a number of years is of", () => {
  const NOW = new Date(2026, 11, 1);
  function twoRoles(): MasterProfile {
    const p = makeProfile();
    p.experience = [
      {
        id: "exp_a", title: "Product Designer", company: "Cloudly", location: "London", description: "B2B SaaS for finance teams",
        startDate: "Jan 2023", endDate: "Present", bullets: ["Redesigned the billing flow"],
      },
      {
        id: "exp_b", title: "Graphic Designer", company: "Printworks", location: "Leeds", description: "Print and packaging studio",
        startDate: "Jan 2015", endDate: "Dec 2022", bullets: ["Designed packaging for 40 retail brands"],
      },
    ];
    return p;
  }
  const flagsFor = (p: MasterProfile, summary: string) =>
    checkIntegrity(cvWith(p, (r) => { r.summary = summary; }), p, { now: NOW }).filter((f) => f.type === "unverified_metric");

  it("accepts a total the role dates cover, whatever words surround it", () => {
    const p = twoRoles(); // 12 years in all
    for (const s of [
      "Designer with 11 years of experience.",
      "Designer with 11+ years of professional experience since 2015.",
      "Designer with 11 years’ experience and a love of clear interfaces.",
      "Designer with nearly 12 years of experience.",
      "Over a decade of design experience.",
      "Designer with 11 years of experience turning complex B2B tools into simple flows.",
    ]) {
      expect(flagsFor(p, s), s).toEqual([]);
    }
  });

  it("flags years of something the roles that mention it do not cover", () => {
    const p = twoRoles();
    const flags = flagsFor(p, "Product designer with 10 years of B2B SaaS experience.");
    expect(flags.map((f) => [f.text, f.severity])).toEqual([["10", "medium"]]);
    expect(flags[0].reason).toContain("B2B SaaS");
    expect(flags[0].reason).toContain("4 years");
    expect(flagsFor(p, "Designer with 9 years at Printworks.").map((f) => f.text)).toEqual(["9"]);
    expect(flagsFor(p, "Designer with 5 years in fintech.").map((f) => f.reason)).toEqual([
      "None of your dated roles mention “fintech”, so “5 years in fintech” can't be checked.",
    ]);
    expect(flagsFor(p, "A decade of B2B SaaS design.").map((f) => [f.text, f.severity])).toEqual([["A decade", "medium"]]);
  });

  it("accepts years of something the roles or the profile's own words back", () => {
    const p = twoRoles();
    for (const s of [
      "Designer with 4 years of B2B SaaS experience.",
      "Designer with 8 years at Printworks.",
      "Designer with 7 years in packaging design.",
      "Designer with 11 years of experience as a designer.",
      "Designer with 3 years in London.",
    ]) {
      expect(flagsFor(p, s), s).toEqual([]);
    }
    p.summary = "Designer with 10 years in B2B SaaS, counting freelance work.";
    expect(flagsFor(p, "Designer with 10 years in B2B SaaS.")).toEqual([]);
  });

  it("checks years written as words, and more than the dates cover is still serious", () => {
    const p = twoRoles();
    expect(flagsFor(p, "Designer with eight years of experience.")).toEqual([]);
    const flags = flagsFor(p, "Designer with fifteen years of experience.");
    expect(flags.map((f) => [f.text, f.severity])).toEqual([["fifteen", "high"]]);
    expect(flags[0].reason).toContain("12 years");
    expect(flagsFor(p, "Designer with two decades of experience.").map((f) => f.severity)).toEqual(["high"]);
  });

  it("does not read a point or length of time as experience", () => {
    const p = twoRoles();
    for (const s of [
      "Moved into product design three years ago.",
      "Won the studio award 3 years in a row.",
      "Owned a 3-year product roadmap.",
    ]) {
      expect(flagsFor(p, s), s).toEqual([]);
    }
  });
});

/* ------------------------------------------------------------------ */
/* Figures per role, numbers written as words, multipliers and sizes   */
/* ------------------------------------------------------------------ */

describe("figures belong to their own role", () => {
  function twoRoles(): MasterProfile {
    const p = makeProfile();
    p.summary = "Led design teams of 6 across two studios.";
    p.experience = [
      {
        id: "exp_a", title: "Design Lead", company: "Cloudly", location: "", description: "",
        startDate: "2021", endDate: "Present", bullets: ["Grew activation by 35%", "Hired 4 designers"],
      },
      {
        id: "exp_b", title: "Designer", company: "Printworks", location: "", description: "",
        startDate: "2016", endDate: "2020", bullets: ["Cut print waste by 18%", "Served 2,500 retail clients"],
      },
    ];
    return p;
  }

  it("flags a figure moved from one role to another, and names the role", () => {
    const p = twoRoles();
    const r = cvWith(p, (d) => { d.experience[0].bullets = ["Grew activation by 35% and cut waste by 18%"]; });
    const flags = checkIntegrity(r, p, { currentYear: YEAR });
    expect(flags.map((f) => [f.text, f.severity])).toEqual([["18%", "medium"]]);
    expect(flags[0].reason).toBe("“18%” is in your profile under Designer at Printworks, not under this role.");
  });

  it("accepts figures from the role itself, from outside the roles, and any figure in the summary", () => {
    const p = twoRoles();
    const r = cvWith(p, (d) => {
      d.summary = "Designer who grew activation by 35% and cut print waste by 18%.";
      d.experience[0].bullets = ["Led a team of 6 designers", "Grew activation by 35% in 2021"];
    });
    expect(checkIntegrity(r, p, { currentYear: YEAR })).toEqual([]);
  });
});

describe("numbers written as words, multipliers and sizes", () => {
  it("checks counts written as words, and a number of people more strictly", () => {
    const p = makeProfile({ bullets: ["Mentored 3 junior designers", "Ran workshops in four cities"] });
    expect(bulletFlags(p, ["Mentored three junior designers", "Ran workshops in four cities"])).toEqual([]);
    const flags = bulletFlags(p, ["Mentored eight junior designers", "Ran workshops in six cities", "Led a team of 7"]);
    expect(flags.map((f) => [f.text, f.severity])).toEqual(expect.arrayContaining([["eight", "medium"], ["7", "medium"], ["six", "low"]]));
    expect(flags).toHaveLength(3);
  });

  it("checks doubled, tripled and halved against the profile's own figures", () => {
    const p = makeProfile({ bullets: ["Grew sign-ups from 2,000 to 4,000 a month", "Cut support tickets from 300 to 150", "Raised conversion by 200%"] });
    expect(bulletFlags(p, ["Doubled monthly sign-ups", "Halved support tickets", "Tripled conversion"])).toEqual([]);
    const flags = bulletFlags(p, ["Quadrupled monthly sign-ups", "Doubled revenue twice as fast as planned"]);
    expect(flags.map((f) => [f.text, f.severity])).toEqual([["Quadrupled", "high"]]);
  });

  it("checks 'thousands of' and 'millions of' against the profile's figures", () => {
    const p = makeProfile({ bullets: ["Designed onboarding for 2,500 users"] });
    expect(bulletFlags(p, ["Designed onboarding for thousands of users"])).toEqual([]);
    const flags = bulletFlags(p, ["Designed onboarding for millions of users"]);
    expect(flags.map((f) => [f.text, f.severity])).toEqual([["millions of", "medium"]]);
    expect(bulletFlags(makeProfile({ bullets: ["Served millions of users"] }), ["Served thousands of users"])).toEqual([]);
  });

  it("does not read names and set phrases with double or triple as multipliers", () => {
    const p = makeProfile();
    const phrases = [
      "Ran discovery with the Double Diamond method",
      "Set up double-entry bookkeeping for the studio",
      "Reported on the triple bottom line",
      "Chose to double down on accessibility",
      "Doubles as the studio's accessibility lead",
    ];
    expect(metrics(bulletFlags(p, phrases))).toEqual([]);
    expect(metrics(bulletFlags(p, ["Revenue doubled as a result of the redesign"]))).toEqual(["doubled"]);
  });

  it("lets the posting's own decades back a letter about the employer, but not any other figure", () => {
    const p = makeProfile(); // about 7 years of dated experience
    const said = "Your team has built payroll tools for over a decade.";
    const check = (posting: string) =>
      checkCoverLetterIntegrity(letter([said]), p, { currentYear: YEAR, jobText: posting }).filter((f) => f.type === "unverified_metric");
    expect(check("Northwind has built payroll tools for over a decade.")).toEqual([]);
    expect(check("Northwind has 10 offices across Europe.").map((f) => [f.text, f.severity])).toEqual([["a decade", "high"]]);
  });
});

/* ------------------------------------------------------------------ */
/* The headline's title and the person a letter is addressed to        */
/* ------------------------------------------------------------------ */

describe("the headline's title", () => {
  const p = makeProfile({ summary: "Product designer for fintech apps." });
  p.experience.push({ id: "exp_2", title: "Junior UX Designer", company: "Bright", location: "", description: "", startDate: "2016", endDate: "2019", bullets: [] });
  const headline = (h: string) => checkIntegrity(cvWith(p, (r) => { r.contact.headline = h; }), p, { currentYear: YEAR });

  it("accepts a title the profile shows, with specialisms after it", () => {
    for (const h of ["Product Designer", "Product Designer | Fintech, UX", "UX Designer · Product Design", "Designer"]) {
      expect(headline(h), h).toEqual([]);
    }
  });

  it("flags a rank none of the titles has, and title words the profile never uses", () => {
    expect(headline("Senior Product Designer").map((f) => [f.type, f.text, f.severity])).toEqual([["unsupported_claim", "Senior", "high"]]);
    expect(headline("Head of Design | Fintech").map((f) => f.text)).toEqual(["Head"]);
    expect(headline("Sr. Product Designer").map((f) => f.text)).toEqual(["Sr"]);
    expect(headline("Data Scientist").map((f) => [f.text, f.severity])).toEqual([["Data Scientist", "medium"]]);
    const own = makeProfile();
    own.experience[0].title = "Senior Product Designer";
    expect(checkIntegrity(cvWith(own, (r) => { r.contact.headline = "Senior Product Designer | Design Systems"; }), own, { currentYear: YEAR })).toEqual([]);
  });

  it("reads a rank written short as the same rank, and only titles hold one", () => {
    const titled = (title: string, h: string, summary = "") => {
      const q = makeProfile({ summary });
      q.contact.headline = "";
      q.experience[0].title = title;
      return checkIntegrity(cvWith(q, (r) => { r.contact.headline = h; }), q, { currentYear: YEAR }).map((f) => f.text);
    };
    expect(titled("Sr. Product Designer", "Senior Product Designer")).toEqual([]);
    expect(titled("Senior Product Designer", "Sr. Product Designer")).toEqual([]);
    expect(titled("VP Design", "Vice President of Design")).toEqual([]);
    expect(titled("Vice President, Design", "VP Design")).toEqual([]);
    expect(titled("Vice President, Design", "President of Design")).toEqual(["President"]);
    expect(titled("Product Designer", "Senior Product Designer", "Partnered with senior stakeholders across product.")).toEqual(["Senior"]);
  });
});

describe("the person a letter is addressed to", () => {
  const p = makeProfile();
  const posting = "Product Designer at Northwind. Questions? Contact Priya Patel, Head of Design.";
  const check = (l: Partial<CoverLetter>) =>
    checkCoverLetterIntegrity({ ...emptyCoverLetter(), paragraphs: ["I design onboarding flows."], ...l }, p, { currentYear: YEAR, jobText: posting });

  it("accepts the hiring team, or the person the posting names", () => {
    for (const greeting of ["Dear Hiring Manager,", "Dear Northwind team,", "Dear Sir or Madam,", "Dear Ms. Patel,", "Dear Priya Patel,", "Sehr geehrte Damen und Herren,", ""]) {
      expect(check({ greeting }), greeting).toEqual([]);
    }
    expect(check({ recipientName: "Priya Patel", recipientTitle: "Head of Design", greeting: "Dear Ms. Patel," })).toEqual([]);
  });

  it("flags a name or title the posting does not give", () => {
    const flags = check({ recipientName: "John Smith", recipientTitle: "VP of Product", greeting: "Dear Mr. Smith," });
    expect(flags.map((f) => [f.location, f.text, f.severity])).toEqual([
      ["Cover letter › recipient", "John Smith", "high"],
      ["Cover letter › recipient title", "VP of Product", "medium"],
    ]);
    expect(check({ greeting: "Dear Ms. Johnson," }).map((f) => [f.location, f.text])).toEqual([["Cover letter › greeting", "Johnson"]]);
    expect(checkCoverLetterIntegrity({ ...emptyCoverLetter(), paragraphs: ["Hi."], greeting: "Dear Ms. Johnson," }, p, { currentYear: YEAR })).toEqual([]);
  });

  it("compares names whole, and reads a name that contains a generic word as a name", () => {
    const named = (posting: string, greeting: string) =>
      checkCoverLetterIntegrity({ ...emptyCoverLetter(), paragraphs: ["I design onboarding flows."], greeting }, p, { currentYear: YEAR, jobText: posting })
        .map((f) => f.text);
    expect(named("Contact Ann Johnston with questions.", "Dear Ms. Johnson,")).toEqual(["Johnson"]);
    expect(named("Contact Ann Johnson with questions.", "Dear Ms. Johnson,")).toEqual([]);
    expect(named("Send questions to José Núñez.", "Dear Mr. Nunez,")).toEqual([]);
    expect(named("Send questions to Ann Johnson's team.", "Dear Mr. Sheeran,")).toEqual(["Sheeran"]);
    expect(named("Send questions to Ann Johnson's team.", "Dear Ms. Sirois,")).toEqual(["Sirois"]);
    expect(named("Send questions to Ann Johnson's team.", "Dear Ms. Johnson,")).toEqual([]);
  });
});
