"use client";

import { Tooltip as TooltipPrimitive } from "radix-ui";
import type { ReactElement, ReactNode } from "react";
import { cn } from "@/lib/utils";

/** Mounted once by the app shell; needed above any `<Tooltip>`. */
export function TooltipProvider({ children }: { children: ReactNode }) {
  return (
    <TooltipPrimitive.Provider delayDuration={350} skipDelayDuration={200}>
      {children}
    </TooltipPrimitive.Provider>
  );
}

export interface TooltipProps {
  /** Short plain-language hint. When empty the child renders without a tooltip. */
  content: ReactNode;
  /** A single focusable element (button, link). */
  children: ReactElement;
  side?: "top" | "right" | "bottom" | "left";
  align?: "start" | "center" | "end";
  /** Keep the tooltip closed, e.g. while a menu from the same trigger is open. */
  disabled?: boolean;
}

/**
 * A hover/focus hint for icon-only controls. Never put essential information
 * only in a tooltip — touch users will not see it.
 */
export function Tooltip({ content, children, side = "top", align = "center", disabled = false }: TooltipProps) {
  if (!content) return children;
  return (
    <TooltipPrimitive.Root open={disabled ? false : undefined}>
      <TooltipPrimitive.Trigger asChild>{children}</TooltipPrimitive.Trigger>
      <TooltipPrimitive.Portal>
        <TooltipPrimitive.Content
          side={side}
          align={align}
          sideOffset={6}
          collisionPadding={8}
          className={cn(
            "z-[60] max-w-64 rounded-[0.625rem] bg-ink px-2.5 py-1.5 text-xs leading-snug font-medium text-white shadow-raised select-none",
            "origin-(--radix-tooltip-content-transform-origin) animate-fade-in",
          )}
        >
          {content}
        </TooltipPrimitive.Content>
      </TooltipPrimitive.Portal>
    </TooltipPrimitive.Root>
  );
}
