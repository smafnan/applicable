import type { HTMLAttributes, ReactNode } from "react";
import { cn } from "@/lib/utils";
import { TONE_FILL, TONE_OUTLINE, TONE_SOFT, TONE_SOLID, type Tone } from "./tones";

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  tone?: Tone;
  variant?: "soft" | "outline" | "solid";
  size?: "sm" | "md";
  /** Leading coloured dot (status badges). */
  dot?: boolean;
  icon?: ReactNode;
}

/** A small, non-interactive label: status, count, category. */
export function Badge({ tone = "neutral", variant = "soft", size = "md", dot = false, icon, className, children, ...props }: BadgeProps) {
  const palette = variant === "solid" ? TONE_SOLID : variant === "outline" ? TONE_OUTLINE : TONE_SOFT;
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1.5 rounded-[3px] border font-semibold whitespace-nowrap",
        size === "sm" ? "h-5 px-2 text-[0.6875rem]" : "h-6 px-2.5 text-xs",
        "[&_svg]:size-3.5 [&_svg]:shrink-0",
        palette[tone],
        className,
      )}
      {...props}
    >
      {dot ? (
        <span aria-hidden="true" className={cn("size-1.5 rounded-[1px]", variant === "solid" ? "bg-on-tone" : TONE_FILL[tone])} />
      ) : null}
      {icon}
      {children}
    </span>
  );
}
