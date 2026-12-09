import { describe, expect, it } from "vitest";
import { FONT_IDS, type FontId } from "@/lib/design/fonts";
import { PRESET_DESIGNS } from "@/lib/design/presets";
import type { DesignSpec } from "@/lib/design/spec";
import { PAGE_MM } from "@/lib/design/vars";
import { contactFit } from "./parts";
import { sideContactLine, sideFitChars } from "./ResumeDocument";

/** contactFit as it was before wide letters were measured: one average-width character per character. */
function byCount(text: string, fitChars: number): { fontSize: string; whiteSpace?: string } | undefined {
  if (text.length <= fitChars || /\s/.test(text)) return undefined;
  const scale = fitChars / text.length;
  return scale >= 0.72 ? { fontSize: `${scale.toFixed(3)}em`, whiteSpace: "nowrap" } : { fontSize: "0.72em" };
}

const em = (fit: { fontSize?: string | number } | undefined) => (fit?.fontSize === undefined ? 1 : Number.parseFloat(String(fit.fontSize)));

/** The sidebar widths of the Slate and Sage designs at default and at large text, in characters (see sideFitChars). */
const SIDEBARS = [17, 19, 21, 22, 23, 26, 30];

describe("contact items of wide letters in a narrow sidebar", () => {
  it("lets a run of wide capitals wrap at the smallest size instead of setting it on one line past the sidebar", () => {
    // Set at 0.958em on one line by its character count, this ran 37-60 px past the Slate and Sage sidebars.
    for (const fitChars of [21, 22, 23]) expect(contactFit("MWMWMWMWMWMWMWMWMWMW.com", fitChars)).toEqual({ fontSize: "0.72em" });
  });

  it("sets an address in capitals smaller than its character count suggests", () => {
    const fit = contactFit("MAYA.OKONKWO@EXAMPLE.COM", 23);
    expect(fit?.whiteSpace).toBe("nowrap");
    expect(em(fit)).toBeLessThan(0.76);
    expect(em(fit)).toBeGreaterThanOrEqual(0.72);
  });

  it("shrinks a short address of wide letters that fits by count but not by width", () => {
    // 19 characters for 23 places: it used to be left alone and broke across two lines.
    expect(byCount("MOMENTUM-WEALTH.COM", 23)).toBeUndefined();
    const fit = contactFit("MOMENTUM-WEALTH.COM", 23);
    expect(fit?.whiteSpace).toBe("nowrap");
    expect(em(fit)).toBeLessThan(0.95);
  });

  it("counts lower-case m and w as wide", () => {
    expect(em(contactFit("mmmmmmmmmmmmmmmmmmmm.com", 30))).toBeLessThan(em(byCount("mmmmmmmmmmmmmmmmmmmm.com", 30)) - 0.1);
    expect(em(contactFit("wwwwwwwwwwwwwwwwwwww.com", 26))).toBeLessThan(em(byCount("wwwwwwwwwwwwwwwwwwww.com", 26)) - 0.1);
  });

  it("reads accented letters as their base letter and East Asian characters as a full em", () => {
    expect(contactFit("josé.garcía@universidad.es", 22)).toEqual(contactFit("jose.garcia@universidad.es", 22));
    expect(em(contactFit("山田太郎やまだたろう@example.jp", 23))).toBeLessThan(em(byCount("山田太郎やまだたろう@example.jp", 23)));
  });
});

