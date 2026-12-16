import { Check, X } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { Spinner } from "./spinner";

export type StepStatus = "pending" | "active" | "done" | "error";

export interface StepItem {
  id: string;
  label: ReactNode;
  /** Secondary line (vertical layout only), e.g. what is happening right now or the error. */
  description?: ReactNode;
  status: StepStatus;
}

export interface StepperProps {
  steps: readonly StepItem[];
  /** `horizontal` for wizard headers, `vertical` for progress lists with descriptions. */
  orientation?: "horizontal" | "vertical";
  /** Show a spinner on the active step (work is running) instead of its number. */
  busy?: boolean;
  /** Names the sequence for assistive tech, e.g. "New application steps". */
  "aria-label": string;
  className?: string;
}

const STATUS_TEXT: Record<StepStatus, string> = {
  pending: "not started",
  active: "in progress",
  done: "completed",
  error: "failed",
};

function Marker({ status, index, busy }: { status: StepStatus; index: number; busy: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "relative flex size-7 shrink-0 items-center justify-center rounded-[2px] border text-xs font-bold transition-colors duration-200",
        status === "pending" && "border-line-strong bg-surface text-ink-muted",
        status === "active" && "border-accent-600 bg-accent-50 text-accent-700 ring-4 ring-accent-600/12",
        status === "done" && "border-matched bg-matched text-on-tone",
        status === "error" && "border-gap bg-gap text-on-tone",
      )}
    >
      {status === "done" ? (
        <Check className="size-4" strokeWidth={3} />
      ) : status === "error" ? (
        <X className="size-4" strokeWidth={3} />
      ) : status === "active" && busy ? (
        <Spinner size="xs" />
      ) : (
        index + 1
      )}
    </span>
  );
}

/**
 * Progress through a fixed sequence: wizard steps, or the stages of a running
 * generation (`busy` + `vertical`). Each step is pending, active, done or error.
 */
export function Stepper({ steps, orientation = "horizontal", busy = false, className, "aria-label": ariaLabel }: StepperProps) {
  if (orientation === "vertical") {
    return (
      <ol aria-label={ariaLabel} className={cn("flex flex-col", className)}>
        {steps.map((step, index) => {
          const last = index === steps.length - 1;
          return (
            <li key={step.id} aria-current={step.status === "active" ? "step" : undefined} className="flex gap-3.5">
              <div className="flex flex-col items-center">
                <Marker status={step.status} index={index} busy={busy} />
                {last ? null : (
                  <span
                    aria-hidden="true"
                    className={cn("my-1 w-px flex-1 transition-colors duration-300", step.status === "done" ? "bg-matched" : "bg-line-strong")}
                  />
                )}
              </div>
              <div className={cn("min-w-0 flex-1 pt-0.5", last ? "pb-0" : "pb-5")}>
                <p
                  className={cn(
                    "text-sm font-semibold",
                    step.status === "pending" ? "text-ink-muted" : step.status === "error" ? "text-gap-ink" : "text-ink",
                  )}
                >
                  {step.label}
                  <span className="sr-only"> ({STATUS_TEXT[step.status]})</span>
                </p>
                {step.description ? (
                  <p className={cn("mt-0.5 text-[0.8125rem] leading-relaxed", step.status === "error" ? "text-gap-ink" : "text-ink-muted")}>
                    {step.description}
                  </p>
                ) : null}
              </div>
            </li>
          );
        })}
      </ol>
    );
  }

  return (
    <ol aria-label={ariaLabel} className={cn("flex w-full items-start", className)}>
      {steps.map((step, index) => {
        const last = index === steps.length - 1;
        return (
          <li
            key={step.id}
            aria-current={step.status === "active" ? "step" : undefined}
            className={cn("flex min-w-0 items-start", last ? "flex-none" : "flex-1")}
          >
            <div className="flex min-w-0 flex-col items-center gap-2 sm:flex-row sm:gap-2.5">
              <Marker status={step.status} index={index} busy={busy} />
              <span
                className={cn(
                  "text-xs font-semibold whitespace-nowrap sm:text-[0.8125rem]",
                  step.status === "pending" ? "text-ink-muted" : step.status === "error" ? "text-gap-ink" : "text-ink",
                  step.status !== "active" && "max-sm:sr-only",
                )}
              >
                {step.label}
                <span className="sr-only"> ({STATUS_TEXT[step.status]})</span>
              </span>
            </div>
            {last ? null : (
              <span
                aria-hidden="true"
                className={cn(
                  "mx-2 mt-3.5 h-px min-w-4 flex-1 transition-colors duration-300 sm:mx-3",
                  step.status === "done" ? "bg-matched" : "bg-line-strong",
                )}
              />
            )}
          </li>
        );
      })}
    </ol>
  );
}
