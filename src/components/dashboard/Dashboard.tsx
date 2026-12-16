"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState, type ReactNode } from "react";
import { ArrowRight, Check, Copy, FileText, MoreHorizontal, Trash2 } from "lucide-react";
import { PageContainer } from "@/components/shell/AppShell";
import { saveJobDraft } from "@/components/wizard/NewApplication";
import { STATUS_LABEL } from "@/components/workspace/Workspace";
import {
  Badge,
  Button,
  Chip,
  ConfirmDialog,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  EmptyState,
  IconButton,
  Kbd,
  ScoreRing,
  Skeleton,
  Textarea,
  toast,
  type BadgeProps,
} from "@/components/ui";
import { scoreResume } from "@/lib/ats";
import { resolveDesign } from "@/lib/design/presets";
import { useAiStatus, type AiStatus } from "@/lib/hooks/use-ai-status";
import { isProfileUsable } from "@/lib/resume";
import { useAppStore, useHydrated } from "@/lib/store";
import { APPLICATION_STATUSES, type Application, type ApplicationStatus, type MasterProfile } from "@/lib/types";
import { cn, countWords, formatRelativeTime, hostnameOf, looksLikeUrl } from "@/lib/utils";
import { useStatusFilter } from "./filter";
import { connectStep } from "./setup";

/**
 * How far along an application is, shown in key black only: the inks are kept
 * for where a thing comes from (see the colour key in the side rail). The
 * further along, the heavier the tag.
 */
const STATUS_BADGE: Record<ApplicationStatus, Pick<BadgeProps, "tone" | "variant">> = {
  draft: { tone: "neutral", variant: "outline" },
  ready: { tone: "neutral", variant: "soft" },
  applied: { tone: "accent", variant: "soft" },
  screening: { tone: "accent", variant: "soft" },
  interview: { tone: "neutral", variant: "solid" },
  offer: { tone: "accent", variant: "solid" },
  accepted: { tone: "accent", variant: "solid" },
  rejected: { tone: "neutral", variant: "outline" },
  withdrawn: { tone: "neutral", variant: "outline" },
};

/** The word "fits", printed as the posting's plate and yours, sliding into register. */
function Fits() {
  return (
    <span className="fits relative isolate inline-block">
      <span aria-hidden="true" className="fits-ask text-ask">
        fits
      </span>
      <span aria-hidden="true" className="fits-you absolute inset-0 animate-register text-you mix-blend-multiply [--from-x:0.16em] [--from-y:0.11em]">
        fits
      </span>
      <span className="sr-only">fits</span>
    </span>
  );
}

function YourPlate({ hydrated, profile }: { hydrated: boolean; profile: MasterProfile | null }) {
  if (!hydrated) return <Skeleton className="h-16 w-40 bg-ink/10" />;
  if (!isProfileUsable(profile)) {
    return (
      <>
        <p className="text-[1.0625rem] leading-snug font-bold text-ink">Your CV goes here.</p>
        <p className="mt-1 text-[0.8125rem] leading-relaxed text-ink-soft">Add it once. Every application is written from it, and nothing is ever invented.</p>
        <Link href="/profile" className="mt-2.5 inline-flex min-h-8 items-center gap-1.5 text-[0.8125rem] font-bold text-ink underline decoration-ink/40 underline-offset-4 hover:decoration-ink pointer-coarse:min-h-11">
          Add my CV <ArrowRight aria-hidden="true" className="size-4" />
        </Link>
      </>
    );
  }
  const skills = profile.skills.reduce((sum, group) => sum + group.skills.length, 0);
  const facts = [
    profile.experience.length ? `${profile.experience.length} ${profile.experience.length === 1 ? "role" : "roles"}` : "",
    skills ? `${skills} skills` : "",
  ].filter(Boolean);
  return (
    <>
      <p className="truncate text-[1.0625rem] leading-snug font-bold text-ink">{profile.contact.fullName}</p>
      {profile.contact.headline ? <p className="truncate text-[0.8125rem] font-medium text-ink-soft">{profile.contact.headline}</p> : null}
      {facts.length ? <p className="text-data mt-1 text-xs text-ink-soft">{facts.join(" · ")}</p> : null}
      <Link href="/profile" className="mt-2 inline-flex min-h-8 items-center gap-1.5 text-[0.8125rem] font-bold text-ink underline decoration-ink/40 underline-offset-4 hover:decoration-ink pointer-coarse:min-h-11">
        Open my profile <ArrowRight aria-hidden="true" className="size-4" />
      </Link>
    </>
  );
}

/**
 * The job (blue) and you (yellow), printed over each other. The action sits
 * where they overlap, because that overlap is what the app makes.
 */