describe("ordinary contact items keep their size", () => {
  const ORDINARY = [
    "maya.okonkwo@example.com",
    "william.mcmurrow@momentum.com",
    "william.mcmurrow-wainwright@momentum.com",
    "linkedin.com/in/maya-okonkwo-4b2a1b",
    "github.com/mayaokonkwo-analytics",
    "momentum-wealth-management.com",
    "portfolio.mayaokonkwo.design",
    "alexandra.konstantinopoulou@gmail.com",
    "j.smith@company.co.uk",
    "jonathan.doe1987@outlook.com",
    "behance.net/mayaokonkwo",
    "stackoverflow.com/users/123456/maya",
    "maria.gonzalez@universidad.edu",
    "mohammed.alhashimi@email.com",
    "+447700900123",
    "linkedin.com/in/alexandra-konstantinopoulou-4b2a1b123",
    "linkedin.com/in/MayaOkonkwo",
    "swimwear-warehouse.com",
    "mwangi.wambui@gmail.com",
  ];

  it("sets ordinary addresses exactly as before, in every sidebar width", () => {
    for (const text of ORDINARY) for (const fitChars of SIDEBARS) expect(contactFit(text, fitChars), `${text} @ ${fitChars}`).toEqual(byCount(text, fitChars));
  });

  it("sets an address with several wide letters at most 0.02em smaller", () => {
    for (const fitChars of SIDEBARS) {
      const before = em(byCount("medium.com/@mayaokonkwo", fitChars));
      const after = em(contactFit("medium.com/@mayaokonkwo", fitChars));
      expect(after).toBeLessThanOrEqual(before);
      expect(before - after).toBeLessThanOrEqual(0.0201);
    }
  });

  it("never sets an item larger than before", () => {
    const chars = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789.-_@/+%&~é";
    let seed = 7;
    const next = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
    for (let i = 0; i < 2000; i++) {
      const text = Array.from({ length: 8 + Math.floor(next() * 40) }, () => chars[Math.floor(next() * chars.length)]).join("");
      const fitChars = SIDEBARS[i % SIDEBARS.length];
      expect(em(contactFit(text, fitChars)), text).toBeLessThanOrEqual(em(byCount(text, fitChars)));
    }
  });

  it("leaves items with spaces, and lists without a width, alone", () => {
    expect(contactFit("Flat 4, 12 Long Street Name, London", 20)).toBeUndefined();
    expect(contactFit("MWMWMWMWMWMWMWMWMWMW.com", undefined)).toBeUndefined();
  });
});

/* ------------------------------------------------------------------ */
/* Follow-up 15: sized by the body font's own letter widths             */
/* ------------------------------------------------------------------ */

/**
 * Widths in em of whole items as Chromium sets them in each body font, in
 * FONT_IDS order: measured on the dev server once every font had loaded
 * (document.fonts.ready), each item in a <span> at 1000px with the font's CSS
 * stack, weight 400. Independent of FONT_WIDTHS: whole words, with kerning.
 */
const SET_EM: Record<string, number[]> = {
  "mmmmmmmmmmmmmmmmmmmm.com": [19.855, 18.624, 20.785, 19.773, 18.476, 23.659, 23.087, 20.607, 21.419, 19.652, 17.970, 18.827, 22.126, 20.132, 19.934, 17.425, 21.426, 23.988, 17.528, 14.400],
  "ЖЖЖЖЖЖЖЖЖЖЖЖ@ПОЧТА.РФ": [17.699, 15.301, 16.036, 16.739, 17.479, 18.442, 17.668, 17.607, 17.669, 17.543, 14.805, 17.175, 19.310, 17.513, 17.719, 17.624, 17.526, 16.728, 16.605, 12.600],
  "maya.okonkwo@example.com": [14.377, 12.836, 14.202, 13.630, 13.087, 15.297, 15.412, 13.957, 14.586, 13.656, 12.432, 13.632, 14.726, 13.844, 13.504, 11.505, 14.402, 15.673, 12.417, 14.400],
  "linkedin.com/in/alexandra-konstantinopoulou": [21.316, 19.323, 21.371, 20.203, 19.883, 22.801, 23.136, 21.354, 22.291, 20.544, 18.578, 19.735, 22.445, 21.948, 20.825, 17.827, 22.054, 23.854, 18.246, 25.800],
  "иван.петров@почта.рф": [11.359, 10.427, 11.442, 10.977, 11.089, 12.119, 11.276, 10.864, 11.333, 10.971, 9.897, 10.902, 12.138, 11.074, 11.125, 9.181, 11.718, 9.986, 9.848, 12.000],
  "office@fifty-fifth.ffi": [9.039, 7.799, 8.650, 8.251, 8.370, 9.201, 9.188, 8.077, 9.447, 8.470, 7.733, 7.925, 9.672, 8.962, 8.740, 7.330, 8.944, 9.658, 8.187, 13.200],
};

