/**
 * DesignSpec — a complete, parametric description of how a CV and its
 * matching cover letter look. Built-in designs are DesignSpec presets, and a
 * design learned from an uploaded sample CV is the same structure, so one
 * renderer serves both.
 *
 * Units: font sizes and spacing in pt, page margin in mm, letter-spacing in
 * em, sidebar width in % of the page width. Colours are #rrggbb.
 */
import { z } from "zod";
import { FONT_IDS, isFontId, type FontId } from "./fonts";
import { SECTION_KINDS } from "../types";

const hex = z.string().default("#000000");
const fontId = z.custom<FontId>(isFontId, "unknown font").default("inter");
const weight = z.union([z.literal(400), z.literal(500), z.literal(600), z.literal(700), z.literal(800)]);

export const LAYOUT_TYPES = ["single", "sidebar-left", "sidebar-right"] as const;
export const HEADER_STYLES = [
  "plain", // name + contact on the page background
  "band", // full-width coloured block behind the header
  "underline", // header closed by a rule
  "boxed", // header inside a thin border
  "split", // name left, contact details right
] as const;
export const HEADING_DECORATIONS = [
  "none",
  "underline", // rule only as wide as the text
  "rule-below", // full-width rule under the heading
  "rule-above",
  "rule-both",
  "left-bar", // thick accent bar left of the heading
  "band", // heading on a tinted full-width band
  "side-rule", // heading text followed by a rule filling the line
] as const;
export const DATE_POSITIONS = [
  "right", // dates right-aligned on the title line
  "below", // dates on their own line under title/company
  "left-column", // dates in a narrow left column, content to the right
  "inline", // dates appended to the company line
] as const;
export const BULLET_STYLES = ["disc", "dash", "arrow", "square", "chevron", "none"] as const;
export const SKILL_STYLES = [
  "inline", // one flowing comma/dot separated list
  "grouped", // "Group: a, b, c" one line per group
  "pills", // rounded tags
  "columns", // plain list in 2–3 columns
  "list", // one skill per line (typical in sidebars)
] as const;

/** Things that may live in a sidebar. "contact" = email/phone/location/links. */
export const SIDEBAR_BLOCKS = ["contact", ...SECTION_KINDS, "custom"] as const;
export type SidebarBlock = (typeof SIDEBAR_BLOCKS)[number];
/** What a sidebar holds when a design does not say (e.g. one learned from a one-column sample). */
export const DEFAULT_SIDEBAR_BLOCKS: readonly SidebarBlock[] = ["contact", "skills", "languages", "certifications"];

