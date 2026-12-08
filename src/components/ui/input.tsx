"use client";

import type { InputHTMLAttributes, ReactNode, Ref } from "react";
import { cn } from "@/lib/utils";
import { useFieldControl } from "./field";

export type InputSize = "sm" | "md" | "lg";

const HEIGHTS: Record<InputSize, string> = {
  sm: "h-9 pointer-coarse:min-h-11",
  md: "h-10 pointer-coarse:min-h-11",
  lg: "h-12",
};

/** Shared frame for text-like controls: hairline border, white fill, cobalt focus halo, rose when invalid. */
export const CONTROL_FRAME =
  "rounded-control border border-line-strong bg-surface text-ink shadow-hairline transition-[border-color,box-shadow] duration-150 " +
  "hover:border-ink-ghost focus-within:border-accent-600 focus-within:ring-4 focus-within:ring-accent-600/15 focus-within:hover:border-accent-600 " +
  "has-[[aria-invalid=true]]:border-gap has-[[aria-invalid=true]]:ring-gap/15 " +
  "has-[:disabled]:pointer-events-none has-[:disabled]:bg-surface-sunken has-[:disabled]:text-ink-muted has-[:disabled]:shadow-none";

export interface InputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "size"> {
  size?: InputSize;
  /** Element shown inside the field before the text (usually an icon). */
  leading?: ReactNode;
  /** Element shown inside the field after the text (icon, unit, or an IconButton). */
  trailing?: ReactNode;
  /** Monospace text, for keys, codes and ids. */
  mono?: boolean;
  invalid?: boolean;
  /** Class for the outer frame (width, margin). `className` goes to the `<input>` itself. */
  wrapperClassName?: string;
  ref?: Ref<HTMLInputElement>;
}

/** Single-line text input. Inside `<Field>` it picks up id, hint and error automatically. */
export function Input({
  size = "md",
  leading,
  trailing,
  mono = false,
  invalid,
  className,
  wrapperClassName,
  ref,
  id,
  required,
  disabled,
  "aria-describedby": describedBy,
  "aria-invalid": ariaInvalid,
  ...props
}: InputProps) {
  const control = useFieldControl({ id, "aria-describedby": describedBy, "aria-invalid": ariaInvalid, required, disabled, invalid });
  return (
    <div className={cn("flex w-full items-center gap-2 px-3", CONTROL_FRAME, HEIGHTS[size], wrapperClassName)}>
      {leading ? (
        <span className="flex shrink-0 items-center text-ink-muted [&_svg]:size-4" aria-hidden={typeof leading === "string" ? undefined : true}>
          {leading}
        </span>
      ) : null}
      <input
        ref={ref}
        className={cn(
          "h-full min-w-0 flex-1 bg-transparent text-base text-ink outline-none placeholder:text-ink-faint md:text-sm",
          "disabled:cursor-not-allowed disabled:text-ink-muted",
          mono && "font-mono text-[0.9375rem] tracking-tight md:text-[0.8125rem]",
          className,
        )}
        {...control}
        {...props}
      />
      {trailing ? <span className="-mr-1.5 flex shrink-0 items-center gap-1 text-ink-muted [&_svg]:size-4">{trailing}</span> : null}
    </div>
  );
}
