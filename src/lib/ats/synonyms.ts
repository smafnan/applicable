/**
 * Equivalent surface forms for keywords: acronym <-> long form and
 * well-established alternates. Only high-confidence pairs. Short forms with
 * a second common meaning are deliberately absent because they cause false
 * matches: PM, BA, CV (curriculum vitae), TS (TS/SCI clearance), AP and AR
 * (AP courses, augmented reality), PR (pull request), POC (point of
 * contact), SME (small business), MFA (Master of Fine Arts), CPA (two
 * meanings). Ordinary words are absent too ("rest", "node").
 *
 * Acronyms are written in capitals: the matcher then requires them to be
 * written as acronyms ("REST", not "the rest of the team").
 */
import { phraseKey, tokenizeDetailed } from "./normalize";

const GROUPS: string[][] = [
  // software & data
  ["JavaScript", "JS"], ["Node.js", "NodeJS", "node js", "Node"], ["React", "React.js", "ReactJS"],
  ["Vue", "Vue.js", "VueJS"], ["Next.js", "NextJS"], ["Angular", "AngularJS"], ["Express", "Express.js", "ExpressJS"],
  ["Kubernetes", "k8s"], ["Amazon Web Services", "AWS"], ["Google Cloud Platform", "GCP", "Google Cloud"],
  ["Microsoft Azure", "Azure"], ["continuous integration", "CI"], ["continuous delivery", "continuous deployment", "CD"],
  ["CI/CD", "continuous integration and continuous delivery", "continuous integration/continuous deployment", "CICD"],
  ["machine learning", "ML"], ["artificial intelligence", "AI"], ["natural language processing", "NLP"],
  ["large language model", "LLM"], ["generative AI", "GenAI", "gen AI"], ["deep learning", "DL"],
  ["application programming interface", "API"], ["REST API", "RESTful API", "REST", "RESTful"],
  ["software development kit", "SDK"], ["object-oriented programming", "OOP", "object oriented programming"],
  ["test-driven development", "TDD"], ["behavior-driven development", "BDD"], ["structured query language", "SQL"],
  ["PostgreSQL", "Postgres"], ["MongoDB", "Mongo"], ["Microsoft SQL Server", "SQL Server", "MSSQL", "MS SQL"],
  ["extract, transform, load", "ETL", "extract transform load"], ["business intelligence", "BI"],
  ["Power BI", "PowerBI"], ["user experience", "UX"], ["user interface", "UI"], ["UI/UX", "UX/UI"],
  ["quality assurance", "QA"], ["infrastructure as code", "IaC"], ["site reliability engineering", "SRE"],
  ["DevOps", "dev ops"], ["frontend", "front-end", "front end"], ["backend", "back-end", "back end"],
  ["full stack", "full-stack", "fullstack"], ["dotnet", ".NET", "dot net"], ["C#", "C sharp", "CSharp"],
  ["C++", "cpp"], ["Golang", "Go"], ["HTML5", "HTML"], ["CSS3", "CSS"], ["version control", "Git"],
  ["single sign-on", "SSO"], ["identity and access management", "IAM"], ["virtual private cloud", "VPC"],
  ["software as a service", "SaaS"], ["platform as a service", "PaaS"], ["internet of things", "IoT"],
  ["graphical user interface", "GUI"], ["command line interface", "CLI"], ["data warehouse", "data warehousing", "DWH"],
  ["A/B testing", "AB testing", "split testing", "A/B tests"], ["Microsoft Excel", "MS Excel", "Excel"],
  ["Microsoft Office", "MS Office", "Office 365", "Microsoft 365"], ["Google Analytics", "GA4"],
  ["TensorFlow", "tensor flow"], ["PyTorch", "py torch"], ["scikit-learn", "sklearn"],
  // product, project, delivery
  ["Project Management Professional", "PMP"], ["minimum viable product", "MVP"],
  ["objectives and key results", "OKR", "OKRs"], ["key performance indicator", "KPI", "KPIs", "key performance indicators"],
  ["standard operating procedure", "SOP", "SOPs"], ["service level agreement", "SLA", "SLAs"],
  ["request for proposal", "RFP", "RFPs"], ["statement of work", "SOW"], ["go-to-market", "GTM", "go to market"],
  ["product requirements document", "PRD"], ["agile", "agile methodology", "agile methodologies"],
  ["scrum", "scrum methodology"], ["software development life cycle", "SDLC", "software development lifecycle"],
  ["user acceptance testing", "UAT"], ["root cause analysis", "RCA"],
  ["cross-functional", "cross functional", "crossfunctional"], ["stakeholder management", "stakeholder engagement"],
  // marketing & sales
  ["search engine optimization", "SEO"], ["search engine marketing", "SEM"], ["pay-per-click", "PPC", "pay per click"],
  ["conversion rate optimization", "CRO"], ["customer relationship management", "CRM"],
  ["content management system", "CMS"], ["return on investment", "ROI"], ["return on ad spend", "ROAS"],
  ["cost per click", "CPC"], ["click-through rate", "CTR", "click through rate"],
  ["customer acquisition cost", "CAC"], ["customer lifetime value", "CLV", "LTV", "lifetime value"],
  ["business-to-business", "B2B", "business to business"], ["business-to-consumer", "B2C", "business to consumer"],
  ["direct-to-consumer", "D2C", "DTC", "direct to consumer"], ["e-commerce", "ecommerce", "e commerce"],
  ["social media marketing", "SMM"], ["account-based marketing", "ABM"],
  ["net promoter score", "NPS"], ["sales development representative", "SDR"], ["annual recurring revenue", "ARR"],
  ["monthly recurring revenue", "MRR"], ["search engine results page", "SERP"], ["email marketing", "e-mail marketing"],
  ["user-generated content", "UGC"], ["marketing qualified lead", "MQL"], ["sales qualified lead", "SQL lead"],
  // finance & accounting
  ["profit and loss", "P&L", "P & L", "PnL"], ["financial planning and analysis", "FP&A", "financial planning & analysis"],
  ["mergers and acquisitions", "M&A", "mergers & acquisitions"], ["generally accepted accounting principles", "GAAP"],
  ["international financial reporting standards", "IFRS"], ["certified public accountant", "CPA license"],
  ["Chartered Financial Analyst", "CFA"], ["enterprise resource planning", "ERP"], ["Sarbanes-Oxley", "SOX", "Sarbanes Oxley"],
  ["know your customer", "KYC"], ["anti-money laundering", "AML", "anti money laundering"],
  ["discounted cash flow", "DCF"], ["capital expenditure", "CapEx"], ["operating expenditure", "OpEx"],
  ["year-over-year", "YoY", "year over year"], ["earnings before interest, taxes, depreciation and amortization", "EBITDA"],
  ["environmental, social and governance", "ESG"], ["value added tax", "VAT"],
  // people & operations
  ["human resources", "HR"], ["human resources information system", "HRIS"], ["applicant tracking system", "ATS"],
  ["learning and development", "L&D", "learning & development"], ["diversity, equity and inclusion", "DEI", "DE&I"],
  ["research and development", "R&D", "research & development"], ["supply chain management", "SCM"],
  ["continuous improvement", "kaizen"], ["Lean Six Sigma", "Six Sigma"], ["total quality management", "TQM"],
  ["warehouse management system", "WMS"], ["just-in-time", "JIT", "just in time"], ["health and safety", "H&S", "EHS", "HSE"],
  ["point of sale", "POS"], ["key account management", "KAM"], ["full-time equivalent", "FTE"],
  ["standard operating procedures", "SOPs"], ["business process outsourcing", "BPO"],
  // compliance, healthcare, security
  ["General Data Protection Regulation", "GDPR"], ["Health Insurance Portability and Accountability Act", "HIPAA"],
  ["Payment Card Industry Data Security Standard", "PCI DSS", "PCI-DSS", "PCI"], ["ISO 27001", "ISO27001"],
  ["electronic health record", "EHR", "electronic health records"], ["electronic medical record", "EMR"],
  ["registered nurse", "RN"], ["good manufacturing practice", "GMP"], ["good clinical practice", "GCP guidelines"],
  ["personally identifiable information", "PII"], ["security information and event management", "SIEM"],
  ["intrusion detection system", "IDS"], ["multi-factor authentication", "two-factor authentication", "2FA"],
  ["computer-aided design", "CAD"], ["building information modeling", "BIM"],
  // education
  ["Bachelor of Science", "BSc", "B.Sc", "BS", "B.S"], ["Bachelor of Arts", "BA degree", "B.A"],
  ["Master of Science", "MSc", "M.Sc", "MS degree", "M.S"], ["Master of Business Administration", "MBA"],
  ["Doctor of Philosophy", "PhD", "Ph.D", "doctorate"], ["bachelor's degree", "bachelor degree", "bachelors degree", "undergraduate degree"],
  ["master's degree", "master degree", "masters degree", "postgraduate degree"],
];

