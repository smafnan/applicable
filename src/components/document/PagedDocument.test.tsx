// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, cleanup, render, waitFor } from "@testing-library/react";
import { useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PRESET_DESIGNS } from "@/lib/design/presets";
import { PagedDocument, usePrintDocument, type PrintJob } from "./PagedDocument";
import { Unit } from "./units";

const design = PRESET_DESIGNS[0];
const job = (text: string, title = text): PrintJob => ({ title, design, node: <article className="cv-doc">{text}</article> });

let api: ReturnType<typeof usePrintDocument> | null = null;
function Host() {
  const printer = usePrintDocument();
  useEffect(() => {
    api = printer;
  });
  return <>{printer.portal}</>;
}

const printRoot = () => document.body.querySelector(":scope > .cv-print-root");
const pageStyle = () => document.head.querySelector("style[data-cv-print]");

let printSpy: ReturnType<typeof vi.fn>;
beforeEach(() => {
  api = null;
  document.title = "Applicable";
  printSpy = vi.fn();
  window.print = printSpy as unknown as typeof window.print;
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("print path", () => {
  it("mounts the document, opens the print dialog once and removes everything after printing", async () => {
    render(<Host />);
    act(() => api!.print(job("First CV", "Maya-CV")));
    expect(printRoot()).not.toBeNull();
    await waitFor(() => expect(printSpy).toHaveBeenCalledTimes(1));
    expect(printRoot()?.textContent).toContain("First CV");
    expect(pageStyle()?.textContent).toContain("size: 210mm 297mm");
    expect(document.title).toBe("Maya-CV");
    expect(api!.printing).toBe(true);

    act(() => {
      window.dispatchEvent(new Event("afterprint"));
    });
    // A later Ctrl+P must not find the old document.
    expect(printRoot()).toBeNull();
    expect(pageStyle()).toBeNull();
    expect(document.title).toBe("Applicable");
    expect(api!.printing).toBe(false);
  });

  it("prints twice in a row, each time with the document asked for", async () => {
    render(<Host />);
    act(() => api!.print(job("Version one")));
    await waitFor(() => expect(printSpy).toHaveBeenCalledTimes(1));
    act(() => {
      window.dispatchEvent(new Event("afterprint"));
    });
    expect(printRoot()).toBeNull();

    act(() => api!.print(job("Version two, after a fix")));
    await waitFor(() => expect(printSpy).toHaveBeenCalledTimes(2));
    expect(printRoot()?.textContent).toContain("Version two, after a fix");
    expect(printRoot()?.textContent).not.toContain("Version one");
    expect(document.head.querySelectorAll("style[data-cv-print]")).toHaveLength(1);
    act(() => {
      window.dispatchEvent(new Event("afterprint"));
    });
    expect(printRoot()).toBeNull();
    expect(document.head.querySelectorAll("style[data-cv-print]")).toHaveLength(0);
  });

  it("a print that never reported back does not cancel the next one", async () => {
    render(<Host />);
    act(() => api!.print(job("Letter", "Letter-title")));
    await waitFor(() => expect(printSpy).toHaveBeenCalledTimes(1));
    // No afterprint (some mobile browsers). The user exports again.
    act(() => api!.print(job("CV", "CV-title")));
    expect(document.title).toBe("Applicable");
    expect(pageStyle()).toBeNull();
    await waitFor(() => expect(printSpy).toHaveBeenCalledTimes(2));
    expect(printRoot()?.textContent).toContain("CV");
    expect(printRoot()?.textContent).not.toContain("Letter");
    expect(document.title).toBe("CV-title");
    act(() => {
      window.dispatchEvent(new Event("afterprint"));
    });
    expect(printRoot()).toBeNull();
    expect(document.title).toBe("Applicable");
  });

  it("cleans up without afterprint once the page gets focus back", async () => {
    render(<Host />);
    act(() => api!.print(job("CV")));
    await waitFor(() => expect(printSpy).toHaveBeenCalledTimes(1));
    // Focus right after print() returns is ignored: the dialog may still be opening.
    act(() => {
      window.dispatchEvent(new Event("focus"));
    });
    expect(printRoot()).not.toBeNull();
    await act(() => new Promise((r) => setTimeout(r, 1100)));
    act(() => {
      window.dispatchEvent(new Event("focus"));
    });
    expect(printRoot()).toBeNull();
    expect(pageStyle()).toBeNull();
  });

  it("cleans up on its own when the browser never reports back", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "requestAnimationFrame"] });
    render(<Host />);
    act(() => api!.print(job("CV")));
    await act(() => vi.advanceTimersByTimeAsync(500));
    expect(printSpy).toHaveBeenCalledTimes(1);
    expect(printRoot()).not.toBeNull();
    await act(() => vi.advanceTimersByTimeAsync(121_000));
    expect(printRoot()).toBeNull();
    expect(pageStyle()).toBeNull();
  });

  it("cleans up when the page using it goes away mid-print", async () => {
    const view = render(<Host />);
    act(() => api!.print(job("CV", "CV-title")));
    await waitFor(() => expect(printSpy).toHaveBeenCalledTimes(1));
    view.unmount();
    expect(printRoot()).toBeNull();
    expect(pageStyle()).toBeNull();
    expect(document.title).toBe("Applicable");
  });
});

