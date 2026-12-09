import { describe, expect, it } from "vitest";
import { computePagination } from "./paginate";

/*
 * computePagination only reads geometry, so a few objects that answer the
 * same questions as laid-out elements are enough. Units: px, page 1000 tall,
 * margin 50, so content may run from 50 to 950 on each page.
 */
const PAGE = 1000;
const MARGIN = 50;

interface Box {
  id: string;
  top: number;
  height: number;
  keep?: boolean;
}

function rect(top: number, height: number, width = 600) {
  return { top, bottom: top + height, height, left: 0, right: width, width, x: 0, y: top, toJSON: () => ({}) } as DOMRect;
}

function fakeDoc(columns: Box[][], header?: Box): HTMLElement {
  const unit = (b: Box) => ({
    dataset: { cvUnit: b.id },
    hasAttribute: (name: string) => name === "data-cv-keep" && !!b.keep,
    getBoundingClientRect: () => rect(b.top, b.height),
  });
  const cols = columns.map((boxes) => ({ querySelectorAll: () => boxes.map(unit) }));
  return {
    offsetWidth: 800,
    getBoundingClientRect: () => rect(0, 3000, 800),
    querySelectorAll: () => cols,
    querySelector: () => (header ? unit(header) : null),
  } as unknown as HTMLElement;
}

describe("computePagination", () => {
  it("leaves a document that fits on one page alone", () => {
    expect(computePagination(fakeDoc([[{ id: "a", top: 50, height: 400 }, { id: "b", top: 460, height: 400 }]]), PAGE, MARGIN)).toEqual({ pushes: {}, pages: 1 });
  });

  it("moves a block that runs into the bottom margin to the top margin of the next page", () => {
    const result = computePagination(fakeDoc([[{ id: "a", top: 50, height: 800 }, { id: "b", top: 860, height: 60 }, { id: "c", top: 930, height: 60 }]]), PAGE, MARGIN);
    expect(result.pushes).toEqual({ c: PAGE + MARGIN - 930 });
    expect(result.pages).toBe(2);
  });

  it("moves a heading together with the block it is kept with", () => {
    const result = computePagination(
      fakeDoc([[{ id: "a", top: 50, height: 820 }, { id: "h", top: 880, height: 30, keep: true }, { id: "e", top: 915, height: 60 }]]),
      PAGE,
      MARGIN,
    );
    expect(result.pushes).toEqual({ h: PAGE + MARGIN - 880 });
  });

  it("lines a block up with the top margin when a gap carried it just past the page boundary", () => {
    // "a" ends inside the content area; a wide gap puts "b" 10px into page 2, inside its top margin.
    const result = computePagination(fakeDoc([[{ id: "a", top: 50, height: 890 }, { id: "b", top: PAGE + 10, height: 100 }, { id: "c", top: PAGE + 120, height: 100 }]]), PAGE, MARGIN);
    expect(result.pushes).toEqual({ b: MARGIN - 10 });
    expect(result.pages).toBe(2);
  });

  it("leaves a block that already starts at the top margin of a later page", () => {
    const result = computePagination(fakeDoc([[{ id: "a", top: 50, height: 890 }, { id: "b", top: PAGE + MARGIN, height: 100 }]]), PAGE, MARGIN);
    expect(result.pushes).toEqual({});
  });

  it("does not push a block taller than a page", () => {
    const result = computePagination(fakeDoc([[{ id: "a", top: 50, height: 600 }, { id: "big", top: 660, height: 950 }]]), PAGE, MARGIN);
    expect(result.pushes).toEqual({});
    expect(result.pages).toBe(2);
  });

  it("works out each column on its own", () => {
    const result = computePagination(
      fakeDoc([
        [{ id: "m1", top: 50, height: 880 }, { id: "m2", top: 940, height: 40 }],
        [{ id: "s1", top: 50, height: 300 }],
      ]),
      PAGE,
      MARGIN,
    );
    expect(result.pushes).toEqual({ m2: PAGE + MARGIN - 940 });
    expect(result.pages).toBe(2);
  });
});