/** A form written as an acronym: a single word in capital letters ("REST", "BI"). */
export function isAcronymSpelling(form: string): boolean {
  return /^[A-Z]{2,}$/.test(form.trim());
}

const INDEX = new Map<string, number>();
/** Comparison key -> the dictionary's acronym spelling ("rest" -> "REST"). */
const ACRONYMS = new Map<string, string>();
GROUPS.forEach((g, i) =>
  g.forEach((form) => {
    const key = phraseKey(form);
    INDEX.set(key, i);
    if (isAcronymSpelling(form)) ACRONYMS.set(key, form);
  }),
);

/** The dictionary group a phrase belongs to (itself included), or []. */
export function dictionaryForms(phrase: string): readonly string[] {
  const i = INDEX.get(phraseKey(phrase));
  return i === undefined ? [] : GROUPS[i];
}

/** Is this phrase one of the dictionary's acronyms ("BI", "rest", "Rest")? */
export function isDictionaryAcronym(phrase: string): boolean {
  return ACRONYMS.has(phraseKey(phrase));
}

/** Do the dictionary's groups say these two phrases are the same keyword? */
export function sameDictionaryGroup(a: string, b: string): boolean {
  const i = INDEX.get(phraseKey(a));
  return i !== undefined && i === INDEX.get(phraseKey(b));
}