/** The CSS rules outside and inside `@media print`, by selector. */
function cssRules(): { screen: Map<string, string>; print: Map<string, string> } {
  const css = readFileSync(resolve(process.cwd(), "src/components/document/document.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  const at = css.indexOf("@media print");
  const printBlock = css.slice(css.indexOf("{", at) + 1, css.lastIndexOf("}"));
  const collect = (text: string) => {
    const map = new Map<string, string>();
    for (const m of text.matchAll(/([^{}]+)\{([^{}]*)\}/g)) for (const sel of m[1].split(",")) map.set(sel.trim().replace(/\s+/g, " "), (map.get(sel.trim()) ?? "") + m[2]);
    return map;
  };
  return { screen: collect(css.slice(0, at)), print: collect(printBlock) };
}

describe("print CSS", () => {
  it("lays the print copy out on screen (hidden, off-screen) so its page breaks can be measured", () => {
    const { screen } = cssRules();
    const root = screen.get(".cv-print-root") ?? "";
    expect(root).not.toMatch(/display\s*:\s*none/);
    expect(root).toMatch(/visibility\s*:\s*hidden/);
    expect(root).toMatch(/position\s*:\s*fixed/);
  });

  it("shows the print copy in print, and not the measuring copy", () => {
    const { print } = cssRules();
    expect(print.get(".cv-print-root") ?? "").toMatch(/visibility\s*:\s*visible\s*!important/);
    expect(print.get(".cv-print-root") ?? "").toMatch(/position\s*:\s*static\s*!important/);
    expect(print.get(".cv-print-root .cv-measure") ?? "").toMatch(/display\s*:\s*none/);
  });
});

/*
 * jsdom does no layout, so the test lays the document out by hand: each unit
 * gets a top and a height, and `laidOut` switches the whole thing to what a
 * display:none subtree reports (all zeros), as in the print medium.
 */
describe("page breaks", () => {
  const PAGE_H = (297 * 96) / 25.4;
  const boxes: Record<string, { top: number; height: number }> = {
    a: { top: 60, height: 500 },
    b: { top: 570, height: 450 },
    // Runs into the bottom margin and over the page boundary: must start page 2.
    c: { top: 1030, height: 100 },
  };
  let laidOut = true;
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  const zero = { top: 0, bottom: 0, left: 0, right: 0, width: 0, height: 0, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
  beforeEach(() => {
    laidOut = true;
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(function (this: HTMLElement) {
      return laidOut && this.classList.contains("cv-doc") ? 794 : 0;
    });
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      if (!laidOut) return zero;
      if (this.classList.contains("cv-doc")) return { ...zero, width: 794, height: 1200, bottom: 1200, right: 794 };
      const box = boxes[this.dataset.cvUnit ?? ""];
      return box ? { ...zero, top: box.top, bottom: box.top + box.height, height: box.height, width: 600, right: 600 } : zero;
    });
  });
  afterEach(() => vi.restoreAllMocks());

  const Doc = ({ note }: { note: string }) => (
    <article className="cv-doc" data-note={note}>
      <div data-cv-col="main">
        <Unit id="a">A</Unit>
        <Unit id="b">B</Unit>
        <Unit id="c">C</Unit>
      </div>
    </article>
  );

  it("pushes a block that straddles a page boundary to the next page", () => {
    const onPageCount = vi.fn();
    const view = render(
      <PagedDocument design={design} onPageCount={onPageCount}>
        <Doc note="1" />
      </PagedDocument>,
    );
    expect(onPageCount).toHaveBeenLastCalledWith(2);
    const pushed = view.container.querySelector<HTMLElement>(".cv-page [data-cv-unit=c]");
    expect(pushed?.hasAttribute("data-cv-push")).toBe(true);
    expect(parseFloat(pushed!.style.marginTop)).toBeCloseTo(PAGE_H + design.page.margin * (96 / 25.4) - 1030, 1);
  });

  it("keeps the page breaks when it re-renders while not laid out (print medium, hidden panel)", () => {
    const onPageCount = vi.fn();
    const view = render(
      <PagedDocument design={design} onPageCount={onPageCount}>
        <Doc note="1" />
      </PagedDocument>,
    );
    expect(onPageCount).toHaveBeenLastCalledWith(2);
    laidOut = false;
    view.rerender(
      <PagedDocument design={design} onPageCount={onPageCount}>
        <Doc note="2" />
      </PagedDocument>,
    );
    expect(onPageCount).toHaveBeenLastCalledWith(2);
    expect(view.container.querySelectorAll(".cv-page")).toHaveLength(2);
    expect(view.container.querySelector(".cv-page [data-cv-unit=c]")?.hasAttribute("data-cv-push")).toBe(true);
    expect(view.container.querySelector(".cv-page [data-cv-unit=b]")?.hasAttribute("data-cv-push")).toBe(false);
  });
});
