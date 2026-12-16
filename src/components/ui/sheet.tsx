"use client";

import { Dialog as DialogPrimitive } from "radix-ui";
import { X } from "lucide-react";
import type { ComponentProps, HTMLAttributes, ReactNode } from "react";
import { cn } from "@/lib/utils";

/** Root: `<Sheet open onOpenChange>` (controlled) or uncontrolled with a `<SheetTrigger>`. */
export const Sheet = DialogPrimitive.Root;
/** Use with `asChild` around a `<Button>`. */
export const SheetTrigger = DialogPrimitive.Trigger;
/** Use with `asChild` around a `<Button>` to close the sheet. */
export const SheetClose = DialogPrimitive.Close;

const WIDTHS = { sm: "sm:w-[24rem]", md: "sm:w-[30rem]", lg: "sm:w-[40rem]" } as const;

export interface SheetContentProps extends Omit<ComponentProps<typeof DialogPrimitive.Content>, "title"> {
  /** Drawer width on tablets and desktop. On phones the sheet always rises from the bottom, full width. */
  size?: keyof typeof WIDTHS;
  hideClose?: boolean;
  children: ReactNode;
}

/**
 * A panel for secondary tasks: a side drawer from the right on larger screens,
 * a bottom sheet on phones. Layout: `SheetHeader`, `SheetBody`, `SheetFooter`.
 * Always include a `<SheetTitle>`.
 */
export function SheetContent({ size = "md", hideClose = false, className, children, ...props }: SheetContentProps) {
  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-scrim/45 backdrop-blur-[2px] data-[state=open]:animate-fade-in data-[state=closed]:animate-fade-out" />
      <DialogPrimitive.Content
        className={cn(
          "fixed z-50 flex flex-col overflow-hidden border-line bg-surface shadow-overlay outline-none",
          // phones: bottom sheet
          "inset-x-0 bottom-0 max-h-[92dvh] rounded-t-panel border-t",
          "data-[state=open]:animate-sheet-in-bottom data-[state=closed]:animate-sheet-out-bottom",
          // sm and up: right-hand drawer
          "sm:inset-x-auto sm:inset-y-0 sm:right-0 sm:max-h-none sm:max-w-[calc(100vw-3rem)] sm:rounded-none sm:rounded-l-panel sm:border-t-0 sm:border-l",
          "sm:data-[state=open]:animate-sheet-in-right sm:data-[state=closed]:animate-sheet-out-right",
          WIDTHS[size],
          className,
        )}
        {...props}
      >
        <span aria-hidden="true" className="mx-auto mt-2.5 h-1 w-10 shrink-0 rounded-full bg-line-strong sm:hidden" />
        {children}
        {hideClose ? null : (
          <DialogPrimitive.Close
            aria-label="Close"
            className="absolute top-4 right-4 inline-flex size-9 items-center justify-center rounded-control text-ink-muted transition-colors hover:bg-ink/6 hover:text-ink pointer-coarse:size-11 pointer-coarse:top-3 pointer-coarse:right-3"
          >
            <X aria-hidden="true" className="size-[1.125rem]" />
          </DialogPrimitive.Close>
        )}
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  );
}

export function SheetHeader({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("shrink-0 space-y-1.5 border-b border-line px-6 pt-4 pr-16 pb-4 sm:pt-6", className)} {...props} />;
}

export function SheetTitle({ className, ...props }: ComponentProps<typeof DialogPrimitive.Title>) {
  return <DialogPrimitive.Title className={cn("text-display text-[1.375rem] text-ink", className)} {...props} />;
}

export function SheetDescription({ className, ...props }: ComponentProps<typeof DialogPrimitive.Description>) {
  return <DialogPrimitive.Description className={cn("text-sm leading-relaxed text-ink-muted", className)} {...props} />;
}

/** Scrollable middle section. */
export function SheetBody({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("scrollbar-quiet min-h-0 flex-1 overflow-y-auto px-6 py-5", className)} {...props} />;
}

/** Sticky action row at the bottom; respects the phone's home-indicator inset. */
export function SheetFooter({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        "flex shrink-0 flex-col-reverse gap-2.5 border-t border-line bg-surface-soft px-6 pt-4 pb-[calc(1rem+env(safe-area-inset-bottom,0px))] sm:flex-row sm:justify-end [&>*]:max-sm:w-full",
        className,
      )}
      {...props}
    />
  );
}
