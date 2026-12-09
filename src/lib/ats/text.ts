/**
 * Plain-text views of the documents. Used for keyword matching (per zone),
 * the "what an ATS reads" preview, TXT export and integrity checks.
 */
import { customIdOf, sectionTitle, visibleSections } from "@/lib/resume";
import type { ContactInfo, CoverLetter, MasterProfile, ResumeDoc, ResumeZone, SectionKey } from "@/lib/types";

const join = (parts: Array<string | undefined | null>, sep: string) =>
  parts.map((p) => (p ?? "").trim()).filter(Boolean).join(sep);

export function dateRange(start: string, end: string): string {
  const s = start.trim();
  const e = end.trim();
  if (s && e) return `${s} – ${e}`;
  return s || e;
}

type Content = Pick<
  ResumeDoc,
  "contact" | "summary" | "experience" | "education" | "skills" | "projects" | "certifications" | "languages" | "custom"
>;

function experienceText(c: Content): string {
  return c.experience
    .map((x) => join([join([x.title, x.company], ", "), x.description, ...x.bullets], "\n"))
    .join("\n\n");
}
function educationText(c: Content): string {
  return c.education
    .map((x) => join([join([x.degree, x.field], ", "), x.institution, ...x.details], "\n"))
    .join("\n\n");
}
function skillsText(c: Content): string {
  return c.skills.map((g) => join([g.name ? `${g.name}:` : "", g.skills.join(", ")], " ")).join("\n");
}
function projectsText(c: Content): string {
  return c.projects
    .map((p) => join([join([p.name, p.role], ", "), p.description, ...p.bullets, p.technologies.join(", ")], "\n"))
    .join("\n\n");
}
function certificationsText(c: Content): string {
  return c.certifications.map((x) => join([x.name, x.issuer], ", ")).join("\n");
}
function languagesText(c: Content): string {
  return c.languages.map((l) => join([l.language, l.proficiency], ": ")).join("\n");
}
function customText(c: Content, ids?: Set<string>): string {
  return c.custom
    .filter((s) => !ids || ids.has(s.id))
    .map((s) => join([s.title, ...s.items.map((i) => join([i.heading, i.subheading, ...i.bullets], "\n"))], "\n"))
    .join("\n\n");
}

/** Text of each scoring zone of a CV. Hidden and unlisted sections are not counted. */
export function resumeZones(resume: ResumeDoc): Record<ResumeZone, string> {
  const visible = new Set<SectionKey>(visibleSections(resume));
  const customIds = new Set<string>();
  for (const k of visible) {
    const id = customIdOf(k);
    if (id) customIds.add(id);
  }
  const on = (k: SectionKey, f: () => string) => (visible.has(k) ? f() : "");
  return {
    headline: resume.contact.headline.trim(),
    summary: on("summary", () => resume.summary.trim()),
    skills: on("skills", () => skillsText(resume)),
    experience: on("experience", () => experienceText(resume)),
    education: on("education", () => educationText(resume)),
    projects: on("projects", () => projectsText(resume)),
    certifications: on("certifications", () => certificationsText(resume)),
    other: join([on("languages", () => languagesText(resume)), customText(resume, customIds)], "\n\n"),
  };
}

export function contactLine(contact: ContactInfo): string {
  return join([contact.email, contact.phone, contact.location, ...contact.links.map((l) => l.url || l.label)], " | ");
}

/**
 * The CV as a plain-text file in reading order: what a parser sees. Also the
 * TXT export for paste-in application forms.
 */
export function resumeToPlainText(resume: ResumeDoc, designTitles: Record<string, string> = {}): string {
  const out: string[] = [];
  out.push(join([resume.contact.fullName, resume.contact.headline, contactLine(resume.contact)], "\n"));
  for (const key of visibleSections(resume)) {
    const lines: string[] = [sectionTitle(resume, key, designTitles).toUpperCase()];
    const customId = customIdOf(key);
    if (customId) {
      const section = resume.custom.find((s) => s.id === customId);
      for (const item of section?.items ?? []) {
        const head = join([join([item.heading, item.subheading], ", "), item.date], " | ");
        if (head) lines.push(head);
        for (const b of item.bullets) if (b.trim()) lines.push(`- ${b.trim()}`);
      }
    } else if (key === "summary") {
      lines.push(resume.summary.trim());
    } else if (key === "experience") {
      resume.experience.forEach((x, i) => {
        if (i) lines.push("");
        lines.push(join([join([x.title, x.company], ", "), x.location, dateRange(x.startDate, x.endDate)], " | "));
        if (x.description.trim()) lines.push(x.description.trim());
        for (const b of x.bullets) if (b.trim()) lines.push(`- ${b.trim()}`);
      });
    } else if (key === "education") {
      for (const x of resume.education) {
        lines.push(
          join([join([x.degree, x.field], ", "), x.institution, x.location, dateRange(x.startDate, x.endDate)], " | "),
        );
        for (const d of x.details) if (d.trim()) lines.push(`- ${d.trim()}`);
      }
    } else if (key === "skills") {
      for (const g of resume.skills) {
        if (g.skills.length) lines.push(join([g.name ? `${g.name}:` : "", g.skills.join(", ")], " "));
      }
    } else if (key === "projects") {
      resume.projects.forEach((p, i) => {
        if (i) lines.push("");
        lines.push(join([join([p.name, p.role], ", "), dateRange(p.startDate, p.endDate), p.url], " | "));
        if (p.description.trim()) lines.push(p.description.trim());
        for (const b of p.bullets) if (b.trim()) lines.push(`- ${b.trim()}`);
        if (p.technologies.length) lines.push(`Technologies: ${p.technologies.join(", ")}`);
      });
    } else if (key === "certifications") {
      for (const c of resume.certifications) lines.push(join([c.name, c.issuer, c.date], " | "));
    } else if (key === "languages") {
      lines.push(resume.languages.map((l) => join([l.language, l.proficiency ? `(${l.proficiency})` : ""], " ")).join(", "));
    }
    out.push(lines.filter((l, i) => i === 0 || l !== undefined).join("\n"));
  }
  return out.filter((b) => b.trim()).join("\n\n") + "\n";
}

/**
 * Everything the candidate has told us, as one evidence text: the structured
 * profile, confirmed skills, extra facts and the original CV text.
 */
export function profileToPlainText(profile: MasterProfile): string {
  return join(
    [
      profile.contact.headline,
      profile.summary,
      experienceText(profile),
      educationText(profile),
      skillsText(profile),
      projectsText(profile),
      certificationsText(profile),
      languagesText(profile),
      customText(profile),
      profile.confirmedSkills.length ? `Confirmed skills: ${profile.confirmedSkills.join(", ")}` : "",
      profile.additionalFacts,
      profile.rawText,
    ],
    "\n\n",
  );
}

/** Body text of a cover letter (greeting to closing), for checks and counting. */
export function coverLetterBody(letter: CoverLetter): string {
  return letter.paragraphs.map((p) => p.trim()).filter(Boolean).join("\n\n");
}

export function coverLetterToPlainText(letter: CoverLetter, contact: ContactInfo): string {
  const recipient = join([letter.recipientName, letter.recipientTitle, letter.company, letter.companyAddress], "\n");
  return (
    join(
      [
        join([contact.fullName, contactLine(contact)], "\n"),
        letter.date,
        recipient,
        letter.subject,
        letter.greeting,
        coverLetterBody(letter),
        join([letter.closing, letter.signature || contact.fullName], "\n"),
      ],
      "\n\n",
    ) + "\n"
  );
}
