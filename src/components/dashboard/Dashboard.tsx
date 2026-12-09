"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { ArrowRight, Check, Copy, FileText, Link2, MoreHorizontal, Sparkles, TextCursorInput, Trash2 } from "lucide-react";
import { PageContainer } from "@/components/shell/AppShell";
import { saveJobDraft } from "@/components/wizard/NewApplication";
import { STATUS_LABEL } from "@/components/workspace/Workspace";
import {
  Badge,
  Button,
  Card,
  Chip,
  ConfirmDialog,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  EmptyState,
  IconButton,
  ScoreRing,
  Skeleton,
  Textarea,
  toast,
  type BadgeProps,
} from "@/components/ui";
import { scoreResume } from "@/lib/ats";
import { resolveDesign } from "@/lib/design/presets";
import { useAiStatus } from "@/lib/hooks/use-ai-status";
import { isProfileUsable } from "@/lib/resume";
import { useAppStore, useHydrated } from "@/lib/store";
import { APPLICATION_STATUSES, type Application, type ApplicationStatus } from "@/lib/types";
import { cn, countWords, formatRelativeTime, hostnameOf, looksLikeUrl } from "@/lib/utils";
import { activeFilter, type StatusFilter } from "./filter";

const STATUS_TONE: Record<ApplicationStatus, BadgeProps["tone"]> = {
  draft: "neutral",
  ready: "accent",
  applied: "close",
  interview: "ai",
  offer: "matched",
  rejected: "neutral",
};

function Composer() {
  const router = useRouter();
  const [input, setInput] = useState("");
  const trimmed = input.trim();
  const isLink = looksLikeUrl(trimmed);
  const go = () => {
    saveJobDraft({ input: trimmed, auto: isLink || trimmed.length >= 200 });
    router.push("/new");
  };
  return (
    <div className="overflow-hidden rounded-panel border border-line-strong bg-surface shadow-raised">
      <Textarea
        autoGrow
        minRows={4}
        maxRows={14}
        value={input}
        onChange={(e) => setInput(e.target.value)}
        onKeyDown={(e) => {
          if ((e.metaKey || e.ctrlKey) && e.key === "Enter" && trimmed) go();
        }}
        aria-label="Job link or job description"
        placeholder="Paste a job link, or the full job description…"
        wrapperClassName="border-0 shadow-none ring-0 focus-within:ring-0 rounded-none"
        className="p-5 text-base leading-relaxed sm:p-6 sm:text-[1.0625rem]"
      />
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line bg-surface-soft px-5 py-3.5 sm:px-6">
        <p className="flex items-center gap-2 text-[0.8125rem] font-semibold text-ink-muted">
          {isLink ? (
            <>
              <Link2 aria-hidden="true" className="size-4 text-accent" /> Link to {hostnameOf(trimmed)}
            </>
          ) : trimmed ? (
            <>
              <TextCursorInput aria-hidden="true" className="size-4 text-accent" /> {countWords(trimmed)} words
            </>
          ) : (
            "Works with a link or pasted text"
          )}
        </p>
        <Button variant="primary" size="lg" disabled={!trimmed} leadingIcon={<Sparkles aria-hidden="true" />} onClick={go}>
          Tailor my CV
        </Button>
      </div>
    </div>
  );
}

