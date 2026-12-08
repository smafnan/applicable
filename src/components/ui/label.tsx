import type { LabelHTMLAttributes, ReactNode } from "react";
import { cn } from "@/lib/utils";

export interface LabelProps extends LabelHTMLAttributes<HTMLLabelElement> {
  /** Adds a visual asterisk; set `required` on the control itself as well. */
  required?: boolean;
  /** Adds a quiet "Optional" tag after the label. */
  optional?: boolean;
  children: ReactNode;
}

/** Form label. Usually rendered for you by `<Field>`. */
export function Label({ required, optional, className, children, ...props }: LabelProps) {
  return (
    <label className={cn("inline-flex items-baseline gap-1.5 text-sm font-semibold text-ink", className)} {...props}>
      <span>{children}</span>
      {required ? (
        <span aria-hidden="true" className="text-gap-ink">
          *
        </span>
      ) : null}
      {optional ? <span className="text-xs font-medium text-ink-muted">Optional</span> : null}
    </label>
  );
}
