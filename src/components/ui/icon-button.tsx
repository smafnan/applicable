import type { ButtonHTMLAttributes, ReactNode, Ref } from "react";
import { cn } from "@/lib/utils";
import { Spinner } from "./spinner";

export type IconButtonVariant = "ghost" | "secondary" | "primary" | "danger";
export type IconButtonSize = "sm" | "md" | "lg";

const VARIANTS: Record<IconButtonVariant, string> = {
  ghost: "text-ink-muted hover:bg-ink/6 hover:text-ink active:bg-ink/10",
  secondary:
    "border border-line-strong bg-surface text-ink-soft shadow-hairline hover:border-ink-ghost hover:bg-surface-soft hover:text-ink",
  primary: "bg-accent-600 text-on-accent hover:bg-accent-700 active:bg-accent-800",
  danger: "text-gap-ink hover:bg-gap-soft active:bg-gap-line/60",
};

/*
 * `sm` keeps its compact look on touch screens but grows an invisible hit area
 * to 44px; `md` and `lg` grow to 44px outright.
 */
const SIZES: Record<IconButtonSize, string> = {
  sm: "size-8 [&_svg]:size-4 pointer-coarse:after:absolute pointer-coarse:after:-inset-1.5 pointer-coarse:after:content-['']",
  md: "size-10 [&_svg]:size-[1.125rem] pointer-coarse:size-11",
  lg: "size-12 [&_svg]:size-5",
};

export interface IconButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "aria-label" | "children"> {
  /** Required: what the button does, e.g. "Delete application". */
  "aria-label": string;
  /** The icon element, e.g. `<Trash2 />`. */
  children: ReactNode;
  variant?: IconButtonVariant;
  size?: IconButtonSize;
  loading?: boolean;
  ref?: Ref<HTMLButtonElement>;
}

/** A square, icon-only button. Always needs an `aria-label`; pair with `<Tooltip>` for sighted users. */
export function IconButton({
  variant = "ghost",
  size = "md",
  loading = false,
  className,
  children,
  type,
  ref,
  ...props
}: IconButtonProps) {
  return (
    <button
      ref={ref}
      type={type ?? "button"}
      aria-busy={loading || undefined}
      aria-disabled={loading || undefined}
      className={cn(
        "relative inline-flex shrink-0 items-center justify-center rounded-control select-none",
        "transition-[background-color,border-color,color,transform] duration-150 ease-soft active:translate-y-px",
        "disabled:pointer-events-none disabled:opacity-50 aria-disabled:pointer-events-none aria-disabled:opacity-60",
        "[&_svg]:pointer-events-none [&_svg]:shrink-0",
        VARIANTS[variant],
        SIZES[size],
        className,
      )}
      {...props}
      onClick={loading ? (event) => event.preventDefault() : props.onClick}
    >
      {loading ? <Spinner size="sm" /> : children}
    </button>
  );
}
