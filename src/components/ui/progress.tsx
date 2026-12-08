"use client";

import { Progress as ProgressPrimitive } from "radix-ui";
import { clamp, cn } from "@/lib/utils";
import { TONE_FILL, type Tone } from "./tones";

export interface ProgressProps {
  /** 0–100, or `null` for an indeterminate bar (work in progress, length unknown). */
  value: number | null;
  /** What is progressing, for assistive tech, e.g. "Must-have keywords covered". */
  label: string;
  tone?: Tone;
  size?: "xs" | "sm" | "md";
  className?: string;
}

const SIZES = { xs: "h-1", sm: "h-1.5", md: "h-2.5" } as const;

/** A horizontal progress bar. */
export function Progress({ value, label, tone = "accent", size = "sm", className }: ProgressProps) {
  const bounded = value === null ? null : clamp(value, 0, 100);
  return (
    <ProgressPrimitive.Root
      value={bounded}
      max={100}
      aria-label={label}
      className={cn("relative w-full overflow-hidden rounded-full bg-ink/8", SIZES[size], className)}
    >
      <ProgressPrimitive.Indicator
        className={cn(
          "h-full rounded-full",
          TONE_FILL[tone],
          bounded === null ? "w-2/5 animate-progress-slide" : "transition-[width] duration-500 ease-soft",
        )}
        style={bounded === null ? undefined : { width: `${bounded}%` }}
      />
    </ProgressPrimitive.Root>
  );
}
