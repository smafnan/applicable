"use client";

import { Tabs as TabsPrimitive } from "radix-ui";
import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

/** Root: `<Tabs value onValueChange>` (controlled) or `<Tabs defaultValue>`. */
export function Tabs({ className, ...props }: ComponentProps<typeof TabsPrimitive.Root>) {
  return <TabsPrimitive.Root className={cn("flex flex-col", className)} {...props} />;
}

export interface TabsListProps extends ComponentProps<typeof TabsPrimitive.List> {
  /** `underline` for page-level sections, `pill` for compact view switchers. */
  variant?: "underline" | "pill";
  /** Stretch the triggers to share the full width equally. */
  fill?: boolean;
}

export function TabsList({ variant = "underline", fill = false, className, ...props }: TabsListProps) {
  return (
    <TabsPrimitive.List
      data-variant={variant}
      data-fill={fill || undefined}
      className={cn(
        "group/tabs scrollbar-quiet flex max-w-full shrink-0 overflow-x-auto",
        variant === "underline"
          ? "gap-5 shadow-[inset_0_-1px_0_var(--color-line)]"
          : "gap-1 self-start rounded-[0.875rem] border border-line bg-surface-sunken p-1 data-fill:self-stretch",
        className,
      )}
      {...props}
    />
  );
}

export function TabsTrigger({ className, ...props }: ComponentProps<typeof TabsPrimitive.Trigger>) {
  return (
    <TabsPrimitive.Trigger
      className={cn(
        "relative inline-flex shrink-0 items-center justify-center gap-2 font-semibold whitespace-nowrap text-ink-muted select-none",
        "transition-[color,background-color,box-shadow] duration-150 ease-soft hover:text-ink disabled:pointer-events-none disabled:opacity-45",
        "focus-visible:-outline-offset-2 [&_svg]:size-4 [&_svg]:shrink-0 group-data-fill/tabs:flex-1",
        // underline
        "group-data-[variant=underline]/tabs:h-11 group-data-[variant=underline]/tabs:border-b-2 group-data-[variant=underline]/tabs:border-transparent group-data-[variant=underline]/tabs:px-0.5 group-data-[variant=underline]/tabs:text-sm",
        "group-data-[variant=underline]/tabs:rounded-t-md group-data-[variant=underline]/tabs:data-[state=active]:border-accent-600 group-data-[variant=underline]/tabs:data-[state=active]:text-ink",
        // pill
        "group-data-[variant=pill]/tabs:h-8 group-data-[variant=pill]/tabs:rounded-[0.625rem] group-data-[variant=pill]/tabs:px-3 group-data-[variant=pill]/tabs:text-[0.8125rem] pointer-coarse:group-data-[variant=pill]/tabs:h-10",
        "group-data-[variant=pill]/tabs:data-[state=active]:bg-surface group-data-[variant=pill]/tabs:data-[state=active]:text-ink group-data-[variant=pill]/tabs:data-[state=active]:shadow-card",
        className,
      )}
      {...props}
    />
  );
}

export function TabsContent({ className, ...props }: ComponentProps<typeof TabsPrimitive.Content>) {
  return <TabsPrimitive.Content className={cn("mt-5 rounded-lg outline-offset-4", className)} {...props} />;
}