function Press({ hydrated, profile }: { hydrated: boolean; profile: MasterProfile | null }) {
  const router = useRouter();
  const [input, setInput] = useState("");
  const trimmed = input.trim();
  const isLink = looksLikeUrl(trimmed);
  const go = () => {
    saveJobDraft({ input: trimmed, auto: isLink || trimmed.length >= 200 });
    router.push("/new");
  };
  return (
    // `press-*` classes: hooks for the looks, which redraw the two plates in their own colours.
    <div className="press relative isolate grid grid-cols-1 lg:grid-cols-[36fr_30fr_34fr] lg:grid-rows-[auto_5.5rem_auto]">
      <span aria-hidden="true" className="press-plate-ask col-span-full row-start-1 row-end-3 rounded-[2px] bg-ask lg:col-start-1 lg:col-end-3" />
      <span aria-hidden="true" className="press-plate-you col-span-full row-start-2 row-end-4 rounded-[2px] bg-you mix-blend-multiply lg:col-start-2 lg:col-end-4" />

      <div className="press-job relative col-span-full row-start-1 p-4 sm:p-5 lg:col-start-1 lg:col-end-3">
        <div className="mb-3 flex items-baseline justify-between gap-3">
          <h2 className="text-[0.9375rem] font-bold text-ink">The job</h2>
          <p className="text-xs font-semibold text-ink">
            {isLink ? `Link to ${hostnameOf(trimmed)}` : trimmed ? `${countWords(trimmed)} words` : "A link or the pasted text"}
          </p>
        </div>
        <div className="press-input overflow-hidden rounded-[2px] bg-surface shadow-raised">
          <Textarea
            autoGrow
            minRows={5}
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
        </div>
      </div>

      <p className="press-job press-hint relative col-start-1 row-start-2 hidden items-center gap-1.5 px-5 text-xs font-semibold text-ink lg:flex">
        <Kbd>Ctrl</Kbd>
        <Kbd>Enter</Kbd>
        starts it
      </p>

      <div className="press-go relative col-span-full row-start-2 flex items-center justify-center px-4 py-4 lg:col-start-2 lg:col-end-3 lg:py-0">
        <Button variant="primary" size="lg" fullWidth disabled={!trimmed} trailingIcon={<ArrowRight aria-hidden="true" />} onClick={go} className="disabled:opacity-100 disabled:bg-ink/55">
          Tailor my CV
        </Button>
      </div>

      <div className="press-you relative col-span-full row-start-3 px-4 pt-1 pb-5 sm:px-5 lg:col-start-3 lg:row-start-2 lg:row-end-4 lg:pt-4 lg:pl-6">
        <h2 className="mb-2 text-[0.9375rem] font-bold text-ink">You</h2>
        <YourPlate hydrated={hydrated} profile={profile} />
      </div>
      <span aria-hidden="true" className="row-start-3 hidden min-h-6 lg:col-start-2 lg:block" />
    </div>
  );
}

function SetupList({ profileReady, ai }: { profileReady: boolean; ai: AiStatus }) {
  const connect = connectStep(ai);
  const steps = [
    { done: profileReady, title: "Add your CV once", text: "Upload a PDF or Word file. It becomes your master profile, the single source every application is written from.", href: "/profile", cta: "Add my CV" },
    { done: connect.done, title: "Choose what drafts for you", text: connect.text, href: "/settings", cta: connect.cta ?? "Open settings" },
  ];
  const current = steps.findIndex((s) => !s.done);
  return (
    <section aria-labelledby="setup-heading">
      <h2 id="setup-heading" className="mb-3 text-[0.9375rem] font-bold text-ink">
        Before your first application
      </h2>
      <ol className="divide-y divide-line rounded-card border border-line bg-surface shadow-card">
        {steps.map((step, i) => (
          <li key={step.title} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3.5 sm:px-5">
            <span
              className={cn(
                "grid size-6 shrink-0 place-items-center rounded-[2px] text-xs font-bold",
                step.done ? "bg-matched text-on-tone" : i === current ? "bg-ink text-on-tone" : "bg-neutral-soft text-neutral-ink",
              )}
            >
              {step.done ? <Check aria-hidden="true" className="size-4" strokeWidth={3} /> : i + 1}
              {step.done ? <span className="sr-only">Done</span> : null}
            </span>
            <div className="min-w-0 flex-1 basis-64">
              <h3 className="text-[0.9375rem] font-bold text-ink">{step.title}</h3>
              <p className="text-[0.8125rem] leading-relaxed text-ink-muted">{step.text}</p>
            </div>
            {step.done ? null : (
              <Button asChild variant={i === current ? "primary" : "secondary"} size="sm">
                <Link href={step.href}>{step.cta}</Link>
              </Button>
            )}
          </li>
        ))}
      </ol>
    </section>
  );
}