export const designSpecSchema = z.object({
  id: z.string(),
  name: z.string().default("Untitled design"),
  description: z.string().default(""),
  /** preset = built in; sample = learned from an uploaded CV; custom = user-made. */
  source: z.enum(["preset", "sample", "custom"]).default("custom"),

  page: z
    .object({
      size: z.enum(["A4", "Letter"]).default("A4"),
      /** Outer page margin in mm (10–25). */
      margin: z.number().default(16),
    })
    .default({ size: "A4", margin: 16 }),

  layout: z
    .object({
      type: z.enum(LAYOUT_TYPES).default("single"),
      /** Sidebar width in % of the page (24–40). Ignored for "single". */
      sidebarWidth: z.number().default(32),
      /** Blocks rendered in the sidebar, in order. Ignored for "single". */
      sidebarBlocks: z.array(z.enum(SIDEBAR_BLOCKS)).default([...DEFAULT_SIDEBAR_BLOCKS]),
    })
    .default({ type: "single", sidebarWidth: 32, sidebarBlocks: [...DEFAULT_SIDEBAR_BLOCKS] }),

  colors: z
    .object({
      /** Body text. */
      text: hex.default("#1f2937"),
      /** Secondary text: dates, locations. */
      muted: hex.default("#6b7280"),
      /** Accent: rules, bars, links, highlighted headings. */
      accent: hex.default("#2563eb"),
      /** Name and section headings when not accent-coloured. */
      heading: hex.default("#111827"),
      /** Hairlines and borders. */
      rule: hex.default("#d1d5db"),
      pageBg: hex.default("#ffffff"),
      sidebarBg: hex.default("#f3f4f6"),
      sidebarText: hex.default("#1f2937"),
      /** Background of a "band" header. */
      headerBg: hex.default("#111827"),
      /** Text on a "band" header. */
      headerText: hex.default("#ffffff"),
    })
    .default({
      text: "#1f2937",
      muted: "#6b7280",
      accent: "#2563eb",
      heading: "#111827",
      rule: "#d1d5db",
      pageBg: "#ffffff",
      sidebarBg: "#f3f4f6",
      sidebarText: "#1f2937",
      headerBg: "#111827",
      headerText: "#ffffff",
    }),

  fonts: z
    .object({
      heading: fontId,
      body: fontId,
      /** Body size in pt (9–12). */
      baseSize: z.number().default(10.5),
      /** Unitless body line height (1.2–1.6). */
      lineHeight: z.number().default(1.4),
    })
    .default({ heading: "inter", body: "inter", baseSize: 10.5, lineHeight: 1.4 }),

  header: z
    .object({
      align: z.enum(["left", "center", "right"]).default("left"),
      style: z.enum(HEADER_STYLES).default("plain"),
      /** Name size in pt (18–40). */
      nameSize: z.number().default(26),
      nameWeight: weight.default(700),
      nameCase: z.enum(["normal", "upper"]).default("normal"),
      /** em (0–0.3) */
      nameLetterSpacing: z.number().default(0),
      nameColor: z.enum(["heading", "accent"]).default("heading"),
      headlineStyle: z.enum(["normal", "accent", "upper", "italic"]).default("accent"),
      contactLayout: z.enum(["inline", "stacked", "two-column"]).default("inline"),
      contactSeparator: z.enum(["pipe", "dot", "bullet", "dash", "space"]).default("dot"),
      contactIcons: z.boolean().default(false),
      photo: z.enum(["none", "circle", "rounded", "square"]).default("none"),
    })
    .default({
      align: "left",
      style: "plain",
      nameSize: 26,
      nameWeight: 700,
      nameCase: "normal",
      nameLetterSpacing: 0,
      nameColor: "heading",
      headlineStyle: "accent",
      contactLayout: "inline",
      contactSeparator: "dot",
      contactIcons: false,
      photo: "none",
    }),

  sectionHeading: z
    .object({
      case: z.enum(["upper", "title"]).default("upper"),
      /** pt (9–16) */
      size: z.number().default(11),
      weight: weight.default(700),
      /** em (0–0.3) */
      letterSpacing: z.number().default(0.08),
      color: z.enum(["accent", "heading", "text"]).default("heading"),
      decoration: z.enum(HEADING_DECORATIONS).default("rule-below"),
      align: z.enum(["left", "center"]).default("left"),
    })
    .default({ case: "upper", size: 11, weight: 700, letterSpacing: 0.08, color: "heading", decoration: "rule-below", align: "left" }),

  entry: z
    .object({
      /** Which line leads an experience entry. */
      order: z.enum(["title-first", "company-first"]).default("title-first"),
      datePosition: z.enum(DATE_POSITIONS).default("right"),
      titleWeight: weight.default(700),
      titleColor: z.enum(["text", "heading", "accent"]).default("heading"),
      companyStyle: z.enum(["normal", "italic", "bold", "accent"]).default("normal"),
      bullet: z.enum(BULLET_STYLES).default("disc"),
    })
    .default({ order: "title-first", datePosition: "right", titleWeight: 700, titleColor: "heading", companyStyle: "normal", bullet: "disc" }),

  skills: z
    .object({
      style: z.enum(SKILL_STYLES).default("grouped"),
      separator: z.enum(["comma", "dot", "pipe"]).default("comma"),
    })
    .default({ style: "grouped", separator: "comma" }),

  spacing: z
    .object({
      /** Gap above each section in pt (8–24). */
      section: z.number().default(14),
      /** Gap between entries inside a section in pt (4–14). */
      item: z.number().default(8),
    })
    .default({ section: 14, item: 8 }),

  /** Content conventions carried by the design (e.g. learned from a sample). */
  content: z
    .object({
      /** Preferred order of section kinds. Empty = keep the document's order. */
      sectionOrder: z.array(z.enum(SECTION_KINDS)).default([]),
      /** Heading overrides by section kind, e.g. { summary: "Profile" }. */
      sectionTitles: z.record(z.string(), z.string()).default({}),
    })
    .default({ sectionOrder: [], sectionTitles: {} }),

  /** How reliably applicant tracking systems parse this design. */
  ats: z
    .object({
      safety: z.enum(["high", "medium", "low"]).default("high"),
      notes: z.array(z.string()).default([]),
    })
    .default({ safety: "high", notes: [] }),
});

