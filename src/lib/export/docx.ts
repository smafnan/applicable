/**
 * Word (.docx) export. Always a single-column, ATS-safe document whatever the
 * on-screen design: real heading styles, real list bullets, right-aligned
 * dates on a tab stop, no tables, text boxes or images. The design supplies
 * the typography and colours only.
 */
import {
  AlignmentType,
  BorderStyle,
  Document,
  ExternalHyperlink,
  HeadingLevel,
  LevelFormat,
  Packer,
  Paragraph,
  TabStopType,
  TextRun,
  type IParagraphOptions,
  type IRunOptions,
  type ParagraphChild,
} from "docx";
import { dateRange } from "@/lib/ats/text";
import { FONTS, isFontId } from "@/lib/design/fonts";
import type { DesignSpec } from "@/lib/design/spec";
import { customIdOf, sectionTitle, visibleSections } from "@/lib/resume";
import { linkHref } from "./links";
import type { ContactInfo, CoverLetter, ResumeDoc, SectionKey } from "@/lib/types";

const MM_TO_TWIP = 56.693;
const PAGE = { A4: { w: 210, h: 297 }, Letter: { w: 215.9, h: 279.4 } } as const;

interface Ctx {
  design: DesignSpec;
  body: string;
  heading: string;
  /** Font sizes in half-points. */
  size: number;
  text: string;
  muted: string;
  accent: string;
  headingColor: string;
  rule: string;
  /** Text width in twips (for the right tab stop). */
  width: number;
}

const hex = (c: string) => c.replace("#", "").toUpperCase();
const fontFamily = (id: string) => (isFontId(id) ? FONTS[id].docx : "Calibri");

function makeCtx(design: DesignSpec): Ctx {
  const page = PAGE[design.page.size];
  const margin = Math.max(12, Math.min(25, design.page.margin));
  return {
    design,
    body: fontFamily(design.fonts.body),
    heading: fontFamily(design.fonts.heading),
    size: Math.round(Math.max(9.5, Math.min(11.5, design.fonts.baseSize)) * 2),
    text: hex(design.colors.text),
    muted: hex(design.colors.muted),
    accent: hex(design.colors.accent),
    headingColor: hex(design.colors.heading),
    rule: hex(design.colors.rule),
    width: Math.round((page.w - margin * 2) * MM_TO_TWIP),
  };
}

function run(c: Ctx, text: string, opts: Partial<IRunOptions> = {}): TextRun {
  return new TextRun({ text, font: c.body, size: c.size, color: c.text, ...opts });
}

function para(children: ParagraphChild[], opts: Partial<IParagraphOptions> = {}): Paragraph {
  return new Paragraph({ children, ...opts });
}

/** A hyperlink for a real web or email address; anything else is plain text. */
function link(c: Ctx, text: string, url: string): ParagraphChild {
  const href = linkHref(url);
  return href ? new ExternalHyperlink({ link: href, children: [run(c, text, { color: c.text })] }) : run(c, text);
}

function contactChildren(c: Ctx, contact: ContactInfo): ParagraphChild[] {
  const parts: ParagraphChild[][] = [];
  if (contact.email.trim()) parts.push([link(c, contact.email.trim(), `mailto:${contact.email.trim()}`)]);
  if (contact.phone.trim()) parts.push([run(c, contact.phone.trim())]);
  if (contact.location.trim()) parts.push([run(c, contact.location.trim())]);
  for (const l of contact.links) {
    const url = l.url.trim();
    const label = (url || l.label).replace(/^https?:\/\/(www\.)?/i, "").replace(/\/$/, "");
    if (!label) continue;
    parts.push([url ? link(c, label, url) : run(c, label)]);
  }
  const out: ParagraphChild[] = [];
  parts.forEach((p, i) => {
    if (i > 0) out.push(run(c, "  |  ", { color: c.muted }));
    out.push(...p);
  });
  return out;
}

