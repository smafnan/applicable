"use client";

import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { DesignSpec } from "@/lib/design/spec";
import { PAGE_MM, PX_PER_MM } from "@/lib/design/vars";
import { computePagination, samePagination, type Pagination } from "./paginate";
import { PushContext } from "./units";

const NONE: Pagination = { pushes: {}, pages: 1 };
const NO_PUSHES: Record<string, number> = {};

function pageMetrics(design: DesignSpec) {
  const mm = PAGE_MM[design.page.size];
  return { width: mm.width * PX_PER_MM, height: mm.height * PX_PER_MM, margin: design.page.margin * PX_PER_MM };
}

/** Lays the document out off-screen without pushes and works out the page breaks. */
function usePagination(design: DesignSpec, children: ReactNode) {
  const measureRef = useRef<HTMLDivElement>(null);
  const [pagination, setPagination] = useState<Pagination>(NONE);
  const [fontTick, setFontTick] = useState(0);
  const { height, margin } = pageMetrics(design);

  useEffect(() => {
    const fonts = typeof document !== "undefined" ? document.fonts : undefined;
    if (!fonts) return;
    let live = true;
    const bump = () => live && setFontTick((n) => n + 1);
    fonts.ready.then(bump).catch(() => {});
    fonts.addEventListener?.("loadingdone", bump);
    return () => {
      live = false;
      fonts.removeEventListener?.("loadingdone", bump);
    };
  }, []);

  // Runs after every render: the measured copy never has pushes, so the result
  // is stable and state only changes when the layout really did.
  // eslint-disable-next-line react-hooks/exhaustive-deps -- deliberate: measure after every render, guarded by samePagination
  useLayoutEffect(() => {
    const doc = measureRef.current?.querySelector<HTMLElement>(".cv-doc");
    // Not laid out (a hidden panel, or the print medium, where the measuring
    // copy is display:none): every box reads as zero, so keep the last breaks.
    if (!doc || doc.offsetWidth === 0) return;
    const next = computePagination(doc, height, margin);
    setPagination((prev) => (samePagination(prev, next) ? prev : next));
  });

  const measure = (
    <div ref={measureRef} className="cv-measure" aria-hidden="true" data-font-tick={fontTick}>
      <PushContext.Provider value={NO_PUSHES}>{children}</PushContext.Provider>
    </div>
  );
  return { pagination, measure };
}

export interface PagedDocumentProps {
  design: DesignSpec;
  /** A ResumeDocument or CoverLetterDocument element. */
  children: ReactNode;
  /** Largest zoom; the pages shrink to fit narrower containers. Default 1. */
  maxScale?: number;
  className?: string;
  onPageCount?: (pages: number) => void;
}