function ApplicationRow({ app, onDelete }: { app: Application; onDelete: (app: Application) => void }) {
  const router = useRouter();
  const customDesigns = useAppStore((s) => s.customDesigns);
  const score = useMemo(() => scoreResume(app.resume, app.analysis, { matches: app.matches, design: resolveDesign(app.designId, customDesigns) }).score, [app.resume, app.analysis, app.matches, app.designId, customDesigns]);
  const delta = app.baselineScore === null ? null : score - app.baselineScore;
  return (
    <li className="group relative grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1.5 px-4 py-3.5 transition-colors duration-150 hover:bg-surface-soft has-[a:focus-visible]:bg-surface-soft sm:px-5 md:grid-cols-[auto_minmax(0,1fr)_auto_auto]">
      <ScoreRing value={score} size={48} label="ATS match score" animate={false} className="row-span-2 md:row-span-1" />
      <div className="min-w-0">
        <h3 className="truncate text-base leading-tight font-bold text-ink">
          <Link href={`/applications/${app.id}`} className="outline-none after:absolute after:inset-0 focus-visible:after:ring-2 focus-visible:after:ring-ink focus-visible:after:ring-inset">
            {app.analysis.title || "Untitled role"}
          </Link>
        </h3>
        <p className="mt-0.5 truncate text-[0.8125rem] font-medium text-ink-muted">{[app.analysis.company, app.analysis.location].filter(Boolean).join(" · ") || "Company not stated"}</p>
      </div>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <IconButton aria-label={`Actions for ${app.analysis.title || "application"}`} variant="ghost" size="sm" className="relative z-10 shrink-0 md:col-start-4 md:row-start-1">
            <MoreHorizontal aria-hidden="true" />
          </IconButton>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-52">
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
      <div className="col-span-2 col-start-2 flex flex-wrap items-center gap-2 md:col-span-1 md:col-start-3 md:row-start-1 md:justify-end">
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
        <Badge {...STATUS_BADGE[app.status]} size="sm">
          {STATUS_LABEL[app.status]}
        </Badge>
        <span className="text-xs text-ink-faint md:w-32 md:text-right">Edited {formatRelativeTime(app.updatedAt)}</span>
      </div>
    </li>
  );
}

function FilterChip({ selected, onClick, children }: { selected: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <Chip size="sm" tone="neutral" variant="outline" selected={selected} onClick={onClick} className={selected ? "border-ink bg-ink text-on-tone ring-0" : undefined}>
      {children}
    </Chip>
  );
}

export function Dashboard() {
  const hydrated = useHydrated();
  const profile = useAppStore((s) => s.profile);
  const applications = useAppStore((s) => s.applications);
  const ai = useAiStatus();
  const [toDelete, setToDelete] = useState<Application | null>(null);

  const profileReady = isProfileUsable(profile);
  const counts = useMemo(() => {
    const map = new Map<ApplicationStatus, number>();
    for (const a of applications) map.set(a.status, (map.get(a.status) ?? 0) + 1);
    return map;
  }, [applications]);
  const [filter, setFilter] = useStatusFilter(counts);
  const visible = useMemo(
    () => [...applications].filter((a) => filter === "all" || a.status === filter).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
    [applications, filter],
  );
  const needsSetup = hydrated && (!profileReady || ai.ready === false);

  return (
    <PageContainer size="lg">
      <section className="mb-12 sm:mb-14">
        <div className="mb-7 max-w-3xl space-y-3 sm:mb-9">
          <h1 className="text-display text-[2.25rem] text-balance text-ink sm:text-[3.25rem]">
            Paste a job. Get an application that <Fits />.
          </h1>
          <p className="max-w-xl text-[0.9375rem] leading-relaxed text-pretty text-ink-muted sm:text-base">
            A CV and cover letter rewritten in the posting’s own language, scored the way applicant tracking systems read them, and checked so nothing is ever invented.
          </p>
        </div>
        <Press hydrated={hydrated} profile={profile} />
      </section>

      {needsSetup ? (
        <div className="mb-12 sm:mb-14">
          <SetupList profileReady={profileReady} ai={ai} />
        </div>
      ) : null}

      <section className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <h2 className="text-display text-[1.5rem] text-ink">
            Your applications
            {applications.length > 0 ? <span className="text-data ml-2.5 text-[0.9375rem] font-medium tracking-normal text-ink-faint">{applications.length}</span> : null}
          </h2>
          {applications.length > 1 ? (
            <div className="flex flex-wrap gap-1.5">
              <FilterChip selected={filter === "all"} onClick={() => setFilter("all")}>
                All · {applications.length}
              </FilterChip>
              {APPLICATION_STATUSES.filter((s) => counts.get(s)).map((s) => (
                <FilterChip key={s} selected={filter === s} onClick={() => setFilter(s)}>
                  {STATUS_LABEL[s]} · {counts.get(s)}
                </FilterChip>
              ))}
            </div>
          ) : null}
        </div>

        {!hydrated ? (
          <div className="space-y-px">
            <Skeleton className="h-[4.75rem]" />
            <Skeleton className="h-[4.75rem]" />
          </div>
        ) : applications.length === 0 ? (
          <EmptyState icon={<FileText aria-hidden="true" />} title="Nothing here yet" framed action={<Button asChild variant="primary" trailingIcon={<ArrowRight aria-hidden="true" />}><Link href="/new">Start your first application</Link></Button>}>
            Every job you tailor for is saved here with its CV, cover letter and match score.
          </EmptyState>
        ) : (
          <ul className="divide-y divide-line overflow-hidden rounded-card border border-line bg-surface shadow-card">
            {visible.map((app) => (
              <ApplicationRow key={app.id} app={app} onDelete={setToDelete} />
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
