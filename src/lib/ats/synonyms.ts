/**
 * Equivalent surface forms for keywords: acronym <-> long form and
 * well-established alternates. Only high-confidence pairs; ambiguous short
 * forms ("PM", "BA") are deliberately absent because they cause false matches.
 */
import { phraseKey } from "./normalize";

const GROUPS: string[][] = [
  // software & data
  ["javascript", "js"], ["typescript", "ts"], ["node.js", "nodejs", "node js", "node"], ["react", "react.js", "reactjs"],
  ["vue", "vue.js", "vuejs"], ["next.js", "nextjs"], ["angular", "angularjs"], ["express", "express.js", "expressjs"],
  ["kubernetes", "k8s"], ["amazon web services", "aws"], ["google cloud platform", "gcp", "google cloud"],
  ["microsoft azure", "azure"], ["continuous integration", "ci"], ["continuous delivery", "continuous deployment", "cd"],
  ["ci/cd", "continuous integration and continuous delivery", "continuous integration/continuous deployment", "cicd"],
  ["machine learning", "ml"], ["artificial intelligence", "ai"], ["natural language processing", "nlp"],
  ["large language model", "llm"], ["generative ai", "genai", "gen ai"], ["deep learning", "dl"],
  ["computer vision", "cv"], ["application programming interface", "api"], ["rest api", "restful api", "rest", "restful"],
  ["software development kit", "sdk"], ["object-oriented programming", "oop", "object oriented programming"],
  ["test-driven development", "tdd"], ["behavior-driven development", "bdd"], ["structured query language", "sql"],
  ["postgresql", "postgres"], ["mongodb", "mongo"], ["microsoft sql server", "sql server", "mssql", "ms sql"],
  ["extract, transform, load", "etl", "extract transform load"], ["business intelligence", "bi"],
  ["power bi", "powerbi"], ["user experience", "ux"], ["user interface", "ui"], ["ui/ux", "ux/ui"],
  ["quality assurance", "qa"], ["infrastructure as code", "iac"], ["site reliability engineering", "sre"],
  ["devops", "dev ops"], ["frontend", "front-end", "front end"], ["backend", "back-end", "back end"],
  ["full stack", "full-stack", "fullstack"], ["dotnet", ".net", "dot net"], ["c#", "c sharp", "csharp"],
  ["c++", "cpp"], ["golang", "go"], ["html5", "html"], ["css3", "css"], ["version control", "git"],
  ["single sign-on", "sso"], ["identity and access management", "iam"], ["virtual private cloud", "vpc"],
  ["software as a service", "saas"], ["platform as a service", "paas"], ["internet of things", "iot"],
  ["graphical user interface", "gui"], ["command line interface", "cli"], ["data warehouse", "data warehousing", "dwh"],
  ["a/b testing", "ab testing", "split testing", "a/b tests"], ["microsoft excel", "ms excel", "excel"],
  ["microsoft office", "ms office", "office 365", "microsoft 365"], ["google analytics", "ga4"],
  ["tensorflow", "tensor flow"], ["pytorch", "py torch"], ["scikit-learn", "sklearn"],
  // product, project, delivery
  ["project management professional", "pmp"], ["minimum viable product", "mvp"], ["proof of concept", "poc"],
  ["objectives and key results", "okr", "okrs"], ["key performance indicator", "kpi", "kpis", "key performance indicators"],
  ["standard operating procedure", "sop", "sops"], ["service level agreement", "sla", "slas"],
  ["request for proposal", "rfp", "rfps"], ["statement of work", "sow"], ["go-to-market", "gtm", "go to market"],
  ["product requirements document", "prd"], ["agile", "agile methodology", "agile methodologies"],
  ["scrum", "scrum methodology"], ["software development life cycle", "sdlc", "software development lifecycle"],
  ["user acceptance testing", "uat"], ["root cause analysis", "rca"], ["subject matter expert", "sme"],
  ["cross-functional", "cross functional", "crossfunctional"], ["stakeholder management", "stakeholder engagement"],
  // marketing & sales
  ["search engine optimization", "seo"], ["search engine marketing", "sem"], ["pay-per-click", "ppc", "pay per click"],
  ["conversion rate optimization", "cro"], ["customer relationship management", "crm"],
  ["content management system", "cms"], ["return on investment", "roi"], ["return on ad spend", "roas"],
  ["cost per acquisition", "cpa"], ["cost per click", "cpc"], ["click-through rate", "ctr", "click through rate"],
  ["customer acquisition cost", "cac"], ["customer lifetime value", "clv", "ltv", "lifetime value"],
  ["business-to-business", "b2b", "business to business"], ["business-to-consumer", "b2c", "business to consumer"],
  ["direct-to-consumer", "d2c", "dtc", "direct to consumer"], ["e-commerce", "ecommerce", "e commerce"],
  ["social media marketing", "smm"], ["public relations", "pr"], ["account-based marketing", "abm"],
  ["net promoter score", "nps"], ["sales development representative", "sdr"], ["annual recurring revenue", "arr"],
  ["monthly recurring revenue", "mrr"], ["search engine results page", "serp"], ["email marketing", "e-mail marketing"],
  ["user-generated content", "ugc"], ["marketing qualified lead", "mql"], ["sales qualified lead", "sql lead"],
  // finance & accounting
  ["profit and loss", "p&l", "p & l", "pnl"], ["financial planning and analysis", "fp&a", "financial planning & analysis"],
  ["mergers and acquisitions", "m&a", "mergers & acquisitions"], ["generally accepted accounting principles", "gaap"],
  ["international financial reporting standards", "ifrs"], ["certified public accountant", "cpa license"],
  ["chartered financial analyst", "cfa"], ["accounts payable", "ap"], ["accounts receivable", "ar"],
  ["enterprise resource planning", "erp"], ["sarbanes-oxley", "sox", "sarbanes oxley"],
  ["know your customer", "kyc"], ["anti-money laundering", "aml", "anti money laundering"],
  ["discounted cash flow", "dcf"], ["capital expenditure", "capex"], ["operating expenditure", "opex"],
  ["year-over-year", "yoy", "year over year"], ["earnings before interest, taxes, depreciation and amortization", "ebitda"],
  ["environmental, social and governance", "esg"], ["value added tax", "vat"],
  // people & operations
  ["human resources", "hr"], ["human resources information system", "hris"], ["applicant tracking system", "ats"],
  ["learning and development", "l&d", "learning & development"], ["diversity, equity and inclusion", "dei", "de&i"],
  ["research and development", "r&d", "research & development"], ["supply chain management", "scm"],
  ["continuous improvement", "kaizen"], ["lean six sigma", "six sigma"], ["total quality management", "tqm"],
  ["warehouse management system", "wms"], ["just-in-time", "jit", "just in time"], ["health and safety", "h&s", "ehs", "hse"],
  ["point of sale", "pos"], ["key account management", "kam"], ["full-time equivalent", "fte"],
  ["standard operating procedures", "sops"], ["business process outsourcing", "bpo"],
  // compliance, healthcare, security
  ["general data protection regulation", "gdpr"], ["health insurance portability and accountability act", "hipaa"],
  ["payment card industry data security standard", "pci dss", "pci-dss", "pci"], ["iso 27001", "iso27001"],
  ["electronic health record", "ehr", "electronic health records"], ["electronic medical record", "emr"],
  ["registered nurse", "rn"], ["good manufacturing practice", "gmp"], ["good clinical practice", "gcp guidelines"],
  ["personally identifiable information", "pii"], ["security information and event management", "siem"],
  ["intrusion detection system", "ids"], ["multi-factor authentication", "mfa", "two-factor authentication", "2fa"],
  ["computer-aided design", "cad"], ["building information modeling", "bim"],
  // education
  ["bachelor of science", "bsc", "b.sc", "bs", "b.s"], ["bachelor of arts", "ba degree", "b.a"],
  ["master of science", "msc", "m.sc", "ms degree", "m.s"], ["master of business administration", "mba"],
  ["doctor of philosophy", "phd", "ph.d", "doctorate"], ["bachelor's degree", "bachelor degree", "bachelors degree", "undergraduate degree"],
  ["master's degree", "master degree", "masters degree", "postgraduate degree"],
];

const INDEX = new Map<string, number>();
GROUPS.forEach((g, i) => g.forEach((form) => INDEX.set(phraseKey(form), i)));

function dictionaryForms(phrase: string): string[] {
  const i = INDEX.get(phraseKey(phrase));
  return i === undefined ? [] : GROUPS[i];
}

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
    const key = phraseKey(f);
    if (f && key && key !== termKey && !out.has(key)) out.set(key, f);
  };
  const seeds = [term, ...variants];
  const paren = term.match(/^(.+?)\s*\(([^)]+)\)\s*$/);
  if (paren) seeds.push(paren[1], paren[2]);
  for (const seed of seeds) {
    add(seed);
    for (const form of dictionaryForms(seed)) add(form);
    if (/[a-z]\.[a-z]/i.test(seed)) {
      add(seed.replace(/\./g, ""));
      add(seed.replace(/\./g, " "));
    }
  }
  return [...out.values()];
}
