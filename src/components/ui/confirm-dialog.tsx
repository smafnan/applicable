"use client";

import { AlertDialog } from "radix-ui";
import { CircleHelp, TriangleAlert } from "lucide-react";
import { useId, useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { Button } from "./button";
import { Input } from "./input";

export interface ConfirmDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: ReactNode;
  description?: ReactNode;
  /** Says what happens, e.g. "Delete application". */
  confirmLabel: string;
  cancelLabel?: string;
  /** `danger` for destructive actions (rose button, focus starts on Cancel). */
  tone?: "default" | "danger";
  /** May return a promise; the dialog shows progress and closes when it settles. Throw to keep it open. */
  onConfirm: () => void | Promise<void>;
  /** Require the user to type this exact word before the confirm button enables. */
  typeToConfirm?: string;
  /** Extra content between the description and the buttons. */
  children?: ReactNode;
}

/**
 * A blocking "are you sure?" dialog for actions that cannot be undone.
 *
 *   <ConfirmDialog open={open} onOpenChange={setOpen} tone="danger"
 *     title="Delete this application?" description="This cannot be undone."
 *     confirmLabel="Delete application" onConfirm={() => remove(id)} />
 */
export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel,
  cancelLabel = "Cancel",
  tone = "default",
  onConfirm,
  typeToConfirm,
  children,
}: ConfirmDialogProps) {
  const [pending, setPending] = useState(false);
  const [typed, setTyped] = useState("");
  const inputId = useId();
  const danger = tone === "danger";
  const unlocked = !typeToConfirm || typed.trim().toLowerCase() === typeToConfirm.toLowerCase();

  const handleOpenChange = (next: boolean) => {
    if (pending) return;
    if (!next) setTyped("");
    onOpenChange(next);
  };

  const handleConfirm = async () => {
    if (!unlocked || pending) return;
    try {
      setPending(true);
      await onConfirm();
      setTyped("");
      onOpenChange(false);
    } catch {
      // The caller reports the failure (toast or inline); the dialog stays open for another try.
    } finally {
      setPending(false);
    }
  };

  return (
    <AlertDialog.Root open={open} onOpenChange={handleOpenChange}>
      <AlertDialog.Portal>
        <AlertDialog.Overlay
          className={cn(
            "fixed inset-0 z-50 grid place-items-end overflow-y-auto bg-scrim/45 p-3 backdrop-blur-[2px] sm:place-items-center sm:p-6",
            "data-[state=open]:animate-fade-in data-[state=closed]:animate-fade-out",
          )}
        >
          <AlertDialog.Content
            className={cn(
              "relative w-full max-w-md rounded-panel border border-line bg-surface p-6 shadow-overlay outline-none max-sm:max-w-none",
              "mb-[env(safe-area-inset-bottom,0px)] sm:mb-0",
              "data-[state=open]:animate-pop-in data-[state=closed]:animate-pop-out",
            )}
          >
            <div className="flex items-start gap-4">
              <span
                aria-hidden="true"
                className={cn(
                  "flex size-10 shrink-0 items-center justify-center rounded-card border",
                  danger ? "border-gap-line bg-gap-soft text-gap-ink" : "border-accent-line bg-accent-soft text-accent-ink",
                )}
              >
                {danger ? <TriangleAlert className="size-5" /> : <CircleHelp className="size-5" />}
              </span>
              <div className="min-w-0 flex-1 space-y-1.5 pt-0.5">
                <AlertDialog.Title className="text-display text-xl text-ink">{title}</AlertDialog.Title>
                {description ? (
                  <AlertDialog.Description className="text-sm leading-relaxed text-ink-muted">
                    {description}
                  </AlertDialog.Description>
                ) : null}
              </div>
            </div>

            {children ? <div className="mt-4">{children}</div> : null}

            {typeToConfirm ? (
              <div className="mt-5 space-y-2">
                <label htmlFor={inputId} className="block text-sm text-ink-soft">
                  Type <span className="font-mono font-semibold text-ink">{typeToConfirm}</span> to confirm
                </label>
                <Input
                  id={inputId}
                  value={typed}
                  onChange={(event) => setTyped(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") void handleConfirm();
                  }}
                  autoComplete="off"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  mono
                />
              </div>
            ) : null}

            <div className="mt-6 flex flex-col-reverse gap-2.5 sm:flex-row sm:justify-end">
              <AlertDialog.Cancel asChild>
                <Button variant="secondary" disabled={pending} className="max-sm:w-full">
                  {cancelLabel}
                </Button>
              </AlertDialog.Cancel>
              <Button
                variant={danger ? "danger" : "primary"}
                loading={pending}
                disabled={!unlocked}
                onClick={() => void handleConfirm()}
                className="max-sm:w-full"
              >
                {confirmLabel}
              </Button>
            </div>
          </AlertDialog.Content>
        </AlertDialog.Overlay>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}