function SetupSteps({ profileReady, aiReady }: { profileReady: boolean; aiReady: boolean | null }) {
  const steps = [
    { done: profileReady, title: "Add your CV once", text: "Upload a PDF or Word file. It becomes your master profile — the single source of truth every application is written from.", href: "/profile", cta: "Add my CV" },
    { done: aiReady !== false, title: "Connect Claude", text: "Add an API key so Applicable can read postings and draft for you. It stays in this browser.", href: "/settings", cta: "Connect" },
    { done: false, title: "Paste a job", text: "Get a tailored CV and cover letter, an ATS match score, and an accuracy check on every claim.", href: "/new", cta: "Start" },
  ];
  const current = steps.findIndex((s) => !s.done);
  return (
    <ol className="grid gap-3 sm:grid-cols-3">
      {steps.map((step, i) => (
        <li key={step.title} className={cn("flex flex-col gap-3 rounded-card border p-4", i === current ? "border-accent-line bg-accent-soft/60" : "border-line bg-surface")}>
          <div className="flex items-center gap-2.5">
            <span className={cn("grid size-7 shrink-0 place-items-center rounded-full text-xs font-bold", step.done ? "bg-matched text-white" : i === current ? "bg-accent text-white" : "bg-neutral-soft text-neutral-ink")}>
              {step.done ? <Check aria-hidden="true" className="size-4" strokeWidth={3} /> : i + 1}
            </span>
            <h3 className="text-[0.9375rem] font-bold text-ink">{step.title}</h3>
          </div>
          <p className="flex-1 text-[0.8125rem] leading-relaxed text-ink-muted">{step.text}</p>
          {i === current && i < 2 ? (
            <Button asChild variant="primary" size="sm" className="self-start">
              <Link href={step.href}>{step.cta}</Link>
            </Button>
          ) : null}
        </li>
      ))}
    </ol>
  );
}

function ApplicationCard({ app, onDelete }: { app: Application; onDelete: (app: Application) => void }) {
  const router = useRouter();
  const customDesigns = useAppStore((s) => s.customDesigns);
  const score = useMemo(() => scoreResume(app.resume, app.analysis, { matches: app.matches, design: resolveDesign(app.designId, customDesigns) }).score, [app.resume, app.analysis, app.matches, app.designId, customDesigns]);
  const delta = app.baselineScore === null ? null : score - app.baselineScore;
  return (
    <Card padding="none" interactive className="group relative flex items-center gap-4 p-4 sm:p-5">
      <ScoreRing value={score} size={64} strokeWidth={6} label="ATS match score" animate={false} className="shrink-0" />
      <div className="min-w-0 flex-1 space-y-1.5">
        <h3 className="truncate text-[1.0625rem] leading-tight font-bold text-ink">
          <Link href={`/applications/${app.id}`} className="outline-none after:absolute after:inset-0 after:rounded-card focus-visible:after:ring-2 focus-visible:after:ring-accent">
            {app.analysis.title || "Untitled role"}
          </Link>
        </h3>
        <p className="truncate text-[0.8125rem] font-medium text-ink-muted">{[app.analysis.company, app.analysis.location].filter(Boolean).join(" · ") || "Company not stated"}</p>
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={STATUS_TONE[app.status]} size="sm" dot>
            {STATUS_LABEL[app.status]}
          </Badge>
          {delta !== null && delta > 0 ? (
            <Badge tone="matched" size="sm">
              +{delta} vs. your base CV
            </Badge>
          ) : null}
          {!app.coverLetter ? (
            <Badge tone="neutral" variant="outline" size="sm">
              No cover letter
            </Badge>
          ) : null}
          <span className="text-xs text-ink-faint">Edited {formatRelativeTime(app.updatedAt)}</span>
        </div>
      </div>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <IconButton aria-label={`Actions for ${app.analysis.title || "application"}`} variant="ghost" size="sm" className="relative z-10 shrink-0">
            <MoreHorizontal aria-hidden="true" />
          </IconButton>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-52">
          {APPLICATION_STATUSES.filter((s) => s !== app.status).map((s) => (
            <DropdownMenuItem key={s} onSelect={() => useAppStore.getState().updateApplication(app.id, (a) => ({ ...a, status: s }))}>
              Mark as {STATUS_LABEL[s].toLowerCase()}
            </DropdownMenuItem>
          ))}
          <DropdownMenuSeparator />
          <DropdownMenuItem
            icon={<Copy aria-hidden="true" />}
            onSelect={() => {
              const id = useAppStore.getState().duplicateApplication(app.id);
              if (id) router.push(`/applications/${id}`);
            }}
          >
            Duplicate
          </DropdownMenuItem>
          <DropdownMenuItem icon={<Trash2 aria-hidden="true" />} tone="danger" onSelect={() => onDelete(app)}>
            Delete
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </Card>
  );
}