export type DesignSpec = z.infer<typeof designSpecSchema>;

const clamp = (n: number, lo: number, hi: number, fallback: number) =>
  Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : fallback;

function cleanHex(v: string, fallback: string): string {
  const s = (v || "").trim();
  if (/^#[0-9a-fA-F]{6}$/.test(s)) return s.toLowerCase();
  if (/^#[0-9a-fA-F]{3}$/.test(s)) {
    return ("#" + s[1] + s[1] + s[2] + s[2] + s[3] + s[3]).toLowerCase();
  }
  if (/^[0-9a-fA-F]{6}$/.test(s)) return "#" + s.toLowerCase();
  return fallback;
}

/**
 * Parse anything DesignSpec-shaped (preset, saved design, AI output) into a
 * valid spec: fills defaults, clamps numbers to renderable ranges, repairs
 * colours and unknown fonts. Never throws for object input.
 */
export function normalizeDesignSpec(input: unknown): DesignSpec {
  const raw = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const withId: Record<string, unknown> = {
    ...raw,
    id: typeof raw.id === "string" && raw.id ? raw.id : "design",
  };
  // Unknown fonts fall back instead of failing the whole spec.
  const fonts = withId.fonts;
  if (fonts && typeof fonts === "object") {
    const f = fonts as Record<string, unknown>;
    withId.fonts = {
      ...f,
      heading: isFontId(f.heading) ? f.heading : "inter",
      body: isFontId(f.body) ? f.body : "inter",
    };
  }
  const parsed = designSpecSchema.safeParse(withId);
  const spec: DesignSpec = parsed.success ? parsed.data : designSpecSchema.parse({ id: withId.id });
  const d = designSpecSchema.parse({ id: "defaults" });

  spec.page.margin = clamp(spec.page.margin, 8, 28, d.page.margin);
  spec.layout.sidebarWidth = clamp(spec.layout.sidebarWidth, 22, 42, d.layout.sidebarWidth);
  spec.layout.sidebarBlocks = [...new Set(spec.layout.sidebarBlocks)];
  spec.fonts.baseSize = clamp(spec.fonts.baseSize, 8.5, 12.5, d.fonts.baseSize);
  spec.fonts.lineHeight = clamp(spec.fonts.lineHeight, 1.15, 1.7, d.fonts.lineHeight);
  spec.header.nameSize = clamp(spec.header.nameSize, 16, 42, d.header.nameSize);
  spec.header.nameLetterSpacing = clamp(spec.header.nameLetterSpacing, 0, 0.35, 0);
  spec.sectionHeading.size = clamp(spec.sectionHeading.size, 8.5, 18, d.sectionHeading.size);
  spec.sectionHeading.letterSpacing = clamp(spec.sectionHeading.letterSpacing, 0, 0.35, 0);
  spec.spacing.section = clamp(spec.spacing.section, 6, 28, d.spacing.section);
  spec.spacing.item = clamp(spec.spacing.item, 2, 16, d.spacing.item);
  spec.content.sectionOrder = [...new Set(spec.content.sectionOrder)];

  for (const key of Object.keys(spec.colors) as (keyof DesignSpec["colors"])[]) {
    spec.colors[key] = cleanHex(spec.colors[key], d.colors[key]);
  }
  return spec;
}

export { FONT_IDS };
