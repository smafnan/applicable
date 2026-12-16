"use client";

import { Dialog as DialogPrimitive } from "radix-ui";
import { X } from "lucide-react";
import type { ComponentProps, HTMLAttributes, ReactNode } from "react";
import { cn } from "@/lib/utils";

/** Root: `<Dialog open onOpenChange>` (controlled) or uncontrolled with a `<DialogTrigger>`. */
export const Dialog = DialogPrimitive.Root;
/** Use with `asChild` around a `<Button>`. */
export const DialogTrigger = DialogPrimitive.Trigger;
/** Use with `asChild` around a `<Button>` to close the dialog. */
export const DialogClose = DialogPrimitive.Close;

const WIDTHS = { sm: "max-w-md", md: "max-w-lg", lg: "max-w-2xl", xl: "max-w-4xl" } as const;

export interface DialogContentProps extends Omit<ComponentProps<typeof DialogPrimitive.Content>, "title"> {
  size?: keyof typeof WIDTHS;
  /** Hide the corner close button (the dialog must then offer its own way out). */
  hideClose?: boolean;
  children: ReactNode;
}

/**
 * The dialog surface. Always include a `<DialogTitle>` (wrap it in `sr-only` if it
 * should not be visible). Layout: `DialogHeader`, `DialogBody`, `DialogFooter`.
 */
export function DialogContent({ size = "md", hideClose = false, className, children, ...props }: DialogContentProps) {
  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay
        className={cn(
          "fixed inset-0 z-50 grid place-items-end overflow-y-auto bg-scrim/45 p-3 backdrop-blur-[2px] sm:place-items-center sm:p-6",
          "data-[state=open]:animate-fade-in data-[state=closed]:animate-fade-out",
        )}
      >
        <DialogPrimitive.Content
          className={cn(
            "relative flex max-h-[calc(100dvh-1.5rem)] w-full flex-col overflow-hidden rounded-panel border border-line bg-surface shadow-overlay outline-none sm:max-h-[calc(100dvh-3rem)]",
            "data-[state=open]:animate-pop-in data-[state=closed]:animate-pop-out",
            "mb-[env(safe-area-inset-bottom,0px)] sm:mb-0",
            WIDTHS[size],
            "max-sm:max-w-none",
            className,
          )}
          {...props}
        >
          {children}
          {hideClose ? null : (
            <DialogPrimitive.Close
              aria-label="Close"
              className="absolute top-3.5 right-3.5 inline-flex size-9 items-center justify-center rounded-control text-ink-muted transition-colors hover:bg-ink/6 hover:text-ink pointer-coarse:size-11 pointer-coarse:top-2.5 pointer-coarse:right-2.5"
            >
              <X aria-hidden="true" className="size-[1.125rem]" />
            </DialogPrimitive.Close>
          )}
        </DialogPrimitive.Content>
      </DialogPrimitive.Overlay>
    </DialogPrimitive.Portal>
  );
}

export function DialogHeader({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("shrink-0 space-y-1.5 px-6 pt-6 pr-14 pb-1", className)} {...props} />;
}

export function DialogTitle({ className, ...props }: ComponentProps<typeof DialogPrimitive.Title>) {
  return <DialogPrimitive.Title className={cn("text-display text-[1.375rem] text-ink", className)} {...props} />;
}

export function DialogDescription({ className, ...props }: ComponentProps<typeof DialogPrimitive.Description>) {
  return <DialogPrimitive.Description className={cn("text-sm leading-relaxed text-ink-muted", className)} {...props} />;
}

/** Scrollable middle section. */
export function DialogBody({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("scrollbar-quiet min-h-0 flex-1 overflow-y-auto px-6 py-4", className)} {...props} />;
}

/** Action row: buttons stack full-width on phones, sit right-aligned on larger screens. */
export function DialogFooter({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        "flex shrink-0 flex-col-reverse gap-2.5 px-6 pt-3 pb-6 sm:flex-row sm:items-center sm:justify-end [&>*]:max-sm:w-full",
        className,
      )}
      {...props}
    />
  );
}
