import { CircleAlert, CircleCheck, Info, Sparkles, TriangleAlert, X } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { TONE_SOFT, type Tone } from "./tones";

export type CalloutVariant = "info" | "success" | "warning" | "danger" | "ai";

const TONE_OF: Record<CalloutVariant, Tone> = {
  info: "accent",
  success: "matched",
  warning: "attention",
  danger: "gap",
  ai: "ai",
};

const ICONS: Record<CalloutVariant, typeof Info> = {
  info: Info,
  success: CircleCheck,
  warning: TriangleAlert,
  danger: CircleAlert,
  ai: Sparkles,
};

export interface CalloutProps {
  variant?: CalloutVariant;
  title?: ReactNode;
  children?: ReactNode;
  /** Replace the default icon. */
  icon?: ReactNode;
  /** A button or link shown under the text. */
  action?: ReactNode;
  /** Shows a dismiss button. */
  onDismiss?: () => void;
  /** `alert` interrupts screen readers (errors); `status` is polite; default is none (static content). */
  role?: "alert" | "status";
  className?: string;
}

/** An inline message block: explanation, success, warning, problem or AI note. */
export function Callout({ variant = "info", title, children, icon, action, onDismiss, role, className }: CalloutProps) {
  const Icon = ICONS[variant];
  return (
    <div role={role} className={cn("flex gap-3 rounded-card border p-4 text-sm", TONE_SOFT[TONE_OF[variant]], className)}>
      <span aria-hidden="true" className="mt-0.5 flex shrink-0 [&_svg]:size-[1.125rem]">
        {icon ?? <Icon />}
      </span>
      <div className="min-w-0 flex-1">
        {title ? <p className="font-semibold">{title}</p> : null}
        {children ? <div className={cn("leading-relaxed text-ink-soft", title && "mt-1")}>{children}</div> : null}
        {action ? <div className="mt-3 flex flex-wrap gap-2">{action}</div> : null}
      </div>
      {onDismiss ? (
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss"
          className="relative -mt-1 -mr-1 inline-flex size-8 shrink-0 items-center justify-center rounded-control opacity-70 transition-[background-color,opacity] hover:bg-current/10 hover:opacity-100 pointer-coarse:after:absolute pointer-coarse:after:-inset-1.5 pointer-coarse:after:content-['']"
        >
          <X aria-hidden="true" className="size-4" />
        </button>
      ) : null}
    </div>
  );
}
