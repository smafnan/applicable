import type { HTMLAttributes } from "react";
import { cn } from "@/lib/utils";

/**
 * A shimmering placeholder. Size it with classes: `<Skeleton className="h-4 w-40" />`.
 * Put `aria-busy` and a visually hidden "Loading…" on the region that contains skeletons.
 */
export function Skeleton({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div aria-hidden="true" className={cn("shimmer-fill animate-shimmer rounded-lg", className)} {...props} />;
}

export interface SkeletonTextProps {
  lines?: number;
  className?: string;
}

const LINE_WIDTHS = ["w-full", "w-11/12", "w-4/5", "w-full", "w-3/4"];

/** A paragraph-shaped placeholder; the last line is shorter. */
export function SkeletonText({ lines = 3, className }: SkeletonTextProps) {
  return (
    <div aria-hidden="true" className={cn("space-y-2.5", className)}>
      {Array.from({ length: lines }, (_, index) => (
        <Skeleton key={index} className={cn("h-3.5", index === lines - 1 ? "w-3/5" : LINE_WIDTHS[index % LINE_WIDTHS.length])} />
      ))}
    </div>
  );
}
