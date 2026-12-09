// @vitest-environment jsdom
import { act, cleanup, render, waitFor } from "@testing-library/react";
import { StrictMode, useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PRESET_DESIGNS } from "@/lib/design/presets";
import { usePrintDocument, type PrintJob } from "./PagedDocument";
import { Unit } from "./units";

/*
 * Printing from the browser's own menu (or a print shortcut that was not
 * caught) instead of Export > PDF: the hook is told which document is shown
 * and puts it in place of the page while the browser prints.
 */

const design = PRESET_DESIGNS[0];
const job = (text: string, title = text): PrintJob => ({ title, design, node: <article className="cv-doc">{text}</article> });

let api: ReturnType<typeof usePrintDocument> | null = null;
let shown: PrintJob | null = null;
function Host({ withCurrent = true }: { withCurrent?: boolean }) {
  const printer = usePrintDocument(withCurrent ? { current: () => shown } : undefined);
  useEffect(() => {
    api = printer;
  });
  return <>{printer.portal}</>;
}

const printRoot = () => document.body.querySelector(":scope > .cv-print-root");
const pageStyles = () => document.head.querySelectorAll("style[data-cv-print]");
const browserPrint = () => act(() => void window.dispatchEvent(new Event("beforeprint")));
const printEnds = () => act(() => void window.dispatchEvent(new Event("afterprint")));

let printSpy: ReturnType<typeof vi.fn>;
beforeEach(() => {
  api = null;
  shown = job("Live CV", "Maya-CV");
  document.title = "Applicable";
  printSpy = vi.fn();
  window.print = printSpy as unknown as typeof window.print;
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("printing from the browser's menu", () => {
  it("puts the shown document in place of the page before the browser lays it out, and removes it afterwards", async () => {
    render(<Host />);
    // No awaiting: the browser lays the page out for print as soon as beforeprint returns.
    window.dispatchEvent(new Event("beforeprint"));
    expect(printRoot()?.textContent).toContain("Live CV");
    expect(pageStyles()).toHaveLength(1);
    expect(pageStyles()[0].textContent).toContain("size: 210mm 297mm");
    expect(document.title).toBe("Maya-CV");
    // The browser's dialog is already open: no second one.
    await act(() => new Promise((r) => setTimeout(r, 600)));
    expect(printSpy).not.toHaveBeenCalled();
    expect(printRoot()).not.toBeNull();

    printEnds();
    expect(printRoot()).toBeNull();
    expect(pageStyles()).toHaveLength(0);
    expect(document.title).toBe("Applicable");
    expect(api!.printing).toBe(false);
  });

  it("leaves its own print alone: Export > PDF's copy is the one printed", async () => {
    // A real browser fires beforeprint from inside print().
    printSpy.mockImplementation(() => window.dispatchEvent(new Event("beforeprint")));
    render(<Host />);
    act(() => api!.print(job("Exported CV", "Exported-title")));
    await waitFor(() => expect(printSpy).toHaveBeenCalledTimes(1));
    expect(printRoot()?.textContent).toContain("Exported CV");
    expect(printRoot()?.textContent).not.toContain("Live CV");
    expect(pageStyles()).toHaveLength(1);
    expect(document.title).toBe("Exported-title");
    printEnds();
    expect(printRoot()).toBeNull();
    expect(document.title).toBe("Applicable");
  });

  it("prints the latest document each time, even after a print that never reported back", () => {
    render(<Host />);
    browserPrint();
    expect(printRoot()?.textContent).toContain("Live CV");
    // No afterprint. The user edits, or switches to the letter, and prints again.
    shown = job("Cover letter", "Maya-Letter");
    browserPrint();
    expect(printRoot()?.textContent).toContain("Cover letter");
    expect(printRoot()?.textContent).not.toContain("Live CV");
    expect(pageStyles()).toHaveLength(1);
    expect(document.title).toBe("Maya-Letter");
    printEnds();
    expect(printRoot()).toBeNull();
    expect(pageStyles()).toHaveLength(0);
    expect(document.title).toBe("Applicable");
  });

  it("then prints through Export > PDF as usual", async () => {
    render(<Host />);
    browserPrint();
    printEnds();
    act(() => api!.print(job("Exported CV")));
    await waitFor(() => expect(printSpy).toHaveBeenCalledTimes(1));
    expect(printRoot()?.textContent).toContain("Exported CV");
  });

  it("lets the page print as it is when there is no document to print, or nobody said which", () => {
    shown = null;
    render(<Host />);
    browserPrint();
    expect(printRoot()).toBeNull();
    cleanup();
    shown = job("Live CV");
    render(<Host withCurrent={false} />);
    browserPrint();
    expect(printRoot()).toBeNull();
    expect(pageStyles()).toHaveLength(0);
  });

  it("cleans up when the page goes away mid-print", () => {
    const view = render(<Host />);
    browserPrint();
    view.unmount();
    expect(printRoot()).toBeNull();
    expect(pageStyles()).toHaveLength(0);
    expect(document.title).toBe("Applicable");
  });

  it("works under StrictMode, where effects are run twice", () => {
    render(
      <StrictMode>
        <Host />
      </StrictMode>,
    );
    browserPrint();
    expect(printRoot()?.textContent).toContain("Live CV");
    expect(pageStyles()).toHaveLength(1);
    expect(document.title).toBe("Maya-CV");
    printEnds();
    expect(printRoot()).toBeNull();
    expect(pageStyles()).toHaveLength(0);
    expect(document.title).toBe("Applicable");
  });

  it("works out the page breaks before beforeprint returns", () => {
    // jsdom does no layout: lay the document out by hand (as in PagedDocument.test.tsx).
    const zero = { top: 0, bottom: 0, left: 0, right: 0, width: 0, height: 0, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
    const boxes: Record<string, { top: number; height: number }> = { a: { top: 60, height: 500 }, b: { top: 570, height: 450 }, c: { top: 1030, height: 100 } };
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(function (this: HTMLElement) {
      return this.classList.contains("cv-doc") ? 794 : 0;
    });
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      if (this.classList.contains("cv-doc")) return { ...zero, width: 794, height: 1200, bottom: 1200, right: 794 };
      const box = boxes[this.dataset.cvUnit ?? ""];
      return box ? { ...zero, top: box.top, bottom: box.top + box.height, height: box.height, width: 600, right: 600 } : zero;
    });
    shown = {
      title: "Long CV",
      design,
      node: (
        <article className="cv-doc">
          <div data-cv-col="main">
            <Unit id="a">A</Unit>
            <Unit id="b">B</Unit>
            <Unit id="c">C</Unit>
          </div>
        </article>
      ),
    };
    render(<Host />);
    window.dispatchEvent(new Event("beforeprint"));
    // Block C is in the measuring copy (never pushed) and the printed copy, where it starts page 2.
    const blocks = [...(printRoot()?.querySelectorAll("[data-cv-unit=c]") ?? [])];
    expect(blocks.map((el) => el.hasAttribute("data-cv-push"))).toEqual([false, true]);
    expect((printRoot()?.querySelector("[style*='--cv-pages']") as HTMLElement | null)?.style.getPropertyValue("--cv-pages")).toBe("2");
  });
});
