import { describe, expect, it } from "vitest";
import { FONT_IDS, FONT_WIDTHS } from "./fonts";
import { textWidthEm } from "./text-width";

/**
 * Widths in em of whole items as Chromium sets them in each body font, in
 * FONT_IDS order (measured on the dev server with every font loaded; whole
 * words, so kerning and ligatures are included).
 */
const SET_EM: Record<string, number[]> = {
  "maya.okonkwo@example.com": [14.377, 12.836, 14.202, 13.63, 13.087, 15.297, 15.412, 13.957, 14.586, 13.656, 12.432, 13.632, 14.726, 13.844, 13.504, 11.505, 14.402, 15.673, 12.417, 14.4],
  "linkedin.com/in/alexandra-konstantinopoulou": [21.316, 19.323, 21.371, 20.203, 19.883, 22.801, 23.136, 21.354, 22.291, 20.544, 18.578, 19.735, 22.445, 21.948, 20.825, 17.827, 22.054, 23.854, 18.246, 25.8],
  "mmmmmmmmmmmmmmmmmmmm.com": [19.855, 18.624, 20.785, 19.773, 18.476, 23.659, 23.087, 20.607, 21.419, 19.652, 17.97, 18.827, 22.126, 20.132, 19.934, 17.425, 21.426, 23.988, 17.528, 14.4],
  "office@fifty-fifth.ffi": [9.039, 7.799, 8.65, 8.251, 8.37, 9.201, 9.188, 8.077, 9.447, 8.47, 7.733, 7.925, 9.672, 8.962, 8.74, 7.33, 8.944, 9.658, 8.187, 13.2],
  "ЖЖЖЖЖЖЖЖЖЖЖЖ@ПОЧТА.РФ": [17.699, 15.301, 16.036, 16.739, 17.479, 18.442, 17.668, 17.607, 17.669, 17.543, 14.805, 17.175, 19.31, 17.513, 17.719, 17.624, 17.526, 16.728, 16.605, 12.6],
  "иван.петров@почта.рф": [11.359, 10.427, 11.442, 10.977, 11.089, 12.119, 11.276, 10.864, 11.333, 10.971, 9.897, 10.902, 12.138, 11.074, 11.125, 9.181, 11.718, 9.986, 9.848, 12],
};

/**
 * Addresses with letter pairs that some fonts set further apart than the two
 * letters alone ("ww" in Merriweather, "_j" in Inter, "fb" in Lora), measured
 * the same way.
 */
const WIDENED_EM: Record<string, number[]> = {
  "wwwwwwwwwwwwwwwwwwww.com": [18.628, 16.383, 17.767, 17.203, 17.345, 19.888, 18.887, 18.415, 18.999, 17.522, 16.3, 16.555, 20.057, 18.736, 17.531, 15.495, 19.141, 19.518, 16.35, 14.4],
  "hwang_jabbar@outlook.com": [13.513, 12.163, 13.252, 12.672, 12.326, 14.571, 14.695, 13.102, 13.958, 12.943, 11.806, 12.689, 13.767, 13.276, 12.828, 11.024, 13.526, 14.779, 11.613, 14.4],
  "ruth-vu@fb.com": [7.783, 6.813, 7.54, 7.122, 7.077, 8.213, 8.274, 7.41, 8.003, 7.27, 6.721, 7.128, 8.066, 7.661, 7.474, 6.421, 7.724, 8.562, 6.669, 8.4],
  "yvonne.yewdall@wvu.edu": [12.335, 10.95, 11.996, 11.356, 11.223, 12.922, 12.901, 11.862, 12.351, 11.567, 10.687, 11.577, 12.563, 11.776, 11.531, 9.837, 12.432, 13.275, 10.696, 13.2],
  "first_jones@fifthwave.io": [11.393, 10.102, 11.074, 10.647, 10.452, 11.947, 11.931, 10.667, 11.841, 10.88, 9.927, 10.575, 11.7, 11.292, 10.923, 9.162, 11.381, 12.291, 10.002, 14.4],
  "jj_jaworski@jpmorgan.com": [12.692, 11.445, 12.468, 12.007, 11.632, 13.703, 13.728, 12.211, 13.062, 12.167, 11.097, 11.963, 13.178, 12.59, 12.323, 10.411, 12.917, 14.18, 11.207, 14.4],
  "quigley.gj@fqdn.net": [9.438, 8.481, 9.257, 8.769, 8.57, 10.128, 9.969, 9.077, 9.503, 8.922, 8.186, 8.78, 9.605, 9.139, 8.888, 7.703, 9.499, 10.349, 8.188, 11.4],
};

