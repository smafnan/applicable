import type { HTMLAttributes } from "react";
import { cn } from "@/lib/utils";

/** A keyboard key: `<Kbd>⌘</Kbd><Kbd>Enter</Kbd>`. */
export function Kbd({ className, ...props }: HTMLAttributes<HTMLElement>) {
  return (
    <kbd
      className={cn(
        "inline-flex h-5 min-w-5 items-center justify-center rounded-[3px] border border-line-strong bg-surface px-1.5 font-mono text-[0.6875rem] font-medium text-ink-soft",
        className,
      )}
      {...props}
    />
  );
}
