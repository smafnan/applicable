// @vitest-environment jsdom
import { act, cleanup, render } from "@testing-library/react";
import { Activity, useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PRESET_DESIGNS } from "@/lib/design/presets";
import { usePrintDocument, type PrintJob } from "./PagedDocument";

/*
 * Next keeps a page the user has left mounted but hidden (<Activity>), with
 * its effects cleaned up. A print copy still up at that moment (a browser
 * that never reports the end of printing) must go with it: a hidden copy
 * left in <body> blanks every later print of the page shown, and back on the
 * hidden page it would be printed stale, without its paper size.
 */

const design = PRESET_DESIGNS[0];
const job = (text: string, title = text): PrintJob => ({ title, design, node: <article className="cv-doc">{text}</article> });

let api: ReturnType<typeof usePrintDocument> | null = null;
let shown: PrintJob | null = null;
function Host() {
  const printer = usePrintDocument({ current: () => shown });
  useEffect(() => {
    api = printer;
  });
  return <>{printer.portal}</>;
}
const Page = ({ mode }: { mode: "visible" | "hidden" }) => (
  <Activity mode={mode}>
    <Host />
  </Activity>
);

const printRoot = () => document.body.querySelector(":scope > .cv-print-root");
const pageStyles = () => document.head.querySelectorAll("style[data-cv-print]");
const settle = () => act(() => new Promise((r) => setTimeout(r, 50)));

beforeEach(() => {
  api = null;
  shown = job("Live CV", "Maya-CV");
  document.title = "Applicable";
  // Like a browser whose print() returns at once and never fires afterprint.
  window.print = vi.fn() as unknown as typeof window.print;
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("a print copy when the page is hidden", () => {
  it("is removed when the page is left during a browser print that never ended", async () => {
    const view = render(<Page mode="visible" />);
    act(() => void window.dispatchEvent(new Event("beforeprint")));
    expect(printRoot()?.textContent).toContain("Live CV");

    view.rerender(<Page mode="hidden" />);
    await settle();
    expect(printRoot()).toBeNull();
    expect(pageStyles()).toHaveLength(0);
    expect(document.title).toBe("Applicable");

    // Back on the page: nothing left over, and printing works as before.
    view.rerender(<Page mode="visible" />);
    await settle();
    expect(printRoot()).toBeNull();
    expect(pageStyles()).toHaveLength(0);
    expect(document.title).toBe("Applicable");
    shown = job("Cover letter", "Maya-Letter");
    act(() => void window.dispatchEvent(new Event("beforeprint")));
    expect(printRoot()?.textContent).toContain("Cover letter");
    expect(pageStyles()).toHaveLength(1);
    act(() => void window.dispatchEvent(new Event("afterprint")));
    expect(printRoot()).toBeNull();
  });

  it("is removed when the page is left after Export > PDF, and is not printed stale back on the page", async () => {
    const view = render(<Page mode="visible" />);
    act(() => api!.print(job("Exported CV", "Exported")));
    await act(() => vi.waitFor(() => expect(window.print).toHaveBeenCalledTimes(1)));
    expect(printRoot()?.textContent).toContain("Exported CV");

    view.rerender(<Page mode="hidden" />);
    await settle();
    expect(printRoot()).toBeNull();
    expect(pageStyles()).toHaveLength(0);

    view.rerender(<Page mode="visible" />);
    await settle();
    expect(printRoot()).toBeNull();
    // The browser's menu prints the document shown now, with its paper size, not the old export.
    act(() => void window.dispatchEvent(new Event("beforeprint")));
    expect(printRoot()?.textContent).toContain("Live CV");
    expect(printRoot()?.textContent).not.toContain("Exported CV");
    expect(pageStyles()).toHaveLength(1);
    expect(document.title).toBe("Maya-CV");
    expect(window.print).toHaveBeenCalledTimes(1);
  });

  it("keeps a print going while the page stays shown", async () => {
    render(<Page mode="visible" />);
    act(() => void window.dispatchEvent(new Event("beforeprint")));
    await settle();
    expect(printRoot()?.textContent).toContain("Live CV");
    expect(api!.printing).toBe(true);
    act(() => void window.dispatchEvent(new Event("afterprint")));
    expect(printRoot()).toBeNull();
  });
});