/** The document as separate, correctly broken pages, scaled to the available width. */
export function PagedDocument({ design, children, maxScale = 1, className, onPageCount }: PagedDocumentProps) {
  const { width, height } = pageMetrics(design);
  const { pagination, measure } = usePagination(design, children);
  const hostRef = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState<number | null>(null);

  useLayoutEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const fit = () => {
      const available = host.clientWidth;
      if (available > 0) setScale(Math.min(maxScale, available / width));
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(host);
    return () => ro.disconnect();
  }, [width, maxScale]);

  useEffect(() => {
    onPageCount?.(pagination.pages);
  }, [pagination.pages, onPageCount]);

  const s = scale ?? 0.5;
  return (
    <div ref={hostRef} className={className} style={{ position: "relative", width: "100%" }}>
      {measure}
      <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 16, visibility: scale === null ? "hidden" : "visible" }}>
        {Array.from({ length: pagination.pages }, (_, i) => (
          <div key={i} className="cv-page" style={{ width: width * s, height: height * s }} aria-hidden={i > 0 ? true : undefined}>
            <div className="cv-page-scale" style={{ width, height, transform: `scale(${s})` }}>
              <div style={{ transform: `translateY(${-i * height}px)`, "--cv-pages": pagination.pages } as CSSProperties}>
                <PushContext.Provider value={pagination.pushes}>{children}</PushContext.Provider>
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

/** A fixed-width picture of the first page, without page-break work. For galleries. */
export function PageThumbnail({ design, children, width, className }: { design: DesignSpec; children: ReactNode; width: number; className?: string }) {
  const page = pageMetrics(design);
  const s = width / page.width;
  return (
    <div className={`cv-page ${className ?? ""}`} style={{ width, height: page.height * s }} aria-hidden="true">
      <div className="cv-page-scale" style={{ width: page.width, height: page.height, transform: `scale(${s})` }}>
        <PushContext.Provider value={NO_PUSHES}>{children}</PushContext.Provider>
      </div>
    </div>
  );
}

export interface PrintJob {
  /** Becomes the suggested file name in "Save as PDF". */
  title: string;
  design: DesignSpec;
  node: ReactNode;
}

/**
 * Opens the browser's print dialog for the mounted print sheet. Returns the
 * clean-up, which also runs by itself when printing ends: on `afterprint`;
 * on the page getting focus, a tap or a key press back (some mobile browsers
 * return from print() at once and never fire afterprint); or after two
 * minutes at the latest.
 */
function openPrintDialog(job: PrintJob, onDone: () => void): () => void {
  const mm = PAGE_MM[job.design.page.size];
  const style = document.createElement("style");
  style.setAttribute("data-cv-print", "");
  style.textContent = `@page { size: ${mm.width}mm ${mm.height}mm; margin: 0; }`;
  document.head.appendChild(style);
  const previousTitle = document.title;
  document.title = job.title;
  const BACK = ["focus", "pointerdown", "keydown"] as const;
  const timers: ReturnType<typeof setTimeout>[] = [];
  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    timers.forEach(clearTimeout);
    window.removeEventListener("afterprint", cleanup);
    for (const type of BACK) window.removeEventListener(type, cleanup, true);
    document.title = previousTitle;
    style.remove();
    onDone();
  };
  window.addEventListener("afterprint", cleanup);
  // Not straight away: the dialog may still be opening.
  timers.push(setTimeout(() => BACK.forEach((type) => window.addEventListener(type, cleanup, true)), 1000));
  timers.push(setTimeout(cleanup, 120_000));
  window.print();
  return cleanup;
}

type KeyedJob = PrintJob & { key: number };

/** Memoised: re-rendering the app around it must not re-measure it mid-print. */
const PrintSheet = memo(function PrintSheet({ job, onDone }: { job: KeyedJob; onDone: (key: number) => void }) {
  const { pagination, measure } = usePagination(job.design, job.node);
  const started = useRef(false);
  const close = useRef<(() => void) | null>(null);

  // Print once the page breaks have stopped changing (fonts loaded, layout stable).
  useEffect(() => {
    if (started.current) return;
    let live = true;
    const timer = setTimeout(() => {
      const ready = document.fonts ? document.fonts.ready : Promise.resolve();
      ready.then(() =>
        requestAnimationFrame(() =>
          requestAnimationFrame(() => {
            if (!live || started.current) return;
            started.current = true;
            close.current = openPrintDialog(job, () => onDone(job.key));
          }),
        ),
      );
    }, 250);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [pagination, job, onDone]);

  // Replaced by a newer print, or the page using it went away.
  useEffect(() => () => close.current?.(), []);

  return (
    <>
      {measure}
      <div style={{ "--cv-pages": pagination.pages } as CSSProperties}>
        <PushContext.Provider value={pagination.pushes}>{job.node}</PushContext.Provider>
      </div>
    </>
  );
});

/**
 * Printing through the browser gives a real-text, selectable PDF.
 * `print(job)` mounts the document at the top of <body>, hides the app for
 * the print medium and opens the print dialog. Render `portal` once. The
 * document is unmounted again when printing ends, so a later Ctrl+P never
 * prints an old copy.
 */
export function usePrintDocument(): { print: (job: PrintJob) => void; portal: ReactNode; printing: boolean } {
  const [job, setJob] = useState<KeyedJob | null>(null);
  const counter = useRef(0);

  const print = useCallback((next: PrintJob) => {
    counter.current += 1;
    setJob({ ...next, key: counter.current });
  }, []);
  // Only ends the print it belongs to, never a newer one.
  const finish = useCallback((key: number) => setJob((current) => (current?.key === key ? null : current)), []);

  const portal = job
    ? createPortal(
        <div className="cv-print-root">
          <PrintSheet key={job.key} job={job} onDone={finish} />
        </div>,
        document.body,
      )
    : null;
  return { print, portal, printing: job !== null };
}
