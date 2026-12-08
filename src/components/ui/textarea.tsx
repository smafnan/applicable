"use client";

import { useCallback, useLayoutEffect, useRef, type ChangeEvent, type Ref, type TextareaHTMLAttributes } from "react";
import { cn } from "@/lib/utils";
import { useFieldControl } from "./field";
import { CONTROL_FRAME } from "./input";

export interface TextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  /** Grow with the content between `minRows` and `maxRows` instead of scrolling. */
  autoGrow?: boolean;
  minRows?: number;
  maxRows?: number;
  mono?: boolean;
  invalid?: boolean;
  /** Class for the outer frame. `className` goes to the `<textarea>`. */
  wrapperClassName?: string;
  ref?: Ref<HTMLTextAreaElement>;
}

function assignRef<T>(ref: Ref<T> | undefined, value: T | null): void {
  if (typeof ref === "function") ref(value);
  else if (ref) ref.current = value;
}

/** Multi-line text input with an optional auto-grow mode. Works inside `<Field>`. */
export function Textarea({
  autoGrow = false,
  minRows = 3,
  maxRows = 14,
  mono = false,
  invalid,
  className,
  wrapperClassName,
  ref,
  id,
  required,
  disabled,
  onChange,
  "aria-describedby": describedBy,
  "aria-invalid": ariaInvalid,
  ...props
}: TextareaProps) {
  const control = useFieldControl({ id, "aria-describedby": describedBy, "aria-invalid": ariaInvalid, required, disabled, invalid });
  const innerRef = useRef<HTMLTextAreaElement | null>(null);

  const resize = useCallback(() => {
    const element = innerRef.current;
    if (!element || !autoGrow) return;
    const style = window.getComputedStyle(element);
    const lineHeight = Number.parseFloat(style.lineHeight) || 22;
    const padding = Number.parseFloat(style.paddingTop) + Number.parseFloat(style.paddingBottom);
    element.style.height = "auto";
    const min = minRows * lineHeight + padding;
    const max = maxRows * lineHeight + padding;
    const next = Math.min(max, Math.max(min, element.scrollHeight));
    element.style.height = `${next}px`;
    element.style.overflowY = element.scrollHeight > max ? "auto" : "hidden";
  }, [autoGrow, minRows, maxRows]);

  useLayoutEffect(() => {
    resize();
  }, [resize, props.value]);

  const handleChange = (event: ChangeEvent<HTMLTextAreaElement>) => {
    onChange?.(event);
    resize();
  };

  return (
    <div className={cn("flex w-full", CONTROL_FRAME, wrapperClassName)}>
      <textarea
        ref={(node) => {
          innerRef.current = node;
          assignRef(ref, node);
        }}
        rows={minRows}
        onChange={handleChange}
        className={cn(
          "scrollbar-quiet block w-full min-w-0 bg-transparent px-3 py-2.5 text-base leading-relaxed text-ink outline-none placeholder:text-ink-faint md:text-sm md:leading-relaxed",
          "disabled:cursor-not-allowed disabled:text-ink-muted",
          autoGrow ? "resize-none" : "resize-y",
          mono && "font-mono text-[0.9375rem] md:text-[0.8125rem]",
          className,
        )}
        {...control}
        {...props}
      />
    </div>
  );
}