const hasCapitals = (s: string) => /\p{Lu}/u.test(s);

/**
 * Every accepted surface form of a keyword other than the term itself:
 * supplied variants, dictionary equivalents, the two halves of a
 * "Long Form (ACRONYM)" term, and dotted/undotted forms ("node.js" ~ "nodejs").
 */
export function expandVariants(term: string, variants: string[] = []): string[] {
  const out = new Map<string, string>();
  const termKey = phraseKey(term);
  const add = (form: string) => {
    const f = form.trim();
    if (!f) return;
    const key = phraseKey(f);
    if (!key || key === termKey) return;
    // Acronyms keep the dictionary's capitals, so "rest" is matched as "REST".
    const spelled = ACRONYMS.get(key) ?? f;
    const seen = out.get(key);
    if (seen === undefined || (!hasCapitals(seen) && hasCapitals(spelled))) out.set(key, spelled);
  };
  const seeds = [term, ...variants];
  const paren = term.match(/^(.+?)\s*\(([^)]+)\)\s*$/);
  if (paren) seeds.push(paren[1], paren[2]);
  // Supplied wording first, then the dictionary's equivalents.
  for (const seed of seeds) add(seed);
  for (const seed of seeds) {
    for (const form of dictionaryForms(seed)) add(form);
    if (/[a-z]\.[a-z]/i.test(seed)) {
      add(seed.replace(/\./g, ""));
      add(seed.replace(/\./g, " "));
    }
  }
  return [...out.values()];
}

/** Tokens of a dictionary form, for compound checks. */
export function dictionaryTokenForms(phrase: string): string[][] {
  return dictionaryForms(phrase).map((f) => tokenizeDetailed(f).map((t) => t.norm));
}
