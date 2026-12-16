import type { HTMLAttributes, Ref } from "react";
import { cn } from "@/lib/utils";

export type CardVariant = "surface" | "soft" | "outline" | "sunken";

const VARIANTS: Record<CardVariant, string> = {
  /** White sheet on the canvas: the default container. */
  surface: "border border-line bg-surface shadow-card",
  /** Barely-there fill for secondary groups inside a surface card. */
  soft: "border border-line bg-surface-soft",
  /** No fill: sits directly on the canvas. */
  outline: "border border-line-strong bg-transparent",
  /** Recessed well for previews and read-only content. */
  sunken: "border border-line bg-surface-sunken",
};

const PADDINGS = { none: "", sm: "p-4", md: "p-5 sm:p-6", lg: "p-6 sm:p-8" } as const;

export interface CardProps extends HTMLAttributes<HTMLDivElement> {
  variant?: CardVariant;
  /** `none` when using CardHeader/CardContent/CardFooter (they bring their own padding). */
  padding?: keyof typeof PADDINGS;
  /** Hover lift for cards that are links or open something. */
  interactive?: boolean;
  ref?: Ref<HTMLDivElement>;
}

/**
 * The standard container.
 *
 *   <Card>
 *     <CardHeader><CardTitle>AI connection</CardTitle><CardDescription>…</CardDescription></CardHeader>
 *     <CardContent>…</CardContent>
 *     <CardFooter>…</CardFooter>
 *   </Card>
 *
 * or simply `<Card padding="md">…</Card>`.
 */
export function Card({ variant = "surface", padding = "none", interactive = false, className, ref, ...props }: CardProps) {
  return (
    <div
      ref={ref}
      className={cn(
        // `ui-card` is a hook for the looks' stylesheets (src/app/looks).
        "ui-card rounded-card",
        VARIANTS[variant],
        PADDINGS[padding],
        interactive &&
          "transition-[box-shadow,border-color,transform] duration-200 ease-soft hover:-translate-y-0.5 hover:border-line-strong hover:shadow-raised has-[a:focus-visible]:border-accent-600 has-[a:focus-visible]:shadow-raised",
        className,
      )}
      {...props}
    />
  );
}

export function CardHeader({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("space-y-1.5 px-5 pt-5 sm:px-6 sm:pt-6", className)} {...props} />;
}

export interface CardTitleProps extends HTMLAttributes<HTMLHeadingElement> {
  /** Heading level to render; pick what fits the page outline. */
  as?: "h2" | "h3" | "h4";
}

export function CardTitle({ as: Heading = "h2", className, ...props }: CardTitleProps) {
  return <Heading className={cn("text-display text-xl text-ink", className)} {...props} />;
}

export function CardDescription({ className, ...props }: HTMLAttributes<HTMLParagraphElement>) {
  return <p className={cn("text-sm leading-relaxed text-ink-muted", className)} {...props} />;
}

export function CardContent({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("px-5 py-5 sm:px-6", className)} {...props} />;
}

export function CardFooter({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        "flex flex-wrap items-center gap-3 rounded-b-card border-t border-line bg-surface-soft px-5 py-4 sm:px-6",
        className,
      )}
      {...props}
    />
  );
}
