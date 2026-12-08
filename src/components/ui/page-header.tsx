import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export interface PageHeaderProps {
  title: ReactNode;
  description?: ReactNode;
  /** Small overline above the title. */
  eyebrow?: ReactNode;
  /** Buttons on the right (they wrap under the title on phones). */
  actions?: ReactNode;
  /** Optional back link shown above the title. */
  back?: { href: string; label: string };
  /** Extra row under the header (tabs, filters, status). */
  children?: ReactNode;
  className?: string;
}

/** The title block at the top of every screen. Renders the page's `<h1>`. */
export function PageHeader({ title, description, eyebrow, actions, back, children, className }: PageHeaderProps) {
  return (
    <header className={cn("mb-6 space-y-4 sm:mb-8", className)}>
      {back ? (
        <Link
          href={back.href}
          className="-ml-1 inline-flex min-h-8 items-center gap-1.5 rounded-md px-1 text-[0.8125rem] font-semibold text-ink-muted transition-colors hover:text-ink pointer-coarse:min-h-11"
        >
          <ArrowLeft aria-hidden="true" className="size-4" />
          {back.label}
        </Link>
      ) : null}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between sm:gap-6">
        <div className="min-w-0 space-y-2">
          {eyebrow ? <p className="text-eyebrow text-accent-ink">{eyebrow}</p> : null}
          <h1 className="text-display text-[1.875rem] text-balance text-ink sm:text-[2.25rem]">{title}</h1>
          {description ? (
            <p className="max-w-2xl text-[0.9375rem] leading-relaxed text-pretty text-ink-muted">{description}</p>
          ) : null}
        </div>
        {actions ? <div className="flex shrink-0 flex-wrap items-center gap-2.5">{actions}</div> : null}
      </div>
      {children}
    </header>
  );
}