const PT_MM = 25.4 / 72;

/** The sidebar designs, as shipped and as the item found them (text size 8.5, margins 9), and at the ends of every range. */
function sidebarDesigns(): DesignSpec[] {
  const out: DesignSpec[] = [];
  for (const preset of PRESET_DESIGNS.filter((d) => d.layout.type !== "single")) {
    for (const [baseSize, margin] of [[preset.fonts.baseSize, preset.page.margin], [8.5, 9], [8.5, 8], [12.5, 8], [12.5, 28], [10, 16]]) {
      for (const sidebarWidth of [preset.layout.sidebarWidth, 22, 42]) {
        for (const contactIcons of [true, false]) {
          for (const size of ["A4", "Letter"] as const) {
            const d = structuredClone(preset);
            d.fonts.baseSize = baseSize;
            d.page.margin = margin;
            d.page.size = size;
            d.layout.sidebarWidth = sidebarWidth;
            d.header.contactIcons = contactIcons;
            out.push(d);
          }
        }
      }
    }
  }
  return out;
}

/**
 * How far, in mm, an item set as contactFit says runs past the sidebar's
 * content box, by its width as Chromium sets it. An item without nowrap
 * wraps inside the box (the sidebar allows breaks anywhere), so it never does.
 */
function pastContentBox(design: DesignSpec, text: string, setEm: number): number {
  const fit = contactFit(text, sideFitChars(design), sideContactLine(design));
  if (fit?.whiteSpace !== "nowrap") return -Infinity;
  const fontMm = design.fonts.baseSize * 0.95 * PT_MM * em(fit);
  const content = (PAGE_MM[design.page.size].width * design.layout.sidebarWidth) / 100 - 2 * design.page.margin * 0.7;
  const icon = design.header.contactIcons ? 0.95 * fontMm + 3.5 * PT_MM : 0;
  return icon + setEm * fontMm - content;
}

