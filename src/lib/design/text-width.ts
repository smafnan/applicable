/**
 * How wide a line of text is set in a catalogue font, from the widths
 * measured in Chromium (FONT_WIDTHS in fonts.ts). Used to keep contact items
 * inside a narrow sidebar, where an address must stay on one line.
 *
 * ASCII characters have their measured width in each font, and an accented
 * letter that of its base letter; letter pairs the font sets further apart
 * add their measured extra (FONT_KERNING). Other scripts come from a font of their own
 * when the body font lacks them (several catalogue fonts have no Cyrillic or
 * Greek), and which font that is depends on the reader's system, so they are
 * counted at the widest such letter measured in any catalogue font.
 */
import { FONT_KERNING, FONT_WIDTHS, isFontId, type FontId } from "./fonts";

const tables = new Map<FontId, Float64Array>();
const kerning = new Map<FontId, Map<string, number>>();

/** The catalogue font `font` is set in (Inter for one the catalogue does not have, as fontCss does). */
const fontOf = (font: string): FontId => (isFontId(font) ? font : "inter");

/** Widths in em of " " to "~" in `id`. */
function asciiWidths(id: FontId): Float64Array {
  let table = tables.get(id);
  if (!table) {
    table = Float64Array.from(FONT_WIDTHS[id].split(" "), (n) => Number(n) / 1000);
    tables.set(id, table);
  }
  return table;
}

/** The letter pairs `id` sets further apart than their letters, with the extra width in em. */
function widenedPairs(id: FontId): Map<string, number> {
  let pairs = kerning.get(id);
  if (!pairs) {
    pairs = new Map(FONT_KERNING[id].split(" ").filter(Boolean).map((p) => [p.slice(0, 2), Number(p.slice(2)) / 1000]));
    kerning.set(id, pairs);
  }
  return pairs;
}

/**
 * Latin letters with no accent to strip, as the ASCII letters they are
 * drawn like. The look-alike can be up to 0.07em narrower (an "ø" in some
 * fonts), which LOOKALIKE_EXTRA covers; "æ", "œ" and "ß" count as two letters.
 */
const LOOKALIKE: Record<string, string> = {
  Ø: "O", ø: "o", Ł: "L", ł: "l", Đ: "D", đ: "d", Ð: "D", ð: "d", Þ: "P", þ: "p", ı: "i", Ħ: "H", ħ: "h", Ŋ: "N", ŋ: "n",
  Æ: "AE", æ: "ae", Œ: "OE", œ: "oe", ß: "ss",
};
const LOOKALIKE_EXTRA = 0.07;

/**
 * Letters of other scripts, by the widest measured in any catalogue font
 * (fonts.ts, same method): Cyrillic and Greek capitals as wide as "Ж", "Ш"
 * or "Ω" reach 1.12em (Montserrat), other capitals 0.85em; small letters
 * such as "ж", "ш" or "ω" 0.97em, other small letters 0.69em.
 */
const WIDE_LETTERS = /[ЖШЩЮЫМФЪДΜΩΨΦΣжшщюымфъдμωψφ]/u;
const OTHER = { wideCapital: 1.15, capital: 0.88, wideSmall: 1, small: 0.72 };

/** East Asian wide and full-width characters: an em each (a little more in some fallback fonts). */
const FULL_WIDTH = /[ᄀ-ᅟ⺀-꓏가-힣豈-﫿︰-﹏＀-｠￠-￦\u{20000}-\u{3fffd}]/u;
/** Marks and invisible characters that take no room of their own. */
const NO_WIDTH = /[\p{M}­​-‏⁠﻿]/u;

function charWidth(c: string, ascii: Float64Array): number {
  const code = c.codePointAt(0)!;
  if (code >= 0x20 && code <= 0x7e) return ascii[code - 0x20];
  if (NO_WIDTH.test(c)) return 0;
  // An accented letter is as wide as its base letter.
  const base = c.normalize("NFD")[0];
  if (base !== c && base.length === 1 && base >= " " && base <= "~") return ascii[base.charCodeAt(0) - 0x20];
  const like = LOOKALIKE[c];
  if (like) return [...like].reduce((em, l) => em + ascii[l.charCodeAt(0) - 0x20], like.length === 1 ? LOOKALIKE_EXTRA : 0);
  if (/\p{Extended_Pictographic}/u.test(c)) return 1.25;
  if (FULL_WIDTH.test(c)) return 1.05;
  // A letter with capitals (Cyrillic, Greek, Armenian, Latin outside ASCII).
  if (/\p{L}/u.test(c) && c.toLowerCase() !== c.toUpperCase()) {
    const capital = c !== c.toLowerCase();
    if (WIDE_LETTERS.test(c)) return capital ? OTHER.wideCapital : OTHER.wideSmall;
    return capital ? OTHER.capital : OTHER.small;
  }
  // Anything else (other scripts, symbols, dashes): a full em, which few characters exceed.
  return 1;
}

/**
 * The width of `text` set on one line in `font`, in em: its letters, plus
 * the pairs the font sets further apart (FONT_KERNING). Pairs set closer are
 * not subtracted, so the text is set this wide or a little narrower.
 */
export function textWidthEm(text: string, font: FontId | string): number {
  const id = fontOf(font);
  const ascii = asciiWidths(id);
  const pairs = widenedPairs(id);
  let em = 0;
  let previous = "";
  for (const c of text) {
    em += charWidth(c, ascii) + (pairs.get(previous + c) ?? 0);
    previous = c;
  }
  return em;
}
