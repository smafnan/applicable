"use client";

import { Select as SelectPrimitive } from "radix-ui";
import { Check, ChevronDown } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { useFieldControl } from "./field";

export interface SelectOption<T extends string = string> {
  /** Must be a non-empty string (use e.g. "all" or "auto" for the catch-all choice). */
  value: T;
  label: string;
  /** Second line shown in the list only. */
  description?: string;
  icon?: ReactNode;
  disabled?: boolean;
}

export interface SelectProps<T extends string = string> {
  value: T | undefined;
  onValueChange: (value: T) => void;
  options: readonly SelectOption<T>[];
  placeholder?: string;
  size?: "sm" | "md" | "lg";
  disabled?: boolean;
  invalid?: boolean;
  id?: string;
  name?: string;
  /** Needed when the select is not inside a `<Field>`. */
  "aria-label"?: string;
  /** Text shown before the value inside the trigger, e.g. "Sort:". */
  prefix?: ReactNode;
  align?: "start" | "center" | "end";
  /** Class for the trigger (width etc.). Defaults to full width. */
  className?: string;
}

const HEIGHTS = {
  sm: "h-9 pointer-coarse:min-h-11 text-[0.8125rem]",
  md: "h-10 pointer-coarse:min-h-11 text-sm",
  lg: "h-12 text-[0.9375rem]",
} as const;

/**
 * Pick one option from a list (a styled, accessible listbox).
 *
 *   <Select value={sort} onValueChange={setSort} aria-label="Sort by"
 *           options={[{ value: "recent", label: "Last edited" }, …]} />
 */
export function Select<T extends string = string>({
  value,
  onValueChange,
  options,
  placeholder = "Choose…",
  size = "md",
  disabled,
  invalid,
  id,
  name,
  prefix,
  align = "start",
  className,
  "aria-label": ariaLabel,
}: SelectProps<T>) {
  const control = useFieldControl({ id, disabled, invalid });
  return (
    <SelectPrimitive.Root
      value={value}
      onValueChange={(next) => onValueChange(next as T)}
      disabled={control.disabled}
      required={control.required}
      name={name}
    >
      <SelectPrimitive.Trigger
        id={control.id}
        aria-label={ariaLabel}
        aria-describedby={control["aria-describedby"]}
        aria-invalid={control["aria-invalid"]}
        className={cn(
          "group inline-flex w-full items-center justify-between gap-2 rounded-control border border-line-strong bg-surface px-3 text-left font-medium text-ink shadow-hairline",
          "transition-[border-color,box-shadow] duration-150 hover:border-ink-ghost",
          "focus-visible:border-accent-600 focus-visible:ring-4 focus-visible:ring-accent-600/15 focus-visible:outline-none",
          "data-[state=open]:border-accent-600 data-[state=open]:ring-4 data-[state=open]:ring-accent-600/15",
          "aria-invalid:border-gap aria-invalid:ring-gap/15",
          "disabled:pointer-events-none disabled:bg-surface-sunken disabled:text-ink-muted disabled:shadow-none",
          "data-placeholder:font-normal data-placeholder:text-ink-faint",
          HEIGHTS[size],
          className,
        )}
      >
        <span className="flex min-w-0 items-center gap-1.5">
          {prefix ? <span className="shrink-0 font-normal text-ink-muted">{prefix}</span> : null}
          <span className="truncate">
            <SelectPrimitive.Value placeholder={placeholder} />
          </span>
        </span>
        <SelectPrimitive.Icon asChild>
          <ChevronDown
            aria-hidden="true"
            className="size-4 shrink-0 text-ink-muted transition-transform duration-150 group-data-[state=open]:rotate-180"
          />
        </SelectPrimitive.Icon>
      </SelectPrimitive.Trigger>
      <SelectPrimitive.Portal>
        <SelectPrimitive.Content
          position="popper"
          sideOffset={6}
          align={align}
          collisionPadding={12}
          className={cn(
            "z-50 max-h-(--radix-select-content-available-height) min-w-(--radix-select-trigger-width) max-w-[min(24rem,calc(100vw-1.5rem))] overflow-hidden",
            "rounded-2xl border border-line bg-surface shadow-overlay",
            "origin-(--radix-select-content-transform-origin) data-[state=open]:animate-pop-in data-[state=closed]:animate-pop-out",
          )}
        >
          <SelectPrimitive.Viewport className="scrollbar-quiet p-1.5">
            {options.map((option) => (
              <SelectPrimitive.Item
                key={option.value}
                value={option.value}
                disabled={option.disabled}
                className={cn(
                  "relative flex cursor-pointer items-start gap-2.5 rounded-[0.625rem] py-2 pr-9 pl-2.5 text-sm text-ink outline-none select-none",
                  "pointer-coarse:py-3",
                  "data-highlighted:bg-accent-50 data-highlighted:text-accent-900",
                  "data-disabled:pointer-events-none data-disabled:opacity-45",
                )}
              >
                {option.icon ? (
                  <span aria-hidden="true" className="mt-0.5 flex shrink-0 text-ink-muted [&_svg]:size-4">
                    {option.icon}
                  </span>
                ) : null}
                <span className="min-w-0 flex-1">
                  <span className="block font-medium">
                    <SelectPrimitive.ItemText>{option.label}</SelectPrimitive.ItemText>
                  </span>
                  {option.description ? (
                    <span className="mt-0.5 block text-[0.8125rem] leading-snug text-ink-muted">{option.description}</span>
                  ) : null}
                </span>
                <SelectPrimitive.ItemIndicator className="absolute top-2.5 right-2.5 pointer-coarse:top-3.5">
                  <Check aria-hidden="true" className="size-4 text-accent-600" />
                </SelectPrimitive.ItemIndicator>
              </SelectPrimitive.Item>
            ))}
          </SelectPrimitive.Viewport>
        </SelectPrimitive.Content>
      </SelectPrimitive.Portal>
    </SelectPrimitive.Root>
  );
}