function headerBlock(c: Ctx, contact: ContactInfo, withHeadline = true): Paragraph[] {
  const h = c.design.header;
  const alignment = h.align === "center" ? AlignmentType.CENTER : AlignmentType.LEFT;
  const name = h.nameCase === "upper" ? contact.fullName.toUpperCase() : contact.fullName;
  const out: Paragraph[] = [
    para(
      [
        new TextRun({
          text: name || "Your Name",
          font: c.heading,
          size: Math.round(Math.max(18, Math.min(28, h.nameSize)) * 2),
          bold: h.nameWeight >= 600,
          color: h.nameColor === "accent" ? c.accent : c.headingColor,
        }),
      ],
      { alignment, spacing: { after: 40 }, style: "Title" },
    ),
  ];
  if (withHeadline && contact.headline.trim()) {
    out.push(
      para([run(c, contact.headline.trim(), { size: c.size + 3, color: h.headlineStyle === "accent" ? c.accent : c.text, italics: h.headlineStyle === "italic" })], {
        alignment,
        spacing: { after: 60 },
      }),
    );
  }
  const contactRuns = contactChildren(c, contact);
  if (contactRuns.length) out.push(para(contactRuns, { alignment, spacing: { after: 120 } }));
  return out;
}

function sectionHeading(c: Ctx, title: string): Paragraph {
  const s = c.design.sectionHeading;
  const color = s.color === "accent" ? c.accent : s.color === "heading" ? c.headingColor : c.text;
  const ruled = s.decoration !== "none";
  return para(
    [
      new TextRun({
        text: s.case === "upper" ? title.toUpperCase() : title,
        font: c.heading,
        size: Math.round(Math.max(10.5, Math.min(14, s.size)) * 2),
        bold: s.weight >= 600,
        color,
        characterSpacing: s.case === "upper" ? 12 : 0,
      }),
    ],
    {
      heading: HeadingLevel.HEADING_1,
      keepNext: true,
      spacing: { before: 220, after: 90 },
      border: ruled ? { bottom: { style: BorderStyle.SINGLE, size: 6, color: s.decoration === "left-bar" || s.decoration === "band" ? c.accent : c.rule, space: 2 } } : undefined,
    },
  );
}

/** "Primary ........ date" on one line, with the date on a right tab stop. */
function entryLine(c: Ctx, primary: string, date: string, opts: { bold?: boolean; italics?: boolean; color?: string; before?: number } = {}): Paragraph {
  const children: ParagraphChild[] = [run(c, primary, { bold: opts.bold, italics: opts.italics, color: opts.color ?? c.text })];
  if (date) children.push(run(c, `\t${date}`, { color: c.muted }));
  return para(children, {
    tabStops: [{ type: TabStopType.RIGHT, position: c.width }],
    keepNext: true,
    spacing: { before: opts.before ?? 0, after: 20 },
  });
}

function bullets(c: Ctx, items: string[]): Paragraph[] {
  return items
    .map((b) => b.trim())
    .filter(Boolean)
    .map((b) => para([run(c, b)], { numbering: { reference: "cv-bullets", level: 0 }, spacing: { after: 30 } }));
}

function text(c: Ctx, value: string, opts: Partial<IParagraphOptions> = {}): Paragraph[] {
  return value
    .split(/\n+/)
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => para([run(c, l)], { spacing: { after: 60 }, ...opts }));
}

const join = (parts: string[], sep: string) => parts.map((p) => p.trim()).filter(Boolean).join(sep);

