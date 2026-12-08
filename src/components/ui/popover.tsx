"use client";

import { Popover as PopoverPrimitive } from "radix-ui";
import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

export const Popover = PopoverPrimitive.Root;
/** Use with `asChild` around a `<Button>` or `<IconButton>`. */
export const PopoverTrigger = PopoverPrimitive.Trigger;
export const PopoverAnchor = PopoverPrimitive.Anchor;
export const PopoverClose = PopoverPrimitive.Close;

export interface PopoverContentProps extends ComponentProps<typeof PopoverPrimitive.Content> {
  /** Show a small arrow pointing at the trigger. */
  arrow?: boolean;
}

/** Floating panel for small, non-blocking interactions (filters, explanations, quick edits). */
export function PopoverContent({
  arrow = false,
  className,
  sideOffset = 8,
  align = "center",
  collisionPadding = 12,
  children,
  ...props
}: PopoverContentProps) {
  return (
    <PopoverPrimitive.Portal>
      <PopoverPrimitive.Content
        sideOffset={sideOffset}
        align={align}
        collisionPadding={collisionPadding}
        className={cn(
          "z-50 w-80 max-w-[calc(100vw-1.5rem)] rounded-card border border-line bg-surface p-4 text-sm text-ink shadow-overlay outline-none",
          "origin-(--radix-popover-content-transform-origin) data-[state=open]:animate-pop-in data-[state=closed]:animate-pop-out",
          className,
        )}
        {...props}
      >
        {children}
        {arrow ? <PopoverPrimitive.Arrow width={14} height={7} className="fill-surface drop-shadow-[0_1px_0_var(--color-line)]" /> : null}
      </PopoverPrimitive.Content>
    </PopoverPrimitive.Portal>
  );
}
