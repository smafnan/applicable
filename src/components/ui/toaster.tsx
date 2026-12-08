"use client";

import { CircleAlert, CircleCheck, Info, TriangleAlert } from "lucide-react";
import { Toaster as SonnerToaster, toast } from "sonner";
import { Spinner } from "./spinner";

/**
 * Mounted once in the root layout. Anywhere in the app:
 *
 *   toast.success("Application deleted")
 *   toast.error("Couldn't reach the server", { description: "Check your connection and try again." })
 *   toast("Copied to clipboard", { action: { label: "Undo", onClick: … } })
 *   toast.promise(save(), { loading: "Saving…", success: "Saved", error: "Couldn't save" })
 */
export function Toaster() {
  return (
    <SonnerToaster
      position="bottom-right"
      gap={10}
      offset={{ bottom: 20, right: 20 }}
      mobileOffset={{ bottom: "calc(var(--shell-bottom-h) + 12px)", left: 12, right: 12 }}
      visibleToasts={4}
      duration={4500}
      containerAriaLabel="Notifications"
      icons={{
        success: <CircleCheck aria-hidden="true" className="size-[1.125rem] text-matched" />,
        info: <Info aria-hidden="true" className="size-[1.125rem] text-accent-600" />,
        warning: <TriangleAlert aria-hidden="true" className="size-[1.125rem] text-attention" />,
        error: <CircleAlert aria-hidden="true" className="size-[1.125rem] text-gap" />,
        loading: <Spinner size="sm" className="text-ink-muted" />,
      }}
      toastOptions={{
        unstyled: true,
        classNames: {
          toast:
            "pointer-events-auto flex w-full items-start gap-3 rounded-2xl border border-line bg-surface p-3.5 pr-4 font-sans text-sm text-ink shadow-overlay sm:w-[22.5rem]",
          content: "min-w-0 flex-1 space-y-0.5",
          title: "font-semibold leading-snug",
          description: "text-[0.8125rem] leading-relaxed text-ink-muted",
          icon: "mt-px flex size-5 shrink-0 items-center justify-center",
          actionButton:
            "shrink-0 self-center rounded-[0.625rem] bg-ink px-3 py-1.5 text-[0.8125rem] font-semibold text-white transition-colors hover:bg-ink-soft pointer-coarse:min-h-11",
          cancelButton:
            "shrink-0 self-center rounded-[0.625rem] px-2.5 py-1.5 text-[0.8125rem] font-semibold text-ink-muted transition-colors hover:bg-ink/6 hover:text-ink pointer-coarse:min-h-11",
          closeButton: "border-line! bg-surface! text-ink-muted!",
        },
      }}
    />
  );
}

export { toast };