function sectionBody(c: Ctx, resume: ResumeDoc, key: SectionKey): Paragraph[] {
  const e = c.design.entry;
  const titleColor = e.titleColor === "accent" ? c.accent : e.titleColor === "heading" ? c.headingColor : c.text;
  const out: Paragraph[] = [];
  const customId = customIdOf(key);
  if (customId) {
    const section = resume.custom.find((s) => s.id === customId);
    section?.items.forEach((item, i) => {
      if (item.heading.trim() || item.date.trim()) out.push(entryLine(c, item.heading.trim(), item.date.trim(), { bold: true, color: titleColor, before: i ? 100 : 0 }));
      if (item.subheading.trim()) out.push(para([run(c, item.subheading.trim(), { italics: true })], { keepNext: true, spacing: { after: 20 } }));
      out.push(...bullets(c, item.bullets));
    });
    return out;
  }
  switch (key) {
    case "summary":
      return text(c, resume.summary);
    case "experience":
      resume.experience.forEach((x, i) => {
        const first = e.order === "company-first" ? x.company : x.title;
        const second = e.order === "company-first" ? x.title : x.company;
        out.push(entryLine(c, first.trim(), dateRange(x.startDate, x.endDate), { bold: true, color: titleColor, before: i ? 140 : 0 }));
        const sub = join([second, x.location], ", ");
        if (sub) out.push(para([run(c, sub, { italics: e.companyStyle === "italic", bold: e.companyStyle === "bold", color: e.companyStyle === "accent" ? c.accent : c.text })], { keepNext: true, spacing: { after: 40 } }));
        out.push(...text(c, x.description), ...bullets(c, x.bullets));
      });
      return out;
    case "education":
      resume.education.forEach((x, i) => {
        out.push(entryLine(c, join([x.degree, x.field], ", ") || x.institution, dateRange(x.startDate, x.endDate), { bold: true, color: titleColor, before: i ? 100 : 0 }));
        const sub = join([x.degree || x.field ? x.institution : "", x.location], ", ");
        if (sub) out.push(para([run(c, sub)], { spacing: { after: 30 } }));
        out.push(...bullets(c, x.details));
      });
      return out;
    case "skills":
      for (const g of resume.skills) {
        const list = g.skills.map((s) => s.trim()).filter(Boolean).join(", ");
        if (!list) continue;
        const children: ParagraphChild[] = [];
        if (g.name.trim()) children.push(run(c, `${g.name.trim()}: `, { bold: true }));
        children.push(run(c, list));
        out.push(para(children, { spacing: { after: 40 } }));
      }
      return out;
    case "projects":
      resume.projects.forEach((x, i) => {
        out.push(entryLine(c, join([x.name, x.role], " — "), dateRange(x.startDate, x.endDate), { bold: true, color: titleColor, before: i ? 100 : 0 }));
        if (x.url.trim()) out.push(para([link(c, x.url.trim().replace(/^https?:\/\/(www\.)?/i, ""), x.url.trim())], { spacing: { after: 20 } }));
        out.push(...text(c, x.description), ...bullets(c, x.bullets));
        const tech = x.technologies.map((t) => t.trim()).filter(Boolean).join(", ");
        if (tech) out.push(para([run(c, "Technologies: ", { bold: true }), run(c, tech)], { spacing: { after: 40 } }));
      });
      return out;
    case "certifications":
      for (const x of resume.certifications) {
        const label = join([x.name, x.issuer], ", ");
        if (!label) continue;
        out.push(entryLine(c, x.credentialId.trim() ? `${label} (ID ${x.credentialId.trim()})` : label, x.date.trim()));
      }
      return out;
    case "languages": {
      const list = resume.languages
        .map((l) => (l.proficiency.trim() ? `${l.language.trim()} (${l.proficiency.trim()})` : l.language.trim()))
        .filter(Boolean)
        .join(", ");
      return list ? [para([run(c, list)])] : [];
    }
    default:
      return out;
  }
}

