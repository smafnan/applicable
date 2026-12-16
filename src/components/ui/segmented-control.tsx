"use client";

import { RadioGroup } from "radix-ui";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { useFieldControl, useFieldLabelId } from "./field";

export interface SegmentedOption<T extends string = string> {
  value: T;
  label: ReactNode;
  icon?: ReactNode;
  disabled?: boolean;
  /** Accessible name when `label` is not plain text (e.g. icon only). */
  "aria-label"?: string;
}

export interface SegmentedControlProps<T extends string = string> {
  value: T;
  onValueChange: (value: T) => void;
  options: readonly SegmentedOption<T>[];
  /** Needed when not inside a `<Field labelFor="group">`. */
  "aria-label"?: string;
  size?: "sm" | "md";
  /**
   * `hug`: as wide as its labels. `fill`: equal segments across the full width.
   * `grid`: two columns on phones, equal segments from the `sm` breakpoint — use for 4+ wordy options.
   */
  layout?: "hug" | "fill" | "grid";
  disabled?: boolean;
  className?: string;
}

const LAYOUTS = {
  hug: "inline-flex",
  fill: "grid w-full auto-cols-fr grid-flow-col",
  grid: "grid w-full grid-cols-2 sm:auto-cols-fr sm:grid-flow-col sm:grid-cols-none",
} as const;

/**
 * A compact single-choice control for 2–5 short options (a radio group underneath:
 * arrow keys move the selection).
 */
export function SegmentedControl<T extends string = string>({
  value,
  onValueChange,
  options,
  size = "md",
  layout = "hug",
  disabled,
  className,
  "aria-label": ariaLabel,
}: SegmentedControlProps<T>) {
  const control = useFieldControl({ disabled });
  const labelledBy = useFieldLabelId();
  return (
    <RadioGroup.Root
      value={value}
      onValueChange={(next) => onValueChange(next as T)}
      orientation="horizontal"
      disabled={control.disabled}
      aria-label={ariaLabel}
      aria-labelledby={ariaLabel ? undefined : labelledBy}
      aria-describedby={control["aria-describedby"]}
      className={cn("gap-1 rounded-card border border-line bg-surface-sunken p-1", LAYOUTS[layout], className)}
    >
      {options.map((option) => (
        <RadioGroup.Item
          key={option.value}
          value={option.value}
          disabled={option.disabled}
          aria-label={option["aria-label"]}
          className={cn(
            "ui-choice inline-flex min-w-0 items-center justify-center gap-1.5 rounded-control px-3 font-semibold whitespace-nowrap text-ink-muted select-none",
            "transition-[background-color,color,box-shadow] duration-150 ease-soft hover:text-ink",
            "data-[state=checked]:bg-surface data-[state=checked]:text-ink data-[state=checked]:shadow-card",
            "disabled:pointer-events-none disabled:opacity-45 [&_svg]:size-4 [&_svg]:shrink-0",
            size === "sm" ? "h-7 text-xs pointer-coarse:h-9" : "h-8 text-[0.8125rem] pointer-coarse:h-10",
          )}
        >
          {option.icon}
          {option.label}
        </RadioGroup.Item>
      ))}
    </RadioGroup.Root>
  );
}
