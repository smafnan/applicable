/**
 * Shapes the model is asked to return. Kept flat and fully required, with no
 * numeric or length constraints, as structured outputs need. Everything here
 * is rewritable text or a judgement: immutable facts never pass through.
 */
import { z } from "zod";
import { FONT_IDS } from "@/lib/design/fonts";
import { BULLET_STYLES, DATE_POSITIONS, HEADER_STYLES, HEADING_DECORATIONS, LAYOUT_TYPES, SIDEBAR_BLOCKS, SKILL_STYLES } from "@/lib/design/spec";
import { KEYWORD_CATEGORIES, KEYWORD_IMPORTANCE, SECTION_KINDS } from "@/lib/types";

const s = z.string();
const list = z.array(z.string());

export const jobAnalysisOut = z.object({
  isJobPosting: z.boolean(),
  title: s,
  company: s,
  location: s,
  workMode: z.enum(["onsite", "hybrid", "remote", "unspecified"]),
  seniority: s,
  employmentType: s,
  summary: s,
  responsibilities: list,
  mustHaves: list,
  niceToHaves: list,
  yearsExperience: s,
  education: s,
  keywords: z.array(
    z.object({
      term: s,
      variants: list,
      category: z.enum(KEYWORD_CATEGORIES),
      importance: z.enum(KEYWORD_IMPORTANCE),
      evidence: s,
    }),
  ),
  companyValues: list,
  companyAbout: s,
  hiringContact: s,
  language: s,
  spelling: z.enum(["us", "uk", "unknown"]),
});
export type JobAnalysisOut = z.infer<typeof jobAnalysisOut>;

export const profileOut = z.object({
  contact: z.object({
    fullName: s,
    headline: s,
    email: s,
    phone: s,
    location: s,
    links: z.array(z.object({ label: s, url: s })),
  }),
  summary: s,
  experience: z.array(z.object({ title: s, company: s, location: s, startDate: s, endDate: s, description: s, bullets: list })),
  education: z.array(z.object({ degree: s, field: s, institution: s, location: s, startDate: s, endDate: s, details: list })),
  skills: z.array(z.object({ name: s, skills: list })),
  projects: z.array(z.object({ name: s, role: s, url: s, startDate: s, endDate: s, description: s, bullets: list, technologies: list })),
  certifications: z.array(z.object({ name: s, issuer: s, date: s, credentialId: s, url: s })),
  languages: z.array(z.object({ language: s, proficiency: s })),
  custom: z.array(z.object({ title: s, items: z.array(z.object({ heading: s, subheading: s, date: s, bullets: list })) })),
  warnings: list,
});
export type ProfileOut = z.infer<typeof profileOut>;

export const matchOut = z.object({
  matches: z.array(z.object({ keywordId: s, supported: z.boolean(), quote: s })),
});

export const tailorOut = z.object({
  headline: s,
  summary: s,
  experience: z.array(z.object({ id: s, description: s, bullets: list })),
  skills: z.array(z.object({ name: s, skills: list })),
  education: z.array(z.object({ id: s, details: list })),
  projects: z.array(z.object({ id: s, include: z.boolean(), description: s, bullets: list, technologies: list })),
  certificationIds: list,
  customSections: z.array(
    z.object({ id: s, include: z.boolean(), items: z.array(z.object({ id: s, include: z.boolean(), bullets: list })) }),
  ),
  sectionOrder: z.array(z.enum(SECTION_KINDS)),
  notes: list,
});
export type TailorOut = z.infer<typeof tailorOut>;

export const auditOut = z.object({
  issues: z.array(
    z.object({
      location: s,
      text: s,
      type: z.enum(["unverified_metric", "unsupported_skill", "unsupported_claim"]),
      severity: z.enum(["high", "medium", "low"]),
      reason: s,
      fix: s,
    }),
  ),
});
export type AuditOut = z.infer<typeof auditOut>;

export const coverOut = z.object({
  recipientName: s,
  recipientTitle: s,
  subject: s,
  greeting: s,
  paragraphs: list,
  closing: s,
});
export type CoverOut = z.infer<typeof coverOut>;

export const rewriteOut = z.object({ options: list });

const weight = z.enum(["400", "500", "600", "700", "800"]);

export const designOut = z.object({
  name: s,
  description: s,
  pageSize: z.enum(["A4", "Letter"]),
  marginMm: z.number(),
  layout: z.enum(LAYOUT_TYPES),
  sidebarWidthPercent: z.number(),
  sidebarBlocks: z.array(z.enum(SIDEBAR_BLOCKS)),
  colors: z.object({ text: s, muted: s, accent: s, heading: s, rule: s, pageBg: s, sidebarBg: s, sidebarText: s, headerBg: s, headerText: s }),
  headingFont: z.enum(FONT_IDS),
  bodyFont: z.enum(FONT_IDS),
  baseSizePt: z.number(),
  lineHeight: z.number(),
  header: z.object({
    align: z.enum(["left", "center", "right"]),
    style: z.enum(HEADER_STYLES),
    nameSizePt: z.number(),
    nameWeight: weight,
    nameCase: z.enum(["normal", "upper"]),
    nameLetterSpacingEm: z.number(),
    nameColor: z.enum(["heading", "accent"]),
    headlineStyle: z.enum(["normal", "accent", "upper", "italic"]),
    contactLayout: z.enum(["inline", "stacked", "two-column"]),
    contactSeparator: z.enum(["pipe", "dot", "bullet", "dash", "space"]),
    contactIcons: z.boolean(),
    photo: z.enum(["none", "circle", "rounded", "square"]),
  }),
  sectionHeading: z.object({
    case: z.enum(["upper", "title"]),
    sizePt: z.number(),
    weight,
    letterSpacingEm: z.number(),
    color: z.enum(["accent", "heading", "text"]),
    decoration: z.enum(HEADING_DECORATIONS),
    align: z.enum(["left", "center"]),
  }),
  entry: z.object({
    order: z.enum(["title-first", "company-first"]),
    datePosition: z.enum(DATE_POSITIONS),
    titleWeight: weight,
    titleColor: z.enum(["text", "heading", "accent"]),
    companyStyle: z.enum(["normal", "italic", "bold", "accent"]),
    bullet: z.enum(BULLET_STYLES),
  }),
  skills: z.object({ style: z.enum(SKILL_STYLES), separator: z.enum(["comma", "dot", "pipe"]) }),
  sectionSpacingPt: z.number(),
  itemSpacingPt: z.number(),
  sectionOrder: z.array(z.enum(SECTION_KINDS)),
  sectionTitles: z.array(z.object({ section: z.enum(SECTION_KINDS), title: s })),
  observations: list,
});
export type DesignOut = z.infer<typeof designOut>;
