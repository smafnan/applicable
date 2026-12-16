"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Suspense, useRef, type ReactNode, type RefObject } from "react";
import { ChartNoAxesColumn, LayoutDashboard, Palette, Plus, Settings2, UserRound, WifiOff } from "lucide-react";
import { Toaster, TooltipProvider } from "@/components/ui";
import { configureApiClient } from "@/lib/api-client";
import { engineLine } from "@/lib/engine-labels";
import { useAiStatus } from "@/lib/hooks/use-ai-status";
import { useLook } from "@/lib/hooks/use-look";
import { isProfileUsable } from "@/lib/resume";
import { useAppStore, useHydrated, useStorageStatus } from "@/lib/store";
import { cn } from "@/lib/utils";
import { LookMenu, LookSwitch } from "./LookSwitch";
import { usePageMotion } from "./page-motion";

configureApiClient(() => {
  const s = useAppStore.getState().settings;
  return { apiKey: s.apiKey, accessCode: s.accessCode, model: s.model, engine: s.engine, localModel: s.localModel, gptModel: s.gptModel };
});

const NAV = [
  { href: "/", label: "Applications", short: "Home", icon: LayoutDashboard },
  { href: "/tracker", label: "Tracker", short: "Tracker", icon: ChartNoAxesColumn },
  { href: "/profile", label: "My profile", short: "Profile", icon: UserRound },
  { href: "/designs", label: "Designs", short: "Designs", icon: Palette },
  { href: "/settings", label: "Settings", short: "Settings", icon: Settings2 },
] as const;

/**
 * The colour language of the whole app, printed like the control strip at the
 * edge of a proof sheet. Every screen uses these colours for these meanings.
 */
const COLOUR_KEY = [
  { swatch: "bg-ask", label: "The job asks" },
  { swatch: "bg-you", label: "Yours" },
  { swatch: "bg-matched", label: "Match" },
  { swatch: "bg-close", label: "Close match" },
  { swatch: "bg-ai", label: "AI-written" },
  { swatch: "bg-attention", label: "Check this" },
  { swatch: "bg-gap", label: "Gap" },
] as const;

function isActive(pathname: string | null, href: string): boolean {
  if (!pathname) return false;
  if (href === "/") return pathname === "/" || pathname.startsWith("/applications");
  return pathname === href || pathname.startsWith(href + "/");
}

/**
 * The mark: the posting's plate and yours, overprinted. The looks redraw it
 * from the same two plates (a planet and its moon, a hi-vis tag, a line bullet).
 * The `shell-*` classes throughout are hooks for the looks' stylesheets.
 */
function Logo() {
  return (
    <Link href="/" className="shell-logo flex items-center gap-2.5 rounded-control px-1 py-1" aria-label="Applicable — home">
      <span aria-hidden="true" className="shell-logo-mark relative isolate block size-7 shrink-0">
        <span className="shell-plate-ask absolute top-0 left-0 size-[1.125rem] rounded-[1px] bg-ask" />
        <span className="shell-plate-you absolute right-0 bottom-0 size-[1.125rem] rounded-[1px] bg-you mix-blend-multiply" />
      </span>
      <span className="shell-wordmark text-[1.3125rem] leading-none font-[760] tracking-[-0.04em] text-ink">Applicable</span>
    </Link>
  );
}

