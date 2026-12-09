"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Suspense, type ReactNode } from "react";
import { FileText, LayoutDashboard, Palette, Plus, Settings2, UserRound, WifiOff } from "lucide-react";
import { Toaster, TooltipProvider } from "@/components/ui";
import { configureApiClient } from "@/lib/api-client";
import { useAiStatus } from "@/lib/hooks/use-ai-status";
import { isProfileUsable } from "@/lib/resume";
import { useAppStore, useHydrated, useStorageStatus } from "@/lib/store";
import { cn } from "@/lib/utils";

configureApiClient(() => {
  const s = useAppStore.getState().settings;
  return { apiKey: s.apiKey, accessCode: s.accessCode, model: s.model };
});

const NAV = [
  { href: "/", label: "Applications", short: "Home", icon: LayoutDashboard },
  { href: "/profile", label: "My profile", short: "Profile", icon: UserRound },
  { href: "/designs", label: "Designs", short: "Designs", icon: Palette },
  { href: "/settings", label: "Settings", short: "Settings", icon: Settings2 },
] as const;

function isActive(pathname: string | null, href: string): boolean {
  if (!pathname) return false;
  if (href === "/") return pathname === "/" || pathname.startsWith("/applications");
  return pathname === href || pathname.startsWith(href + "/");
}

function Logo() {
  return (
    <Link href="/" className="flex items-center gap-2.5 rounded-control px-1 py-1" aria-label="Applicable — home">
      <span className="grid size-9 place-items-center rounded-[0.7rem] bg-ink text-surface shadow-card">
        <FileText aria-hidden="true" className="size-[1.125rem]" />
      </span>
      <span className="text-display text-[1.375rem] leading-none text-ink">Applicable</span>
    </Link>
  );
}

function SideNav({ pathname }: { pathname: string | null }) {
  return (
    <nav aria-label="Main" className="flex flex-col gap-1">
      {NAV.map((item) => {
        const active = isActive(pathname, item.href);
        return (
          <Link
            key={item.href}
            href={item.href}
            aria-current={active ? "page" : undefined}
            className={cn(
              "flex h-10 items-center gap-3 rounded-control px-3 text-sm font-semibold transition-colors",
              active ? "bg-surface text-ink shadow-card" : "text-ink-muted hover:bg-ink/5 hover:text-ink",
            )}
          >
            <item.icon aria-hidden="true" className={cn("size-[1.125rem]", active && "text-accent")} />
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}

function BottomNav({ pathname }: { pathname: string | null }) {
  const left = NAV.slice(0, 2);
  const right = NAV.slice(2);
  const tab = (item: (typeof NAV)[number]) => {
    const active = isActive(pathname, item.href);
    return (
      <Link
        key={item.href}
        href={item.href}
        aria-current={active ? "page" : undefined}
        className={cn(
          "flex min-h-14 flex-1 flex-col items-center justify-center gap-1 text-[0.6875rem] font-semibold",
          active ? "text-accent-ink" : "text-ink-muted",
        )}
      >
        <item.icon aria-hidden="true" className="size-5" />
        {item.short}
      </Link>
    );
  };
  return (
    <nav
      aria-label="Main"
      className="fixed inset-x-0 bottom-0 z-40 flex items-stretch border-t border-line bg-surface/95 pb-[env(safe-area-inset-bottom)] backdrop-blur lg:hidden print:hidden"
    >
      {left.map(tab)}
      <div className="flex flex-1 items-center justify-center">
        <Link
          href="/new"
          aria-label="New application"
          className="grid size-12 -translate-y-3 place-items-center rounded-full bg-accent text-white shadow-raised ring-4 ring-canvas"
        >
          <Plus aria-hidden="true" className="size-6" />
        </Link>
      </div>
      {right.map(tab)}
    </nav>
  );
}

function SideNavWithPath() {
  return <SideNav pathname={usePathname()} />;
}
function BottomNavWithPath() {
  return <BottomNav pathname={usePathname()} />;
}

function SetupStatus() {
  const hydrated = useHydrated();
  const profile = useAppStore((s) => s.profile);
  const ai = useAiStatus();
  if (!hydrated) return null;
  const rows = [
    { ok: isProfileUsable(profile), label: isProfileUsable(profile) ? "Profile ready" : "Add your CV", href: "/profile" },
    { ok: ai.ready !== false, label: ai.ready === false ? "Connect Claude" : "AI connected", href: "/settings" },
  ];
  return (
    <div className="space-y-1.5 rounded-card border border-line bg-surface-soft p-3">
      {rows.map((row) => (
        <Link key={row.href} href={row.href} className="flex items-center gap-2.5 rounded-md px-1 py-1 text-[0.8125rem] font-semibold text-ink-soft hover:text-ink">
          <span className={cn("size-2 rounded-full", row.ok ? "bg-matched" : "bg-attention animate-pulse")} aria-hidden="true" />
          {row.label}
        </Link>
      ))}
    </div>
  );
}

function StorageBanner() {
  const status = useStorageStatus();
  if (!status.hydrated || (status.mode !== "memory" && !status.error)) return null;
  return (
    <div role="status" className="flex items-center gap-2.5 border-b border-attention-line bg-attention-soft px-4 py-2 text-[0.8125rem] font-medium text-attention-ink print:hidden">
      <WifiOff aria-hidden="true" className="size-4 shrink-0" />
      {status.error
        ? `Your latest changes could not be saved in this browser (${status.error}). Export a backup from Settings.`
        : "This browser is blocking storage, so your work will be lost when the tab closes. Export a backup from Settings before you leave."}
    </div>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  return (
    <TooltipProvider>
      <div className="min-h-dvh bg-canvas text-ink">
        <aside className="fixed inset-y-0 left-0 z-30 hidden w-60 flex-col gap-6 border-r border-line bg-canvas-deep/55 px-4 py-5 lg:flex print:hidden">
          <Logo />
          <Link
            href="/new"
            className="flex h-11 items-center justify-center gap-2 rounded-control bg-accent text-sm font-bold text-white shadow-card transition-colors hover:bg-accent-700"
          >
            <Plus aria-hidden="true" className="size-[1.125rem]" />
            New application
          </Link>
          <Suspense fallback={<SideNav pathname={null} />}>
            <SideNavWithPath />
          </Suspense>
          <div className="mt-auto space-y-3">
            <SetupStatus />
            <p className="px-1 text-[0.6875rem] leading-relaxed text-ink-faint">
              Your CV and applications are stored in this browser only.
            </p>
          </div>
        </aside>

        <div className="flex min-h-dvh flex-col lg:pl-60">
          <header className="sticky top-0 z-30 flex h-14 items-center justify-between border-b border-line bg-canvas/90 px-4 backdrop-blur lg:hidden print:hidden">
            <Logo />
          </header>
          <StorageBanner />
          <main className="flex-1 pb-24 lg:pb-0">{children}</main>
        </div>

        <Suspense fallback={<BottomNav pathname={null} />}>
          <BottomNavWithPath />
        </Suspense>
      </div>
      <Toaster />
    </TooltipProvider>
  );
}

/** Standard centred page container. */
export function PageContainer({ children, size = "lg", className }: { children: ReactNode; size?: "md" | "lg" | "xl"; className?: string }) {
  return (
    <div
      className={cn(
        "mx-auto w-full px-4 py-6 sm:px-8 sm:py-10",
        size === "md" && "max-w-3xl",
        size === "lg" && "max-w-5xl",
        size === "xl" && "max-w-7xl",
        className,
      )}
    >
      {children}
    </div>
  );
}
