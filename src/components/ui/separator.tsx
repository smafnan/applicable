import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export interface SeparatorProps {
  orientation?: "horizontal" | "vertical";
  /** Text centred on a horizontal rule, e.g. "or". */
  label?: ReactNode;
  className?: string;
}

/** A hairline divider. Decorative: it is hidden from assistive tech. */
export function Separator({ orientation = "horizontal", label, className }: SeparatorProps) {
  if (orientation === "vertical") {
    return <span aria-hidden="true" className={cn("inline-block w-px self-stretch bg-line", className)} />;
  }
  if (label) {
    return (
      <div className={cn("flex items-center gap-3 text-xs font-semibold tracking-wide text-ink-muted uppercase", className)}>
        <span aria-hidden="true" className="h-px flex-1 bg-line" />
        <span>{label}</span>
        <span aria-hidden="true" className="h-px flex-1 bg-line" />
      </div>
    );
  }
  return <div aria-hidden="true" className={cn("h-px w-full bg-line", className)} />;
}
