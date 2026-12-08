/**
 * Catalogue of fonts a CV design may use. All are self-hosted (@fontsource)
 * so previews and PDFs look identical everywhere and no request leaves the app.
 *
 * `docx` is the family written into Word exports: a font that is installed on
 * virtually every machine and parses cleanly in applicant tracking systems.
 */

export const FONT_IDS = [
  // sans-serif
  "inter",
  "source-sans-3",
  "open-sans",
  "roboto",
  "lato",
  "montserrat",
  "poppins",
  "raleway",
  "work-sans",
  "ibm-plex-sans",
  "carlito", // metric-compatible with Calibri
  "arimo", // metric-compatible with Arial / Helvetica
  // serif
  "merriweather",
  "lora",
  "playfair-display",
  "eb-garamond",
  "source-serif-4",
  "libre-baskerville",
  "tinos", // metric-compatible with Times New Roman
  // monospace
  "ibm-plex-mono",
] as const;

export type FontId = (typeof FONT_IDS)[number];

export interface FontDef {
  id: FontId;
  label: string;
  category: "sans" | "serif" | "mono";
  /** CSS font-family value (first family is the @fontsource family name). */
  css: string;
  /** Family used in DOCX exports. */
  docx: string;
  /** What it resembles — helps map a sample CV's font onto the catalogue. */
  resembles: string;
}

const SANS_FALLBACK = `"Helvetica Neue", Helvetica, Arial, sans-serif`;
const SERIF_FALLBACK = `Georgia, "Times New Roman", Times, serif`;
const MONO_FALLBACK = `"SFMono-Regular", Menlo, Consolas, monospace`;

export const FONTS: Record<FontId, FontDef> = {
  inter: { id: "inter", label: "Inter", category: "sans", css: `"Inter Variable", ${SANS_FALLBACK}`, docx: "Arial", resembles: "Inter, SF Pro, Helvetica Neue, Segoe UI, system UI fonts" },
  "source-sans-3": { id: "source-sans-3", label: "Source Sans", category: "sans", css: `"Source Sans 3 Variable", ${SANS_FALLBACK}`, docx: "Calibri", resembles: "Source Sans, Myriad, Frutiger" },
  "open-sans": { id: "open-sans", label: "Open Sans", category: "sans", css: `"Open Sans Variable", ${SANS_FALLBACK}`, docx: "Verdana", resembles: "Open Sans, Verdana, Tahoma, Noto Sans" },
  roboto: { id: "roboto", label: "Roboto", category: "sans", css: `"Roboto Variable", ${SANS_FALLBACK}`, docx: "Arial", resembles: "Roboto, Google Sans" },
  lato: { id: "lato", label: "Lato", category: "sans", css: `"Lato", ${SANS_FALLBACK}`, docx: "Calibri", resembles: "Lato, Gill Sans, Trebuchet" },
  montserrat: { id: "montserrat", label: "Montserrat", category: "sans", css: `"Montserrat Variable", ${SANS_FALLBACK}`, docx: "Century Gothic", resembles: "Montserrat, Gotham, Proxima Nova, Century Gothic, Avenir" },
  poppins: { id: "poppins", label: "Poppins", category: "sans", css: `"Poppins", ${SANS_FALLBACK}`, docx: "Century Gothic", resembles: "Poppins, Futura, geometric sans" },
  raleway: { id: "raleway", label: "Raleway", category: "sans", css: `"Raleway Variable", ${SANS_FALLBACK}`, docx: "Century Gothic", resembles: "Raleway, thin elegant geometric sans" },
  "work-sans": { id: "work-sans", label: "Work Sans", category: "sans", css: `"Work Sans Variable", ${SANS_FALLBACK}`, docx: "Arial", resembles: "Work Sans, Franklin Gothic, grotesque sans" },
  "ibm-plex-sans": { id: "ibm-plex-sans", label: "IBM Plex Sans", category: "sans", css: `"IBM Plex Sans", ${SANS_FALLBACK}`, docx: "Arial", resembles: "IBM Plex Sans, technical sans" },
  carlito: { id: "carlito", label: "Carlito (Calibri-style)", category: "sans", css: `"Carlito", Calibri, ${SANS_FALLBACK}`, docx: "Calibri", resembles: "Calibri, Candara, Corbel" },
  arimo: { id: "arimo", label: "Arimo (Arial-style)", category: "sans", css: `"Arimo", Arial, ${SANS_FALLBACK}`, docx: "Arial", resembles: "Arial, Helvetica, Liberation Sans" },
  merriweather: { id: "merriweather", label: "Merriweather", category: "serif", css: `"Merriweather Variable", ${SERIF_FALLBACK}`, docx: "Georgia", resembles: "Merriweather, Georgia, sturdy screen serif" },
  lora: { id: "lora", label: "Lora", category: "serif", css: `"Lora Variable", ${SERIF_FALLBACK}`, docx: "Georgia", resembles: "Lora, Georgia, calligraphic serif" },
  "playfair-display": { id: "playfair-display", label: "Playfair Display", category: "serif", css: `"Playfair Display Variable", ${SERIF_FALLBACK}`, docx: "Georgia", resembles: "Playfair, Didot, Bodoni, high-contrast display serif" },
  "eb-garamond": { id: "eb-garamond", label: "EB Garamond", category: "serif", css: `"EB Garamond Variable", Garamond, ${SERIF_FALLBACK}`, docx: "Garamond", resembles: "Garamond, Cormorant, classic book serif" },
  "source-serif-4": { id: "source-serif-4", label: "Source Serif", category: "serif", css: `"Source Serif 4 Variable", ${SERIF_FALLBACK}`, docx: "Cambria", resembles: "Source Serif, Cambria, Charter" },
  "libre-baskerville": { id: "libre-baskerville", label: "Libre Baskerville", category: "serif", css: `"Libre Baskerville", Baskerville, ${SERIF_FALLBACK}`, docx: "Book Antiqua", resembles: "Baskerville, Palatino, Book Antiqua" },
  tinos: { id: "tinos", label: "Tinos (Times-style)", category: "serif", css: `"Tinos", "Times New Roman", ${SERIF_FALLBACK}`, docx: "Times New Roman", resembles: "Times New Roman, Liberation Serif, CMU/LaTeX serif" },
  "ibm-plex-mono": { id: "ibm-plex-mono", label: "IBM Plex Mono", category: "mono", css: `"IBM Plex Mono", ${MONO_FALLBACK}`, docx: "Consolas", resembles: "monospace, Courier, Consolas, code fonts" },
};

export const FONT_LIST: FontDef[] = FONT_IDS.map((id) => FONTS[id]);

export function fontCss(id: FontId | string): string {
  return (FONTS as Record<string, FontDef>)[id]?.css ?? FONTS.inter.css;
}

export function isFontId(v: unknown): v is FontId {
  return typeof v === "string" && (FONT_IDS as readonly string[]).includes(v);
}
