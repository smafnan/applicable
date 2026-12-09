/** Turns a DesignSpec into the CSS custom properties and class names the document CSS reads. */
import type { CSSProperties } from "react";
import { contrastRatio, mix } from "./color";
import { fontCss } from "./fonts";
import type { DesignSpec } from "./spec";

export const PAGE_MM = { A4: { width: 210, height: 297 }, Letter: { width: 215.9, height: 279.4 } } as const;
export const PX_PER_MM = 96 / 25.4;

const SEPARATORS = { pipe: '"|"', dot: '"\\00b7"', bullet: '"\\2022"', dash: '"\\2013"', space: '""' } as const;
const BULLETS = { disc: '"\\2022"', dash: '"\\2013"', arrow: '"\\2192"', square: '"\\25aa"', chevron: '"\\203a"', none: '""' } as const;

export function specToCssVars(spec: DesignSpec): CSSProperties {
  const c = spec.colors;
  const page = PAGE_MM[spec.page.size];
  const sideAccent = contrastRatio(c.accent, c.sidebarBg) >= 3 ? c.accent : c.sidebarText;
  const vars: Record<string, string> = {
    "--cv-text": c.text,
    "--cv-muted": c.muted,
    "--cv-accent": c.accent,
    "--cv-accent-soft": mix(c.accent, c.pageBg, 0.9),
    "--cv-heading": c.heading,
    "--cv-rule": c.rule,
    "--cv-page-bg": c.pageBg,
    "--cv-side-bg": c.sidebarBg,
    "--cv-side-text": c.sidebarText,
    "--cv-side-muted": mix(c.sidebarText, c.sidebarBg, 0.28),
    "--cv-side-rule": mix(c.sidebarText, c.sidebarBg, 0.72),
    "--cv-side-accent": sideAccent,
    "--cv-side-soft": mix(c.sidebarText, c.sidebarBg, 0.88),
    "--cv-head-bg": c.headerBg,
    "--cv-head-text": c.headerText,
    "--cv-head-muted": mix(c.headerText, c.headerBg, 0.2),
    "--cv-font-body": fontCss(spec.fonts.body),
    "--cv-font-heading": fontCss(spec.fonts.heading),
    "--cv-size": `${spec.fonts.baseSize}pt`,
    "--cv-leading": String(spec.fonts.lineHeight),
    "--cv-margin": `${spec.page.margin}mm`,
    "--cv-page-w": `${page.width}mm`,
    "--cv-page-h": `${page.height}mm`,
    "--cv-side-w": `${spec.layout.sidebarWidth}%`,
    "--cv-name-size": `${spec.header.nameSize}pt`,
    "--cv-name-weight": String(spec.header.nameWeight),
    "--cv-name-spacing": `${spec.header.nameLetterSpacing}em`,
    "--cv-h-size": `${spec.sectionHeading.size}pt`,
    "--cv-h-weight": String(spec.sectionHeading.weight),
    "--cv-h-spacing": `${spec.sectionHeading.letterSpacing}em`,
    "--cv-title-weight": String(spec.entry.titleWeight),
    "--cv-gap-section": `${spec.spacing.section}pt`,
    "--cv-gap-item": `${spec.spacing.item}pt`,
    "--cv-sep": SEPARATORS[spec.header.contactSeparator],
    "--cv-bullet": BULLETS[spec.entry.bullet],
    "--cv-skill-sep": spec.skills.separator === "dot" ? '" \\00b7 "' : spec.skills.separator === "pipe" ? '" | "' : '", "',
  };
  return vars as CSSProperties;
}

export function specClassNames(spec: DesignSpec, extra = ""): string {
  const h = spec.header;
  const s = spec.sectionHeading;
  const e = spec.entry;
  return [
    "cv-doc",
    `cv-layout-${spec.layout.type}`,
    `cv-header-${h.style}`,
    `cv-align-${h.align}`,
    h.nameCase === "upper" ? "cv-name-upper" : "",
    `cv-namecolor-${h.nameColor}`,
    `cv-headline-${h.headlineStyle}`,
    `cv-contact-${h.contactLayout}`,
    `cv-h-${s.case}`,
    `cv-h-color-${s.color}`,
    `cv-h-deco-${s.decoration}`,
    `cv-h-align-${s.align}`,
    `cv-titlecolor-${e.titleColor}`,
    `cv-company-${e.companyStyle}`,
    `cv-bullet-${e.bullet}`,
    `cv-skills-${spec.skills.style}`,
    extra,
  ]
    .filter(Boolean)
    .join(" ");
}

export function skillSeparator(spec: DesignSpec): string {
  return spec.skills.separator === "dot" ? " · " : spec.skills.separator === "pipe" ? " | " : ", ";
}