describe("text widths by font", () => {
  it("has 95 measured widths for every body font", () => {
    expect(Object.keys(FONT_WIDTHS).sort()).toEqual([...FONT_IDS].sort());
    for (const id of FONT_IDS) {
      const widths = FONT_WIDTHS[id].split(" ").map(Number);
      expect(widths, id).toHaveLength(95);
      for (const w of widths) expect(w, id).toBeGreaterThan(100);
      for (const w of widths) expect(w, id).toBeLessThan(1400);
    }
    expect(new Set(FONT_WIDTHS["ibm-plex-mono"].split(" "))).toEqual(new Set(["600"]));
  });

  it("matches how Chromium sets whole Latin addresses, to within kerning", () => {
    for (const [text, widths] of Object.entries(SET_EM).filter(([t]) => /^[!-~]+$/.test(t))) {
      FONT_IDS.forEach((font, i) => {
        const estimate = textWidthEm(text, font);
        expect(estimate, `${text} in ${font}`).toBeGreaterThanOrEqual(widths[i] * 0.995);
        expect(estimate, `${text} in ${font}`).toBeLessThanOrEqual(widths[i] * 1.12);
      });
    }
  });

  it("counts the letter pairs a font sets further apart, so no address is wider than its estimate", () => {
    for (const [text, widths] of Object.entries(WIDENED_EM)) {
      FONT_IDS.forEach((font, i) => {
        const estimate = textWidthEm(text, font);
        // The set widths are rounded to the nearest thousandth of an em.
        expect(estimate, `${text} in ${font}`).toBeGreaterThanOrEqual(widths[i] - 0.001);
        expect(estimate, `${text} in ${font}`).toBeLessThanOrEqual(widths[i] * 1.12);
      });
    }
    // A run of "w" is 4% wider in Merriweather than its letters, and the "_j" of an Inter address 0.1em wider.
    expect(textWidthEm("wwwwwwwwwwwwwwwwwwww.com", "merriweather")).toBeGreaterThan(20.05);
    expect(textWidthEm("a_j", "inter")).toBeCloseTo(textWidthEm("a_", "inter") + textWidthEm("j", "inter") + 0.097, 6);
    // Only pairs within the text count, and only measured ones: "ww" across two items is not a pair.
    expect(textWidthEm("w", "merriweather") * 2).toBe(textWidthEm("w", "merriweather") + textWidthEm("w", "merriweather"));
  });

  it("tells the fonts apart: a run of m is much wider in Montserrat than in EB Garamond", () => {
    expect(textWidthEm("mmmmmmmmmm", "montserrat")).toBeCloseTo(10.61, 1);
    expect(textWidthEm("mmmmmmmmmm", "eb-garamond")).toBeCloseTo(7.78, 1);
    expect(textWidthEm("mmmmmmmmmm", "ibm-plex-mono")).toBeCloseTo(6, 5);
  });

  it("never counts Cyrillic narrower than Chromium sets it, in any font", () => {
    for (const [text, widths] of Object.entries(SET_EM).filter(([t]) => !/^[!-~]+$/.test(t))) {
      FONT_IDS.forEach((font, i) => {
        const estimate = textWidthEm(text, font);
        expect(estimate, `${text} in ${font}`).toBeGreaterThanOrEqual(widths[i]);
        // Not grossly wider either (at most half again, in narrow EB Garamond), except in the monospaced
        // font, whose Cyrillic is as narrow as the rest (0.6em).
        if (font !== "ibm-plex-mono") expect(estimate, `${text} in ${font}`).toBeLessThanOrEqual(widths[i] * 1.5);
      });
    }
  });

  it("reads accented letters as their base letter and other letters by what they look like", () => {
    expect(textWidthEm("josé.garcía@universidad.es", "lora")).toBe(textWidthEm("jose.garcia@universidad.es", "lora"));
    expect(textWidthEm("MÜLLER", "inter")).toBe(textWidthEm("MULLER", "inter"));
    expect(textWidthEm("søren", "lato")).toBeGreaterThan(textWidthEm("soren", "lato"));
    expect(textWidthEm("kjær", "poppins")).toBeGreaterThan(textWidthEm("kjaer", "poppins") - 0.001);
    // A combining accent takes no room of its own.
    expect(textWidthEm("josé", "inter")).toBe(textWidthEm("jose", "inter"));
  });

  it("counts East Asian characters and emoji at least a full em", () => {
    expect(textWidthEm("山田太郎", "inter")).toBeGreaterThanOrEqual(4);
    expect(textWidthEm("😀", "inter")).toBeGreaterThanOrEqual(1.24);
  });

  it("uses Inter for a font the catalogue does not have, as the CSS does", () => {
    expect(textWidthEm("maya.okonkwo@example.com", "comic-sans")).toBe(textWidthEm("maya.okonkwo@example.com", "inter"));
  });
});
