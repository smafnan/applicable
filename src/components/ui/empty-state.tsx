import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { TONE_SOFT, type Tone } from "./tones";

export interface EmptyStateProps {
  /** A lucide icon element, e.g. `<FileText />`. */
  icon?: ReactNode;
  title: ReactNode;
  /** One or two plain sentences: what this is and what to do next. */
  children?: ReactNode;
  /** Primary next step (a `<Button>`), optionally followed by a secondary one. */
  action?: ReactNode;
  tone?: Tone;
  size?: "sm" | "md";
  /** Draw a dashed frame around the state (use on the bare canvas). */
  framed?: boolean;
  /** Heading level for the title. */
  as?: "h2" | "h3" | "h4";
  className?: string;
}

/** What to show when there is nothing to show yet — always with a next step. */
export function EmptyState({
  icon,
  title,
  children,
  action,
  tone = "neutral",
  size = "md",
  framed = false,
  as: Heading = "h2",
  className,
}: EmptyStateProps) {
  return (
    <div
      className={cn(
        "flex flex-col items-center text-center",
        size === "sm" ? "gap-3 px-4 py-8" : "gap-4 px-6 py-12 sm:py-16",
        framed && "rounded-card border border-dashed border-line-strong bg-surface/50",
        className,
      )}
    >
      {icon ? (
        <span
          aria-hidden="true"
          className={cn(
            "flex items-center justify-center rounded-card border",
            size === "sm" ? "size-11 [&_svg]:size-5" : "size-14 [&_svg]:size-6",
            TONE_SOFT[tone],
          )}
        >
          {icon}
        </span>
      ) : null}
      <div className="max-w-md space-y-1.5">
        <Heading className={cn("text-display text-ink", size === "sm" ? "text-lg" : "text-2xl")}>{title}</Heading>
        {children ? <div className="text-sm leading-relaxed text-ink-muted">{children}</div> : null}
      </div>
      {action ? <div className="mt-1 flex flex-wrap items-center justify-center gap-2.5">{action}</div> : null}
    </div>
  );
}
