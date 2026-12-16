import { Slot } from "radix-ui";
import type { ButtonHTMLAttributes, ReactNode, Ref } from "react";
import { cn } from "@/lib/utils";
import { Spinner } from "./spinner";

export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger" | "link";
export type ButtonSize = "sm" | "md" | "lg";

// `ui-button` and `ui-button-<variant>` are hooks for the looks' stylesheets (src/app/looks).
const BASE =
  "ui-button relative inline-flex shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-button font-semibold select-none " +
  "transition-[background-color,border-color,color,box-shadow,transform] duration-150 ease-soft " +
  "active:translate-y-px disabled:pointer-events-none disabled:opacity-50 aria-disabled:pointer-events-none aria-disabled:opacity-50 " +
  "[&_svg]:pointer-events-none [&_svg]:shrink-0";

const VARIANTS: Record<ButtonVariant, string> = {
  primary:
    "ui-button-primary bg-accent-600 text-on-accent shadow-[0_1px_2px_rgb(13_17_20/0.32)] hover:bg-accent-700 active:bg-accent-800",
  secondary:
    "ui-button-secondary border border-line-strong bg-surface text-ink shadow-hairline hover:border-ink-ghost hover:bg-surface-soft active:bg-surface-sunken",
  ghost: "ui-button-ghost text-ink-soft hover:bg-ink/6 hover:text-ink active:bg-ink/10",
  danger:
    "ui-button-danger bg-gap-ink text-on-tone shadow-[0_1px_2px_rgb(110_8_58/0.35)] hover:bg-[color-mix(in_srgb,var(--color-gap-ink)_85%,var(--color-ink))] active:bg-[color-mix(in_srgb,var(--color-gap-ink)_72%,var(--color-ink))]",
  link: "ui-button-link h-auto! min-h-0! rounded-sm px-0! font-semibold text-ink underline decoration-ink-ghost underline-offset-4 hover:decoration-ink active:translate-y-0",
};

const SIZES: Record<ButtonSize, string> = {
  sm: "h-9 px-3.5 text-[0.8125rem] pointer-coarse:min-h-11 [&_svg]:size-4",
  md: "h-10 px-4 text-sm pointer-coarse:min-h-11 [&_svg]:size-4",
  lg: "h-12 px-6 text-[0.9375rem] [&_svg]:size-[1.125rem]",
};

export interface ButtonStyleOptions {
  variant?: ButtonVariant;
  size?: ButtonSize;
  fullWidth?: boolean;
  className?: string;
}

/** Class string for things that must look like a button but are not a `<button>`. */
export function buttonStyles({ variant = "secondary", size = "md", fullWidth, className }: ButtonStyleOptions = {}) {
  return cn(BASE, VARIANTS[variant], SIZES[size], fullWidth && "w-full", className);
}

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement>, ButtonStyleOptions {
  /** Shows a spinner, sets aria-busy and blocks clicks while keeping the button's width. */
  loading?: boolean;
  /** Optional text announced/shown while loading, e.g. "Tailoring…". */
  loadingText?: string;
  /** Icon before the label. */
  leadingIcon?: ReactNode;
  /** Icon after the label. */
  trailingIcon?: ReactNode;
  /** Render the child element (e.g. a Next `<Link>`) with button styling instead of a `<button>`. */
  asChild?: boolean;
  ref?: Ref<HTMLButtonElement>;
}

/**
 * The standard action. `primary` is reserved for the one main action of a view.
 *
 *   <Button variant="primary" leadingIcon={<Sparkles />}>Tailor my CV</Button>
 *   <Button asChild variant="secondary"><Link href="/profile">Open my profile</Link></Button>
 */
export function Button({
  variant = "secondary",
  size = "md",
  fullWidth,
  loading = false,
  loadingText,
  leadingIcon,
  trailingIcon,
  asChild = false,
  className,
  children,
  disabled,
  type,
  ref,
  ...props
}: ButtonProps) {
  const classes = buttonStyles({ variant, size, fullWidth, className });

  if (asChild) {
    return (
      <Slot.Root ref={ref} className={classes} {...props}>
        {children}
      </Slot.Root>
    );
  }

  return (
    <button
      ref={ref}
      type={type ?? "button"}
      className={classes}
      disabled={disabled}
      aria-busy={loading || undefined}
      aria-disabled={loading || undefined}
      {...props}
      onClick={loading ? (event) => event.preventDefault() : props.onClick}
    >
      {loading ? <Spinner size={size === "lg" ? "sm" : "xs"} /> : leadingIcon}
      {loading && loadingText ? loadingText : children}
      {!loading && trailingIcon}
    </button>
  );
}
