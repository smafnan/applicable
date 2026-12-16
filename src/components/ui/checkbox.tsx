"use client";

import { Checkbox as CheckboxPrimitive } from "radix-ui";
import { Check, Minus } from "lucide-react";
import { useId, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { useFieldControl } from "./field";

export interface CheckboxProps {
  checked: boolean | "indeterminate";
  onCheckedChange: (checked: boolean) => void;
  /** Clickable text to the right of the box. Without it, pass `aria-label` or wrap in `<Field>`. */
  label?: ReactNode;
  description?: ReactNode;
  disabled?: boolean;
  required?: boolean;
  id?: string;
  name?: string;
  "aria-label"?: string;
  className?: string;
}

/** A checkbox, optionally with its label and description as one tappable row. */
export function Checkbox({
  checked,
  onCheckedChange,
  label,
  description,
  disabled,
  required,
  id,
  name,
  className,
  "aria-label": ariaLabel,
}: CheckboxProps) {
  const autoId = useId();
  const control = useFieldControl({ id, disabled, required });
  const controlId = control.id ?? `${autoId}-checkbox`;
  const descriptionId = description ? `${autoId}-description` : undefined;

  const box = (
    <CheckboxPrimitive.Root
      id={controlId}
      name={name}
      checked={checked}
      onCheckedChange={(next) => onCheckedChange(next === true)}
      disabled={control.disabled}
      required={control.required}
      aria-label={ariaLabel}
      aria-describedby={[control["aria-describedby"], descriptionId].filter(Boolean).join(" ") || undefined}
      aria-invalid={control["aria-invalid"]}
      className={cn(
        "peer relative flex size-5 shrink-0 items-center justify-center rounded-md border border-line-strong bg-surface text-on-accent shadow-hairline",
        "transition-[background-color,border-color] duration-150 hover:border-ink-ghost",
        "data-[state=checked]:border-accent-600 data-[state=checked]:bg-accent-600 data-[state=indeterminate]:border-accent-600 data-[state=indeterminate]:bg-accent-600",
        "disabled:pointer-events-none disabled:opacity-50",
        "pointer-coarse:after:absolute pointer-coarse:after:-inset-3 pointer-coarse:after:content-['']",
        !label && className,
      )}
    >
      <CheckboxPrimitive.Indicator className="flex items-center justify-center">
        {checked === "indeterminate" ? (
          <Minus aria-hidden="true" className="size-3.5" strokeWidth={3} />
        ) : (
          <Check aria-hidden="true" className="size-3.5" strokeWidth={3} />
        )}
      </CheckboxPrimitive.Indicator>
    </CheckboxPrimitive.Root>
  );

  if (!label) return box;

  return (
    <div className={cn("flex items-start gap-3", control.disabled && "opacity-60", className)}>
      <span className="flex h-[1.45rem] items-center">{box}</span>
      <div className="min-w-0 flex-1">
        <label htmlFor={controlId} className="block text-sm font-medium text-ink">
          {label}
        </label>
        {description ? (
          <p id={descriptionId} className="mt-0.5 text-[0.8125rem] leading-relaxed text-ink-muted">
            {description}
          </p>
        ) : null}
      </div>
    </div>
  );
}