describe("contact items sized by the body font (follow-up 15)", () => {
  it("keeps the items the review found running past the sidebar inside its content box", () => {
    const cases: Array<[string, FontId[]]> = [
      ["mmmmmmmmmmmmmmmmmmmm.com", ["montserrat", "poppins", "libre-baskerville"]],
      ["ЖЖЖЖЖЖЖЖЖЖЖЖ@ПОЧТА.РФ", ["merriweather"]],
      ["maya.okonkwo@example.com", ["open-sans"]],
    ];
    for (const [text, fonts] of cases) {
      for (const font of fonts) {
        for (const d of sidebarDesigns()) {
          d.fonts.body = font;
          const past = pastContentBox(d, text, SET_EM[text][FONT_IDS.indexOf(font)]);
          expect(past, `${text} in ${font}, ${d.name} ${d.fonts.baseSize}pt, margin ${d.page.margin}, sidebar ${d.layout.sidebarWidth}%`).toBeLessThanOrEqual(0);
        }
      }
    }
  });

  it("keeps every measured item inside the content box in every body font and sidebar", () => {
    for (const [text, widths] of Object.entries(SET_EM)) {
      FONT_IDS.forEach((font, i) => {
        for (const d of sidebarDesigns()) {
          d.fonts.body = font;
          expect(pastContentBox(d, text, widths[i]), `${text} in ${font}, ${d.name} ${d.fonts.baseSize}pt`).toBeLessThanOrEqual(0);
        }
      });
    }
  });

  it("never sets an item larger than the estimate by character count did", () => {
    const chars = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789.-_@/+%&~éЖжΩ山";
    let seed = 11;
    const next = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
    const designs = sidebarDesigns();
    for (let i = 0; i < 3000; i++) {
      const text = Array.from({ length: 6 + Math.floor(next() * 40) }, () => chars[Math.floor(next() * chars.length)]).join("");
      const d = designs[i % designs.length];
      d.fonts.body = FONT_IDS[i % FONT_IDS.length];
      const fitChars = sideFitChars(d);
      expect(em(contactFit(text, fitChars, sideContactLine(d))), text).toBeLessThanOrEqual(em(contactFit(text, fitChars)));
    }
  });

  it("sets an address the same as before where it already fitted", () => {
    // The Sage design (Lato): "maya.okonkwo@example.com" was 8 px clear of the edge at 0.958em.
    const sage = PRESET_DESIGNS.find((d) => d.id === "sage")!;
    expect(contactFit("maya.okonkwo@example.com", sideFitChars(sage), sideContactLine(sage))).toEqual(contactFit("maya.okonkwo@example.com", sideFitChars(sage)));
    // Wherever an address sat inside the content box at the size the count gave it, with 2% to spare, that
    // size stays. Closer to the edge, kerning (up to 1% in Raleway) and the room kept for it may set it up to 2% smaller.
    let fitted = 0;
    for (const [text, widths] of Object.entries(SET_EM).filter(([t]) => /^[!-~]+$/.test(t))) {
      FONT_IDS.forEach((font, i) => {
        for (const d of sidebarDesigns()) {
          d.fonts.body = font;
          const before = contactFit(text, sideFitChars(d));
          if (before && before.whiteSpace !== "nowrap") continue; // wrapped at the smallest size
          const fontMm = d.fonts.baseSize * 0.95 * PT_MM * em(before);
          const content = (PAGE_MM[d.page.size].width * d.layout.sidebarWidth) / 100 - 2 * d.page.margin * 0.7;
          const icon = d.header.contactIcons ? 0.95 * fontMm + 3.5 * PT_MM : 0;
          const used = (icon + widths[i] * fontMm) / content;
          if (used > 1) continue;
          fitted++;
          const after = contactFit(text, sideFitChars(d), sideContactLine(d));
          const where = `${text} in ${font}, ${d.name} ${d.fonts.baseSize}pt, margin ${d.page.margin}, sidebar ${d.layout.sidebarWidth}%`;
          if (used <= 0.98) expect(after, where).toEqual(before);
          else expect(em(after), where).toBeGreaterThanOrEqual(em(before) * 0.98);
        }
      });
    }
    expect(fitted).toBeGreaterThan(1000);
  });

  it("sets an address in Cyrillic at most a little smaller than before", () => {
    // Fonts without Cyrillic show it in the reader's system font, so it is weighed by the widest letters measured in any font.
    for (const font of FONT_IDS) {
      for (const d of sidebarDesigns()) {
        d.fonts.body = font;
        const before = em(contactFit("иван.петров@почта.рф", sideFitChars(d)));
        const after = em(contactFit("иван.петров@почта.рф", sideFitChars(d), sideContactLine(d)));
        if (after < 0.721) continue; // wraps at the smallest size either way
        expect(after, `${font}, ${d.name} ${d.fonts.baseSize}pt, margin ${d.page.margin}, sidebar ${d.layout.sidebarWidth}%`).toBeGreaterThanOrEqual(before * 0.96);
      }
    }
  });

  it("leaves items with spaces, and lists without a width, alone", () => {
    const slate = PRESET_DESIGNS.find((d) => d.id === "slate")!;
    expect(contactFit("Flat 4, 12 Long Street Name, London", sideFitChars(slate), sideContactLine(slate))).toBeUndefined();
    expect(contactFit("MWMWMWMWMWMWMWMWMWMW.com", undefined, sideContactLine(slate))).toBeUndefined();
  });
});
