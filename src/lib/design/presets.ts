/** The built-in CV designs. Samples the user uploads become extra designs next to these. */
import { normalizeDesignSpec, type DesignSpec } from "./spec";

type Preset = Record<string, unknown> & { id: string; name: string; description: string };

const SAFE = { safety: "high", notes: ["Single column, standard headings and real text: safe for every ATS."] };
const SIDEBAR = {
  safety: "medium",
  notes: ["Two-column layout: text is exported in reading order, but a few older ATS parsers can still mix columns. Use the Word export for strict application forms."],
};

const presets: Preset[] = [
  {
    id: "classic",
    name: "Classic",
    description: "Centred serif header and ruled headings. The conservative choice for law, finance and academia.",
    page: { margin: 18 },
    colors: { text: "#1a1a1a", muted: "#4b4b4b", accent: "#1a1a1a", heading: "#000000", rule: "#1a1a1a" },
    fonts: { heading: "eb-garamond", body: "eb-garamond", baseSize: 11, lineHeight: 1.32 },
    header: { align: "center", style: "plain", nameSize: 26, nameWeight: 600, nameCase: "upper", nameLetterSpacing: 0.08, headlineStyle: "italic", contactSeparator: "pipe" },
    sectionHeading: { case: "upper", size: 11.5, weight: 700, letterSpacing: 0.08, color: "heading", decoration: "rule-below" },
    entry: { datePosition: "right", titleWeight: 700, companyStyle: "italic", bullet: "disc" },
    skills: { style: "grouped", separator: "comma" },
    spacing: { section: 12, item: 7 },
    ats: SAFE,
  },
  {
    id: "modern",
    name: "Modern",
    description: "Clean sans-serif with a cobalt accent. Works for almost any role.",
    page: { margin: 16 },
    colors: { text: "#1f2937", muted: "#5b6472", accent: "#2447c8", heading: "#111827", rule: "#d5dae3" },
    fonts: { heading: "inter", body: "inter", baseSize: 10, lineHeight: 1.42 },
    header: { align: "left", style: "plain", nameSize: 27, nameWeight: 700, headlineStyle: "accent", contactSeparator: "dot" },
    sectionHeading: { case: "upper", size: 10, weight: 700, letterSpacing: 0.1, color: "accent", decoration: "side-rule" },
    entry: { datePosition: "right", titleWeight: 600, companyStyle: "normal", bullet: "disc" },
    skills: { style: "grouped", separator: "comma" },
    spacing: { section: 14, item: 8 },
    ats: SAFE,
  },
  {
    id: "executive",
    name: "Executive",
    description: "A navy header band with serif headings. Senior, composed and formal.",
    page: { margin: 17 },
    colors: { text: "#22262e", muted: "#59606c", accent: "#1d3557", heading: "#1d3557", rule: "#c9d1dc", headerBg: "#1d3557", headerText: "#ffffff" },
    fonts: { heading: "source-serif-4", body: "source-sans-3", baseSize: 10.5, lineHeight: 1.4 },
    header: { align: "left", style: "band", nameSize: 28, nameWeight: 600, headlineStyle: "upper", contactSeparator: "pipe" },
    sectionHeading: { case: "title", size: 13.5, weight: 600, letterSpacing: 0, color: "heading", decoration: "rule-below" },
    entry: { datePosition: "right", titleWeight: 700, companyStyle: "normal", bullet: "square" },
    skills: { style: "grouped", separator: "comma" },
    spacing: { section: 14, item: 8 },
    ats: SAFE,
  },
  {
    id: "compact",
    name: "Compact",
    description: "Tight spacing that fits a long career on one or two pages without looking crowded.",
    page: { margin: 12 },
    colors: { text: "#1c1f24", muted: "#555b66", accent: "#0f5f6e", heading: "#101317", rule: "#cfd5dc" },
    fonts: { heading: "ibm-plex-sans", body: "ibm-plex-sans", baseSize: 9.5, lineHeight: 1.33 },
    header: { align: "left", style: "split", nameSize: 22, nameWeight: 700, headlineStyle: "accent", contactLayout: "stacked" },
    sectionHeading: { case: "upper", size: 9.5, weight: 700, letterSpacing: 0.08, color: "heading", decoration: "rule-above" },
    entry: { datePosition: "inline", titleWeight: 700, companyStyle: "normal", bullet: "dash" },
    skills: { style: "inline", separator: "dot" },
    spacing: { section: 9, item: 5 },
    ats: SAFE,
  },
  {
    id: "minimal",
    name: "Minimal",
    description: "Generous white space, dates in a quiet left column, no lines at all.",
    page: { margin: 20 },
    colors: { text: "#2a2a2a", muted: "#777777", accent: "#2a2a2a", heading: "#111111", rule: "#e3e3e3" },
    fonts: { heading: "work-sans", body: "work-sans", baseSize: 9.8, lineHeight: 1.5 },
    header: { align: "left", style: "plain", nameSize: 30, nameWeight: 500, headlineStyle: "normal", contactSeparator: "space" },
    sectionHeading: { case: "upper", size: 8.8, weight: 600, letterSpacing: 0.2, color: "text", decoration: "none" },
    entry: { datePosition: "left-column", titleWeight: 600, companyStyle: "normal", bullet: "dash" },
    skills: { style: "grouped", separator: "comma" },
    spacing: { section: 18, item: 10 },
    ats: SAFE,
  },
  {
    id: "elegant",
    name: "Elegant",
    description: "High-contrast display serif with a burgundy accent. Refined, for client-facing and creative leadership roles.",
    page: { margin: 18 },
    colors: { text: "#2b2526", muted: "#6b6163", accent: "#7a1f3d", heading: "#2b2526", rule: "#d9cfd1" },
    fonts: { heading: "playfair-display", body: "lora", baseSize: 10, lineHeight: 1.45 },
    header: { align: "center", style: "underline", nameSize: 30, nameWeight: 600, nameLetterSpacing: 0.02, headlineStyle: "upper", contactSeparator: "bullet" },
    sectionHeading: { case: "title", size: 13, weight: 600, letterSpacing: 0.01, color: "accent", decoration: "none", align: "center" },
    entry: { datePosition: "right", titleWeight: 700, companyStyle: "italic", bullet: "disc" },
    skills: { style: "inline", separator: "dot" },
    spacing: { section: 15, item: 8 },
    ats: SAFE,
  },
  {
    id: "technical",
    name: "Technical",
    description: "Structured and scannable, with barred headings and skills in columns. Built for engineering and data roles.",
    page: { margin: 15 },
    colors: { text: "#1e2429", muted: "#56606b", accent: "#0b7a53", heading: "#12171b", rule: "#d0d7dd" },
    fonts: { heading: "roboto", body: "roboto", baseSize: 9.8, lineHeight: 1.4 },
    header: { align: "left", style: "plain", nameSize: 25, nameWeight: 700, headlineStyle: "accent", contactSeparator: "pipe", contactIcons: true },
    sectionHeading: { case: "upper", size: 10, weight: 700, letterSpacing: 0.06, color: "heading", decoration: "left-bar" },
    entry: { order: "title-first", datePosition: "right", titleWeight: 700, companyStyle: "accent", bullet: "chevron" },
    skills: { style: "columns", separator: "comma" },
    spacing: { section: 13, item: 7 },
    ats: SAFE,
  },
  {
    id: "slate",
    name: "Slate sidebar",
    description: "A dark sidebar holds contact details and skills; experience takes the wide column.",
    page: { margin: 14 },
    layout: { type: "sidebar-left", sidebarWidth: 32, sidebarBlocks: ["contact", "skills", "languages", "certifications"] },
    colors: { text: "#262b33", muted: "#5d6672", accent: "#2f6fed", heading: "#161a20", rule: "#d6dbe2", sidebarBg: "#222a35", sidebarText: "#f1f4f8" },
    fonts: { heading: "montserrat", body: "open-sans", baseSize: 9.6, lineHeight: 1.42 },
    header: { align: "left", style: "plain", nameSize: 26, nameWeight: 700, headlineStyle: "accent", contactLayout: "stacked", contactIcons: true },
    sectionHeading: { case: "upper", size: 10, weight: 700, letterSpacing: 0.1, color: "heading", decoration: "underline" },
    entry: { datePosition: "right", titleWeight: 700, companyStyle: "normal", bullet: "disc" },
    skills: { style: "list", separator: "comma" },
    spacing: { section: 14, item: 8 },
    ats: SIDEBAR,
  },
  {
    id: "sage",
    name: "Sage sidebar",
    description: "A soft tinted column on the right for skills and education. Calm and friendly.",
    page: { margin: 15 },
    layout: { type: "sidebar-right", sidebarWidth: 31, sidebarBlocks: ["contact", "skills", "education", "languages", "certifications"] },
    colors: { text: "#27302b", muted: "#5d6a62", accent: "#2f6b55", heading: "#18201c", rule: "#cfd9d3", sidebarBg: "#eaf1ec", sidebarText: "#27302b" },
    fonts: { heading: "raleway", body: "lato", baseSize: 10, lineHeight: 1.42 },
    header: { align: "left", style: "plain", nameSize: 28, nameWeight: 700, nameColor: "accent", headlineStyle: "normal", contactLayout: "stacked" },
    sectionHeading: { case: "upper", size: 10, weight: 700, letterSpacing: 0.12, color: "accent", decoration: "rule-below" },
    entry: { datePosition: "below", titleWeight: 700, companyStyle: "normal", bullet: "disc" },
    skills: { style: "pills", separator: "comma" },
    spacing: { section: 14, item: 8 },
    ats: SIDEBAR,
  },
  {
    id: "studio",
    name: "Studio",
    description: "A bold colour band, rounded type and skill tags. For design, marketing and product roles.",
    page: { margin: 16 },
    colors: { text: "#26222e", muted: "#635d6e", accent: "#5b35d5", heading: "#1b1723", rule: "#ddd8e8", headerBg: "#5b35d5", headerText: "#ffffff" },
    fonts: { heading: "poppins", body: "inter", baseSize: 9.8, lineHeight: 1.45 },
    header: { align: "left", style: "band", nameSize: 30, nameWeight: 700, headlineStyle: "normal", contactSeparator: "dot" },
    sectionHeading: { case: "title", size: 12.5, weight: 600, letterSpacing: 0, color: "accent", decoration: "none" },
    entry: { order: "title-first", datePosition: "right", titleWeight: 600, companyStyle: "normal", bullet: "chevron" },
    skills: { style: "pills", separator: "comma" },
    spacing: { section: 15, item: 9 },
    ats: { safety: "high", notes: ["Single column with real text: safe for ATS. The colour band prints best on a colour printer."] },
  },
];

export const PRESET_DESIGNS: DesignSpec[] = presets.map((p) => normalizeDesignSpec({ ...p, source: "preset" }));
export const DEFAULT_DESIGN_ID = "modern";

/** The design to render with: a preset or one of the user's own, falling back to the default. */
export function resolveDesign(id: string | null | undefined, custom: DesignSpec[] = [], pageSize?: DesignSpec["page"]["size"]): DesignSpec {
  const found = custom.find((d) => d.id === id) ?? PRESET_DESIGNS.find((d) => d.id === id) ?? PRESET_DESIGNS.find((d) => d.id === DEFAULT_DESIGN_ID)!;
  return pageSize && found.page.size !== pageSize ? { ...found, page: { ...found.page, size: pageSize } } : found;
}

export function isPresetId(id: string): boolean {
  return PRESET_DESIGNS.some((d) => d.id === id);
}