function wrap(c: Ctx, children: Paragraph[], meta: { title: string; subject: string; author: string; keywords?: string }): Document {
  const page = PAGE[c.design.page.size];
  const margin = Math.round(Math.max(12, Math.min(25, c.design.page.margin)) * MM_TO_TWIP);
  return new Document({
    title: meta.title,
    subject: meta.subject,
    creator: meta.author,
    lastModifiedBy: meta.author,
    keywords: meta.keywords,
    styles: {
      default: {
        document: { run: { font: c.body, size: c.size, color: c.text }, paragraph: { spacing: { line: Math.round(240 * Math.max(1.1, Math.min(1.45, c.design.fonts.lineHeight))) } } },
      },
    },
    numbering: {
      config: [
        {
          reference: "cv-bullets",
          levels: [{ level: 0, format: LevelFormat.BULLET, text: "•", alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: 340, hanging: 220 } } } }],
        },
      ],
    },
    sections: [
      {
        properties: {
          page: {
            size: { width: Math.round(page.w * MM_TO_TWIP), height: Math.round(page.h * MM_TO_TWIP) },
            margin: { top: margin, bottom: margin, left: margin, right: margin },
          },
        },
        children,
      },
    ],
  });
}

export interface DocxMeta {
  jobTitle?: string;
  company?: string;
  keywords?: string[];
}

export function resumeDocxDocument(resume: ResumeDoc, design: DesignSpec, meta: DocxMeta = {}): Document {
  const c = makeCtx(design);
  const children: Paragraph[] = [...headerBlock(c, resume.contact)];
  for (const key of visibleSections(resume)) {
    const body = sectionBody(c, resume, key);
    if (!body.length) continue;
    children.push(sectionHeading(c, sectionTitle(resume, key, design.content.sectionTitles)), ...body);
  }
  const name = resume.contact.fullName.trim() || "CV";
  return wrap(c, children, {
    title: join([name, meta.jobTitle ?? resume.contact.headline], " — "),
    subject: join(["CV", meta.jobTitle ?? "", meta.company ?? ""], " · "),
    author: name,
    keywords: meta.keywords?.slice(0, 20).join(", "),
  });
}

export function coverLetterDocxDocument(letter: CoverLetter, contact: ContactInfo, design: DesignSpec, meta: DocxMeta = {}): Document {
  const c = makeCtx(design);
  const gap = { after: 200 };
  const children: Paragraph[] = [...headerBlock(c, contact, false)];
  if (letter.date.trim()) children.push(para([run(c, letter.date.trim())], { spacing: { before: 200, ...gap } }));
  const recipient = [letter.recipientName, letter.recipientTitle, letter.company, ...letter.companyAddress.split(/\n+/)].map((l) => l.trim()).filter(Boolean);
  recipient.forEach((l, i) => children.push(para([run(c, l)], { spacing: { after: i === recipient.length - 1 ? 200 : 0 } })));
  if (letter.subject.trim()) children.push(para([run(c, letter.subject.trim(), { bold: true })], { spacing: gap }));
  if (letter.greeting.trim()) children.push(para([run(c, letter.greeting.trim())], { spacing: gap }));
  for (const p of letter.paragraphs) if (p.trim()) children.push(para([run(c, p.trim())], { spacing: gap }));
  if (letter.closing.trim()) children.push(para([run(c, letter.closing.trim())], { spacing: { before: 100, after: 60 }, keepNext: true }));
  children.push(para([run(c, letter.signature.trim() || contact.fullName.trim())]));
  const name = contact.fullName.trim() || "Cover letter";
  return wrap(c, children, {
    title: join(["Cover letter", name, meta.jobTitle ?? ""], " — "),
    subject: join(["Cover letter", meta.jobTitle ?? "", meta.company ?? ""], " · "),
    author: name,
  });
}

export function buildResumeDocx(resume: ResumeDoc, design: DesignSpec, meta?: DocxMeta): Promise<Blob> {
  return Packer.toBlob(resumeDocxDocument(resume, design, meta));
}

export function buildCoverLetterDocx(letter: CoverLetter, contact: ContactInfo, design: DesignSpec, meta?: DocxMeta): Promise<Blob> {
  return Packer.toBlob(coverLetterDocxDocument(letter, contact, design, meta));
}
