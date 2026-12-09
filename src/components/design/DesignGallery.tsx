"use client";

import type { ReactNode } from "react";
import { Check, ShieldCheck } from "lucide-react";
import { PageThumbnail } from "@/components/document/PagedDocument";
import type { DesignSpec } from "@/lib/design/spec";
import { cn } from "@/lib/utils";

const SAFETY: Record<DesignSpec["ats"]["safety"], { label: string; className: string }> = {
  high: { label: "ATS-safe", className: "text-matched-ink" },
  medium: { label: "ATS-friendly", className: "text-close-ink" },
  low: { label: "Design-led", className: "text-attention-ink" },
};

export function AtsSafety({ design }: { design: DesignSpec }) {
  const s = SAFETY[design.ats.safety];
  return (
    <span className={cn("inline-flex items-center gap-1 text-[0.6875rem] font-bold", s.className)}>
      <ShieldCheck aria-hidden="true" className="size-3.5" />
      {s.label}
    </span>
  );
}

export interface DesignGalleryProps {
  designs: DesignSpec[];
  selectedId?: string;
  onSelect: (design: DesignSpec) => void;
  /** Renders the document shown in each thumbnail. */
  renderDoc: (design: DesignSpec) => ReactNode;
  thumbWidth?: number;
  /** Extra controls under a card (e.g. Edit / Delete). */
  cardActions?: (design: DesignSpec) => ReactNode;
  className?: string;
}

/** A grid of live page thumbnails, one per design. */
export function DesignGallery({ designs, selectedId, onSelect, renderDoc, thumbWidth = 168, cardActions, className }: DesignGalleryProps) {
  return (
    <ul className={cn("grid gap-x-4 gap-y-6", className)} style={{ gridTemplateColumns: `repeat(auto-fill, minmax(${thumbWidth}px, 1fr))` }}>
      {designs.map((design) => {
        const selected = design.id === selectedId;
        return (
          <li key={design.id} className="flex flex-col items-center gap-2">
            <button
              type="button"
              onClick={() => onSelect(design)}
              aria-pressed={selected}
              aria-label={`${design.name} design`}
              className={cn(
                "relative rounded-[0.5rem] outline-offset-4 transition-transform hover:-translate-y-0.5",
                selected ? "ring-[3px] ring-accent ring-offset-2 ring-offset-canvas" : "ring-1 ring-line",
              )}
            >
              <PageThumbnail design={design} width={thumbWidth} className="overflow-hidden rounded-[0.5rem]">
                {renderDoc(design)}
              </PageThumbnail>
              {selected ? (
                <span className="absolute -top-2 -right-2 grid size-6 place-items-center rounded-full bg-accent text-white shadow-card">
                  <Check aria-hidden="true" className="size-3.5" strokeWidth={3} />
                </span>
              ) : null}
            </button>
            <div className="w-full text-center">
              <p className="truncate text-[0.8125rem] font-bold text-ink">{design.name}</p>
              <AtsSafety design={design} />
            </div>
            {cardActions?.(design)}
          </li>
        );
      })}
    </ul>
  );
}
