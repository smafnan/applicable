"use client";

import { RadioGroup } from "radix-ui";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { useFieldControl, useFieldLabelId } from "./field";

export interface RadioCardOption<T extends string = string> {
  value: T;
  label: ReactNode;
  description?: ReactNode;
  /** Small element on the right of the title row, e.g. a `<Badge>`. */
  badge?: ReactNode;
  icon?: ReactNode;
  disabled?: boolean;
}

export interface RadioCardsProps<T extends string = string> {
  value: T;
  onValueChange: (value: T) => void;
  options: readonly RadioCardOption<T>[];
  /** Needed when not inside a `<Field labelFor="group">`. */
  "aria-label"?: string;
  /** Number of columns from the `sm` breakpoint up (always one column on phones). */
  columns?: 1 | 2 | 3;
  disabled?: boolean;
  className?: string;
}

const COLUMNS = { 1: "", 2: "sm:grid-cols-2", 3: "sm:grid-cols-2 lg:grid-cols-3" } as const;

/** Single choice among a few options that each need a line of explanation. */
export function RadioCards<T extends string = string>({
  value,
  onValueChange,
  options,
  columns = 1,
  disabled,
  className,
  "aria-label": ariaLabel,
}: RadioCardsProps<T>) {
  const control = useFieldControl({ disabled });
  const labelledBy = useFieldLabelId();
  return (
    <RadioGroup.Root
      value={value}
      onValueChange={(next) => onValueChange(next as T)}
      disabled={control.disabled}
      aria-label={ariaLabel}
      aria-labelledby={ariaLabel ? undefined : labelledBy}
      aria-describedby={control["aria-describedby"]}
      className={cn("grid gap-2.5", COLUMNS[columns], className)}
    >
      {options.map((option) => (
        <RadioGroup.Item
          key={option.value}
          value={option.value}
          disabled={option.disabled}
          className={cn(
            "group flex w-full items-start gap-3 rounded-card border border-line-strong bg-surface p-3.5 text-left shadow-hairline",
            "transition-[background-color,border-color,box-shadow] duration-150 ease-soft hover:border-ink-ghost",
            "data-[state=checked]:border-accent-600 data-[state=checked]:bg-accent-50/60 data-[state=checked]:ring-1 data-[state=checked]:ring-accent-600",
            "disabled:pointer-events-none disabled:opacity-50",
          )}
        >
          <span
            aria-hidden="true"
            className="mt-0.5 flex size-[1.125rem] shrink-0 items-center justify-center rounded-full border border-line-strong bg-surface transition-colors group-data-[state=checked]:border-accent-600 group-data-[state=checked]:bg-accent-600"
          >
            <span className="size-1.5 rounded-full bg-on-accent opacity-0 transition-opacity group-data-[state=checked]:opacity-100" />
          </span>
          {option.icon ? (
            <span aria-hidden="true" className="mt-0.5 flex shrink-0 text-ink-muted [&_svg]:size-[1.125rem]">
              {option.icon}
            </span>
          ) : null}
          <span className="min-w-0 flex-1">
            <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="text-sm font-semibold text-ink">{option.label}</span>
              {option.badge}
            </span>
            {option.description ? (
              <span className="mt-0.5 block text-[0.8125rem] leading-relaxed text-ink-muted">{option.description}</span>
            ) : null}
          </span>
        </RadioGroup.Item>
      ))}
    </RadioGroup.Root>
  );
}
