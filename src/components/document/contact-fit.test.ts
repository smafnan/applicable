import { describe, expect, it } from "vitest";
import { contactFit } from "./parts";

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
