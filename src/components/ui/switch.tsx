"use client";

import { Switch as SwitchPrimitive } from "radix-ui";
import { useId, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { useFieldControl } from "./field";

export interface SwitchProps {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  /** Clickable text to the left of the switch. Without it, pass `aria-label` or wrap in `<Field layout="inline">`. */
  label?: ReactNode;
  description?: ReactNode;
  disabled?: boolean;
  id?: string;
  name?: string;
  "aria-label"?: string;
  className?: string;
}

/** An on/off setting that takes effect immediately. */
export function Switch({
  checked,
  onCheckedChange,
  label,
  description,
  disabled,
  id,
  name,
  className,
  "aria-label": ariaLabel,
}: SwitchProps) {
  const autoId = useId();
  const control = useFieldControl({ id, disabled });
  const controlId = control.id ?? `${autoId}-switch`;
  const descriptionId = description ? `${autoId}-description` : undefined;

  const toggle = (
    <SwitchPrimitive.Root
      id={controlId}
      name={name}
      checked={checked}
      onCheckedChange={onCheckedChange}
      disabled={control.disabled}
      aria-label={ariaLabel}
      aria-describedby={[control["aria-describedby"], descriptionId].filter(Boolean).join(" ") || undefined}
      className={cn(
        "relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border border-transparent bg-ink-ghost/70 p-0.5",
        "transition-colors duration-200 ease-soft hover:bg-ink-ghost data-[state=checked]:bg-accent-600 data-[state=checked]:hover:bg-accent-700",
        "disabled:pointer-events-none disabled:opacity-50",
        "pointer-coarse:after:absolute pointer-coarse:after:-inset-x-1 pointer-coarse:after:-inset-y-2.5 pointer-coarse:after:content-['']",
        !label && className,
      )}
    >
      <SwitchPrimitive.Thumb className="block size-[1.125rem] rounded-full bg-white shadow-[0_1px_2px_rgb(24_27_38/0.3)] transition-transform duration-200 ease-soft data-[state=checked]:translate-x-5 data-[state=checked]:bg-on-accent" />
    </SwitchPrimitive.Root>
  );

  if (!label) return toggle;

  return (
    <div className={cn("flex items-start justify-between gap-4", control.disabled && "opacity-60", className)}>
      <div className="min-w-0 flex-1">
        <label htmlFor={controlId} className="block text-sm font-semibold text-ink">
          {label}
        </label>
        {description ? (
          <p id={descriptionId} className="mt-0.5 text-[0.8125rem] leading-relaxed text-ink-muted">
            {description}
          </p>
        ) : null}
      </div>
      <span className="flex h-[1.45rem] items-center">{toggle}</span>
    </div>
  );
}
