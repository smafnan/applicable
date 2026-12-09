/**
 * Where an accuracy flag points. The rule engine (integrity.ts), the AI
 * fact-check (which is shown the CV labelled line by line) and the workspace
 * (which keys dismissals by type, location and text) all name a place the
 * same way:
 *   "Contact › Phone"
 *   "Work Experience › Acme Corp › Start date"
 *   "Work Experience › Acme Corp › bullet 2"
 * Every place has its own name. A fact flag ends with the field it is about,
 * and two entries with the same name (two roles at one employer, two degrees
 * from one university) are told apart by a second detail:
 * "Education › MIT (BSc)" and "Education › MIT (MSc)".
 */
import type { IntegrityFlag, ResumeDoc } from "@/lib/types";

export const SEP = " › ";

/** Joins the parts of a location: at("Contact", "Phone") is "Contact › Phone". */
export const at = (...parts: string[]): string => parts.join(SEP);

export interface ResumeLocations {
  /** One per entry, in order: "Work Experience › Acme Corp". */
  experience: string[];
  education: string[];
  projects: string[];
  certifications: string[];
  /** "Languages › German" (a fact flag adds its field: "› Language" for the name, "› Level"). */
  languages: string[];
  /** One per skills group: "Skills › Tools", or "Skills" for a group without a name. */
  skills: string[];
  /** Per custom section: each item's location, "Awards › Analyst of the Year". */
  custom: string[][];
}

const same = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();

/**
 * Entry names made unique: a name used by more than one entry gets the
 * entry's detail in brackets, "Acme Corp (Analyst)"; names still shared
 * after that are numbered from the second on, "Acme Corp (Analyst) (2)".
 * Compared without case, as the workspace compares locations.
 */
function distinct(entries: Array<{ name: string; detail?: string }>): string[] {
  const counts = (xs: string[]) => {
    const m = new Map<string, number>();
    for (const x of xs) m.set(same(x), (m.get(same(x)) ?? 0) + 1);
    return m;
  };
  const names = counts(entries.map((e) => e.name));
  const labels = entries.map((e) => {
    const detail = e.detail?.trim();
    return names.get(same(e.name))! > 1 && detail ? `${e.name} (${detail})` : e.name;
  });
  const shared = counts(labels);
  // A number never repeats a name another entry has: "Atlas", "Atlas" and
  // "Atlas (2)" are "Atlas", "Atlas (3)" and "Atlas (2)".
  const taken = new Set(labels.map(same));
  const seen = new Set<string>();
  return labels.map((l) => {
    if (shared.get(same(l))! < 2) return l;
    if (!seen.has(same(l))) {
      seen.add(same(l));
      return l;
    }
    let n = 2;
    while (taken.has(same(`${l} (${n})`))) n++;
    taken.add(same(`${l} (${n})`));
    return `${l} (${n})`;
  });
}

const first = (...xs: string[]) => xs.map((x) => x.trim()).find(Boolean) ?? "";

/** The location of every entry of a CV. */
export function resumeLocations(resume: ResumeDoc): ResumeLocations {
  const experience = distinct(resume.experience.map((x) => ({ name: first(x.company, x.title) || "role", detail: x.company.trim() ? x.title : "" })));
  const education = distinct(resume.education.map((x) => ({ name: first(x.institution, x.degree) || "entry", detail: x.institution.trim() ? x.degree : "" })));
  const projects = distinct(resume.projects.map((x) => ({ name: first(x.name) || "project" })));
  const certifications = distinct(resume.certifications.map((x) => ({ name: first(x.name) || "entry", detail: x.issuer })));
  const languages = distinct(resume.languages.map((x) => ({ name: first(x.language) || "language" })));
  const sections = distinct(resume.custom.map((s) => ({ name: first(s.title) || "Section" })));
  return {
    experience: experience.map((n) => at("Work Experience", n)),
    education: education.map((n) => at("Education", n)),
    projects: projects.map((n) => at("Projects", n)),
    certifications: certifications.map((n) => at("Certifications", n)),
    languages: languages.map((n) => at("Languages", n)),
    skills: resume.skills.map((g) => (g.name.trim() ? at("Skills", g.name.trim()) : "Skills")),
    custom: resume.custom.map((s, i) =>
      distinct(s.items.map((item) => ({ name: first(item.heading) || "item", detail: item.subheading }))).map((n) => at(sections[i], n)),
    ),
  };
}

/* --------------------- flags stored before this naming -------------------- */

/**
 * Until fact flags named their field, a blanked phone and a blanked e-mail
 * were both "(empty)" at "Contact", and the start and end date of a role
 * shared "Work Experience › Acme Corp", so one card stood for several fields.
 * The reason of such a flag still says which field the card was about
 * ("Phone differs from your profile…"). Reason label -> field name now.
 */
const LEGACY_FIELDS = new Map<string, string>([
  ["Name", "Name"], ["Email", "Email"], ["Phone", "Phone"],
  ["Job title", "Job title"], ["Employer", "Employer"], ["Start date", "Start date"], ["End date", "End date"],
  ["Degree", "Degree"], ["Field of study", "Field of study"], ["Institution", "Institution"],
  ["Certification name", "Name"], ["Issuer", "Issuer"], ["Date", "Date"], ["Project name", "Name"],
]);
const LEGACY_ENTRIES = new Set(["Work Experience", "Education", "Certifications", "Projects"]);

/**
 * A flag's location in today's naming. Only changed-fact flags stored before
 * each field had its own location differ: "Contact" with the reason "Phone
 * differs…" is "Contact › Phone", and "Languages" with "German level
 * differs…" is "Languages › German › Level". Every other flag keeps its own.
 */
export function flagLocation(flag: Pick<IntegrityFlag, "type" | "location" | "reason">): string {
  if (flag.type !== "changed_fact") return flag.location;
  const label = /^(.+?) differs from your profile/.exec(flag.reason)?.[1];
  if (!label) return flag.location;
  const loc = flag.location.trim();
  if (loc === "Languages") {
    const language = /^(.+) level$/.exec(label)?.[1];
    return language ? at(loc, language, "Level") : flag.location;
  }
  const field = LEGACY_FIELDS.get(label);
  const parts = loc.split(SEP);
  const legacy = loc === "Contact" || (parts.length === 2 && LEGACY_ENTRIES.has(parts[0]));
  return field && legacy ? at(loc, field) : flag.location;
}
