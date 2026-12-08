"use client";

import { createContext, useContext, useId, useMemo, type ReactNode } from "react";
import { CircleAlert } from "lucide-react";
import { cn } from "@/lib/utils";
import { Label } from "./label";

interface FieldContextValue {
  controlId: string;
  labelId: string;
  hintId: string | undefined;
  errorId: string | undefined;
  invalid: boolean;
  required: boolean;
  disabled: boolean;
}

const FieldContext = createContext<FieldContextValue | null>(null);

export interface FieldControlProps {
  id: string | undefined;
  "aria-describedby": string | undefined;
  "aria-invalid": true | undefined;
  "aria-labelledby"?: string;
  required: boolean | undefined;
  disabled: boolean | undefined;
}

interface ControlOverrides {
  id?: string;
  "aria-describedby"?: string;
  "aria-invalid"?: boolean | "true" | "false" | "grammar" | "spelling";
  required?: boolean;
  disabled?: boolean;
  invalid?: boolean;
}

/**
 * Wiring for a form control placed inside `<Field>`: id, described-by, invalid,
 * required and disabled. Explicit props on the control always win. Every input
 * primitive in this folder calls it, so custom controls only need it when they
 * are not built from those primitives.
 */
export function useFieldControl(overrides: ControlOverrides = {}): FieldControlProps {
  const field = useContext(FieldContext);
  const describedBy =
    [overrides["aria-describedby"], field?.hintId, field?.errorId].filter(Boolean).join(" ") || undefined;
  const explicitInvalid =
    overrides.invalid ?? (overrides["aria-invalid"] === true || overrides["aria-invalid"] === "true" ? true : undefined);
  const invalid = explicitInvalid ?? field?.invalid ?? false;
  return {
    id: overrides.id ?? field?.controlId,
    "aria-describedby": describedBy,
    "aria-invalid": invalid ? true : undefined,
    required: overrides.required ?? (field?.required || undefined),
    disabled: overrides.disabled ?? (field?.disabled || undefined),
  };
}

/** Id of the surrounding Field's label, for controls that are labelled with aria-labelledby (radio groups). */
export function useFieldLabelId(): string | undefined {
  return useContext(FieldContext)?.labelId;
}

export interface FieldProps {
  label: ReactNode;
  /** Helper text under the control. */
  hint?: ReactNode;
  /** Error message; when set the control is marked invalid and the hint is replaced. */
  error?: ReactNode;
  required?: boolean;
  optional?: boolean;
  disabled?: boolean;
  /** Small element on the label row's right edge (a link, a counter, a "Saved" mark). */
  labelAction?: ReactNode;
  /** `stacked`: label above the control. `inline`: label and hint left, control right (switches, compact selects). */
  layout?: "stacked" | "inline";
  /** Visually hide the label (it stays available to assistive tech). */
  hideLabel?: boolean;
  /**
   * `label` (default) renders a `<label for>` — right for inputs, selects, switches.
   * `group` renders a plain text label for composite controls (SegmentedControl, RadioCards),
   * which pick it up through aria-labelledby.
   */
  labelFor?: "control" | "group";
  /** Use when the control inside has its own id. */
  htmlFor?: string;
  className?: string;
  children: ReactNode;
}

/**
 * Label + hint + error wiring around one control.
 *
 *   <Field label="Email" hint="We never share it." error={errors.email}>
 *     <Input type="email" value={email} onChange={…} />
 *   </Field>
 */
export function Field({
  label,
  hint,
  error,
  required = false,
  optional = false,
  disabled = false,
  labelAction,
  layout = "stacked",
  hideLabel = false,
  labelFor = "control",
  htmlFor,
  className,
  children,
}: FieldProps) {
  const autoId = useId();
  const controlId = htmlFor ?? `${autoId}-control`;
  const labelId = `${autoId}-label`;
  const hasError = error !== undefined && error !== null && error !== false && error !== "";
  const hasHint = hint !== undefined && hint !== null && hint !== false && hint !== "";
  const hintId = hasHint && !hasError ? `${autoId}-hint` : undefined;
  const errorId = hasError ? `${autoId}-error` : undefined;

  const context = useMemo<FieldContextValue>(
    () => ({ controlId, labelId, hintId, errorId, invalid: hasError, required, disabled }),
    [controlId, labelId, hintId, errorId, hasError, required, disabled],
  );

  const labelNode =
    labelFor === "group" ? (
      <span id={labelId} className={cn("text-sm font-semibold text-ink", hideLabel && "sr-only")}>
        {label}
        {optional ? <span className="ml-1.5 text-xs font-medium text-ink-muted">Optional</span> : null}
      </span>
    ) : (
      <Label id={labelId} htmlFor={controlId} required={required} optional={optional} className={cn(hideLabel && "sr-only")}>
        {label}
      </Label>
    );

  const message = hasError ? (
    <p id={errorId} role="alert" className="flex items-start gap-1.5 text-[0.8125rem] font-medium text-gap-ink">
      <CircleAlert aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
      <span>{error}</span>
    </p>
  ) : hasHint ? (
    <p id={hintId} className="text-[0.8125rem] leading-relaxed text-ink-muted">
      {hint}
    </p>
  ) : null;

  if (layout === "inline") {
    return (
      <FieldContext.Provider value={context}>
        <div className={cn("flex items-start justify-between gap-4", disabled && "opacity-60", className)}>
          <div className="min-w-0 flex-1 space-y-1">
            {labelNode}
            {message}
          </div>
          <div className="flex shrink-0 items-center gap-2 pt-0.5">
            {labelAction}
            {children}
          </div>
        </div>
      </FieldContext.Provider>
    );
  }

  return (
    <FieldContext.Provider value={context}>
      <div className={cn("space-y-2", disabled && "opacity-60", className)}>
        {hideLabel && !labelAction ? (
          labelNode
        ) : (
          <div className="flex items-baseline justify-between gap-3">
            {labelNode}
            {labelAction ? <div className="shrink-0 text-[0.8125rem]">{labelAction}</div> : null}
          </div>
        )}
        {children}
        {message}
      </div>
    </FieldContext.Provider>
  );
}