function SideNav({ pathname }: { pathname: string | null }) {
  return (
    <nav aria-label="Main" className="flex flex-col gap-0.5">
      {NAV.map((item) => {
        const active = isActive(pathname, item.href);
        return (
          <Link
            key={item.href}
            href={item.href}
            aria-current={active ? "page" : undefined}
            className={cn(
              "shell-link flex h-10 items-center gap-3 rounded-control px-3 text-sm transition-colors duration-150",
              active ? "bg-surface font-bold text-ink shadow-card" : "font-medium text-ink-muted hover:bg-ink/6 hover:text-ink",
            )}
          >
            <item.icon aria-hidden="true" className="size-[1.125rem]" strokeWidth={active ? 2.25 : 1.75} />
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}

function BottomNav({ pathname }: { pathname: string | null }) {
  // Applications and the tracker on the left of the plus; the rest on the right.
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
          "shell-tab flex min-h-14 flex-1 flex-col items-center justify-center gap-1 text-[0.6875rem]",
          active ? "font-bold text-ink" : "font-medium text-ink-muted",
        )}
      >
        <item.icon aria-hidden="true" className="size-5" strokeWidth={active ? 2.25 : 1.75} />
        {item.short}
      </Link>
    );
  };
  return (
    <nav
      aria-label="Main"
      className="shell-bottom fixed inset-x-0 bottom-0 z-40 flex items-stretch border-t border-line-strong bg-surface pb-[env(safe-area-inset-bottom)] lg:hidden print:hidden"
    >
      {left.map(tab)}
      <div className="flex flex-1 items-center justify-center">
        <Link
          href="/new"
          aria-label="New application"
          className="shell-new-fab grid size-12 -translate-y-3 place-items-center rounded-button bg-accent text-on-accent shadow-raised ring-4 ring-canvas"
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
  const localModel = useAppStore((s) => s.settings.localModel);
  const ai = useAiStatus();
  if (!hydrated) return null;
  const profileReady = isProfileUsable(profile);
  const rows = [
    { ok: profileReady, label: profileReady ? "Profile ready" : "Add your CV", href: "/profile" },
    { ok: ai.ready !== false, label: engineLine(ai, localModel), href: "/settings" },
  ];
  return (
    <ul className="space-y-0.5">
      {rows.map((row) => (
        <li key={row.href}>
          <Link
            href={row.href}
            className="shell-status flex min-h-8 items-center gap-2.5 rounded-control px-2 text-[0.8125rem] font-semibold text-ink-soft transition-colors duration-150 hover:bg-ink/6 hover:text-ink"
          >
            <span className={cn("size-2 shrink-0 rounded-[1px]", row.ok ? "bg-matched" : "bg-attention")} aria-hidden="true" />
            <span className="truncate">{row.label}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

function ColourKey() {
  return (
    <div className="shell-key">
      <div aria-hidden="true" className="flex h-2 overflow-hidden rounded-[1px]">
        {COLOUR_KEY.map((entry) => (
          <span key={entry.label} className={cn("flex-1", entry.swatch)} />
        ))}
      </div>
      <p className="mt-2.5 text-[0.6875rem] font-bold text-ink-soft">How to read the colours</p>
      <ul className="mt-1.5 grid grid-cols-2 gap-x-3 gap-y-1">
        {COLOUR_KEY.map((entry) => (
          <li key={entry.label} className="flex items-center gap-1.5 text-[0.6875rem] leading-tight font-medium text-ink-muted">
            <span aria-hidden="true" className={cn("size-2 shrink-0 rounded-[1px]", entry.swatch)} />
            {entry.label}
          </li>
        ))}
      </ul>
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

/** Page motion needs the path; reading it needs a Suspense boundary of its own. */
function PageMotionWithPath({ mainRef, shellRef }: { mainRef: RefObject<HTMLElement | null>; shellRef: RefObject<HTMLDivElement | null> }) {
  const [look] = useLook();
  usePageMotion(mainRef, shellRef, look, usePathname());
  return null;
}

export function AppShell({ children }: { children: ReactNode }) {
  const mainRef = useRef<HTMLElement>(null);
  const shellRef = useRef<HTMLDivElement>(null);
  return (
    <TooltipProvider>
      <div ref={shellRef} className="app-shell min-h-dvh bg-canvas text-ink">
        <aside className="shell-side fixed inset-y-0 left-0 z-30 hidden w-60 flex-col gap-6 overflow-y-auto border-r border-line-strong/70 bg-canvas px-4 py-5 scrollbar-quiet lg:flex print:hidden">
          <Logo />
          <Link
            href="/new"
            className="shell-new flex h-11 shrink-0 items-center justify-center gap-2 rounded-button bg-accent text-sm font-bold text-on-accent shadow-card transition-colors duration-150 hover:bg-accent-700"
          >
            <Plus aria-hidden="true" className="size-[1.125rem]" />
            New application
          </Link>
          <Suspense fallback={<SideNav pathname={null} />}>
            <SideNavWithPath />
          </Suspense>
          <div className="mt-auto space-y-5">
            <LookSwitch />
            <SetupStatus />
            <ColourKey />
            <p className="shell-note text-[0.6875rem] leading-relaxed text-ink-faint">Your CV and applications are stored in this browser only.</p>
          </div>
        </aside>

        <div className="shell-body flex min-h-dvh flex-col lg:pl-60">
          <header className="shell-top sticky top-0 z-30 flex h-14 items-center justify-between border-b border-line-strong/70 bg-canvas px-4 lg:hidden print:hidden">
            <Logo />
            <LookMenu />
          </header>
          <StorageBanner />
          <main ref={mainRef} className="shell-main flex-1 pb-24 lg:pb-0">
            {children}
          </main>
        </div>
        <Suspense fallback={null}>
          <PageMotionWithPath mainRef={mainRef} shellRef={shellRef} />
        </Suspense>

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
      data-page=""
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