export function Dashboard() {
  const hydrated = useHydrated();
  const profile = useAppStore((s) => s.profile);
  const applications = useAppStore((s) => s.applications);
  const ai = useAiStatus();
  const [chosenFilter, setFilter] = useState<StatusFilter>("all");
  const [toDelete, setToDelete] = useState<Application | null>(null);

  const profileReady = isProfileUsable(profile);
  const firstName = profile?.contact.fullName.trim().split(/\s+/)[0] ?? "";
  const counts = useMemo(() => {
    const map = new Map<ApplicationStatus, number>();
    for (const a of applications) map.set(a.status, (map.get(a.status) ?? 0) + 1);
    return map;
  }, [applications]);
  const filter = activeFilter(chosenFilter, counts);
  const visible = useMemo(
    () => [...applications].filter((a) => filter === "all" || a.status === filter).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
    [applications, filter],
  );
  const needsSetup = hydrated && (!profileReady || ai.ready === false || applications.length === 0);

  return (
    <PageContainer size="lg">
      <section className="mb-10 space-y-6 sm:mb-12">
        <div className="max-w-2xl space-y-3">
          <p className="text-eyebrow text-accent-ink">{hydrated && firstName ? `Welcome back, ${firstName}` : "Applicable"}</p>
          <h1 className="text-display text-[2.125rem] leading-[1.08] text-balance text-ink sm:text-[2.875rem]">
            Paste a job. Get an application that <em className="text-accent">fits</em>.
          </h1>
          <p className="max-w-xl text-[0.9375rem] leading-relaxed text-pretty text-ink-muted sm:text-base">
            A CV and cover letter rewritten in the posting’s own language, scored the way applicant tracking systems read them — and checked so nothing is ever invented.
          </p>
        </div>
        <Composer />
        {needsSetup ? <SetupSteps profileReady={profileReady} aiReady={ai.ready} /> : null}
      </section>

      <section className="space-y-5">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <h2 className="text-display text-[1.5rem] text-ink">Your applications</h2>
          {applications.length > 1 ? (
            <div className="flex flex-wrap gap-1.5">
              <Chip size="sm" tone="accent" variant={filter === "all" ? "soft" : "outline"} selected={filter === "all"} onClick={() => setFilter("all")}>
                All · {applications.length}
              </Chip>
              {APPLICATION_STATUSES.filter((s) => counts.get(s)).map((s) => (
                <Chip key={s} size="sm" tone="accent" variant={filter === s ? "soft" : "outline"} selected={filter === s} onClick={() => setFilter(s)}>
                  {STATUS_LABEL[s]} · {counts.get(s)}
                </Chip>
              ))}
            </div>
          ) : null}
        </div>

        {!hydrated ? (
          <div className="grid gap-3 md:grid-cols-2">
            <Skeleton className="h-28" />
            <Skeleton className="h-28" />
          </div>
        ) : applications.length === 0 ? (
          <EmptyState icon={<FileText aria-hidden="true" />} title="Nothing here yet" framed action={<Button asChild variant="primary" trailingIcon={<ArrowRight aria-hidden="true" />}><Link href="/new">Start your first application</Link></Button>}>
            Every job you tailor for is saved here with its CV, cover letter and match score.
          </EmptyState>
        ) : (
          <ul className="grid gap-3 md:grid-cols-2">
            {visible.map((app) => (
              <li key={app.id}>
                <ApplicationCard app={app} onDelete={setToDelete} />
              </li>
            ))}
          </ul>
        )}
      </section>

      <ConfirmDialog
        open={!!toDelete}
        onOpenChange={(o) => !o && setToDelete(null)}
        tone="danger"
        title="Delete this application?"
        description={`The tailored CV and cover letter for “${toDelete?.analysis.title || "this job"}” will be removed from this browser. This cannot be undone.`}
        confirmLabel="Delete application"
        onConfirm={() => {
          if (toDelete) useAppStore.getState().removeApplication(toDelete.id);
          toast.success("Application deleted");
        }}
      />
    </PageContainer>
  );
}
