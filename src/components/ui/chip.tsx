import { X } from "lucide-react";
import type { MouseEventHandler, ReactNode } from "react";
import { cn } from "@/lib/utils";
import { TONE_OUTLINE, TONE_SOFT, type Tone } from "./tones";

export interface ChipProps {
  children: ReactNode;
  /** Semantic colour: matched (emerald), close (teal), ai (violet), attention (amber), gap (rose). */
  tone?: Tone;
  variant?: "soft" | "outline";
  size?: "sm" | "md";
  icon?: ReactNode;
  /** Makes the chip a toggle/button. */
  onClick?: MouseEventHandler<HTMLButtonElement>;
  /** Pressed state for toggle chips (sets aria-pressed). */
  selected?: boolean;
  /** Shows a remove button. */
  onRemove?: () => void;
  /** Accessible name of the remove button; defaults to "Remove". Make it specific: "Remove SQL". */
  removeLabel?: string;
  disabled?: boolean;
  title?: string;
  className?: string;
}

/**
 * A keyword, skill or filter pill. Static by default; pass `onClick` to make it a
 * button and `onRemove` to add a remove control.
 */
export function Chip({
  children,
  tone = "neutral",
  variant = "soft",
  size = "md",
  icon,
  onClick,
  selected,
  onRemove,
  removeLabel = "Remove",
  disabled = false,
  title,
  className,
}: ChipProps) {
  const palette = variant === "outline" ? TONE_OUTLINE : TONE_SOFT;
  const frame = cn(
    "inline-flex max-w-full items-center gap-1.5 rounded-[3px] border font-medium",
    size === "sm" ? "min-h-6 px-2.5 text-xs" : "min-h-7 px-3 text-[0.8125rem]",
    "[&_svg]:size-3.5 [&_svg]:shrink-0",
    palette[tone],
    onRemove && (size === "sm" ? "pr-1" : "pr-1.5"),
    disabled && "pointer-events-none opacity-50",
    className,
  );

  const label = (
    <>
      {icon ? (
        <span aria-hidden="true" className="flex">
          {icon}
        </span>
      ) : null}
      <span className="truncate">{children}</span>
    </>
  );

  const remove = onRemove ? (
    <button
      type="button"
      onClick={onRemove}
      disabled={disabled}
      aria-label={removeLabel}
      className="relative -my-0.5 inline-flex size-5 shrink-0 items-center justify-center rounded-[2px] opacity-70 transition-[background-color,opacity] hover:bg-current/15 hover:opacity-100 pointer-coarse:after:absolute pointer-coarse:after:-inset-2.5 pointer-coarse:after:content-['']"
    >
      <X aria-hidden="true" className="size-3!" strokeWidth={2.75} />
    </button>
  ) : null;

  if (onClick) {
    return (
      <span title={title} className={cn(frame, "relative transition-[filter,box-shadow] hover:brightness-[0.97]", selected && "ring-2 ring-current/45")}>
        <button
          type="button"
          onClick={onClick}
          disabled={disabled}
          aria-pressed={selected}
          className="inline-flex min-w-0 items-center gap-1.5 rounded-[3px] outline-offset-4 pointer-coarse:after:absolute pointer-coarse:after:-inset-y-2 pointer-coarse:after:right-6 pointer-coarse:after:left-0 pointer-coarse:after:content-['']"
        >
          {label}
        </button>
        {remove}
      </span>
    );
  }

  return (
    <span title={title} className={frame}>
      {label}
      {remove}
    </span>
  );
}
