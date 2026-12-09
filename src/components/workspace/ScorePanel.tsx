"use client";

import { useMemo, useState } from "react";
import { AlertTriangle, Check, ChevronDown, CircleAlert, Plus, ShieldCheck, Sparkles, X } from "lucide-react";
import { Button, Callout, Progress, ScoreRing, Tooltip, scoreLabel, scoreTone, toast } from "@/components/ui";
import type { AtsCategory, AtsCheck, AtsReport, IntegrityFlag, JobKeyword, KeywordCoverage, KeywordMatch } from "@/lib/types";
import { cn } from "@/lib/utils";

const CATEGORY_LABEL: Record<AtsCategory, { label: string; hint: string }> = {
  keywords: { label: "Keywords", hint: "How many of the posting's terms appear in your CV, weighted by importance." },
  placement: { label: "Placement", hint: "Whether keywords sit where recruiters and parsers look first: title, summary, skills, recent roles." },
  format: { label: "Format", hint: "Standard headings, parseable dates, contact details and a layout an ATS can read." },
  content: { label: "Content", hint: "Bullet quality: action verbs, measurable results, length and filler words." },
};

const IMPORTANCE_LABEL = { must: "Must-have", preferred: "Preferred", bonus: "Bonus" } as const;

function Section({ title, aside, children }: { title: string; aside?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="space-y-3">
      <div className="flex items-baseline justify-between gap-3">
        <h3 className="text-[0.9375rem] font-bold text-ink">{title}</h3>
        {aside ? <span className="text-xs font-semibold text-ink-muted">{aside}</span> : null}
      </div>
      {children}
    </section>
  );
}

function KeywordPill({ kw, tone, title, onClick, icon }: { kw: KeywordCoverage; tone: "matched" | "close" | "attention" | "gap"; title: string; onClick?: () => void; icon?: React.ReactNode }) {
  const tones = {
    matched: "border-matched-line bg-matched-soft text-matched-ink",
    close: "border-close-line bg-close-soft text-close-ink",
    attention: "border-attention-line bg-attention-soft text-attention-ink",
    gap: "border-gap-line bg-gap-soft text-gap-ink",
  } as const;
  const className = cn(
    "inline-flex min-h-7 items-center gap-1 rounded-full border px-2.5 text-xs font-semibold",
    tones[tone],
    kw.importance === "must" && "ring-1 ring-current/25",
    onClick && "transition-transform hover:-translate-y-px",
  );
  const body = (
    <>
      {kw.importance === "must" ? <span aria-label="Must-have" className="size-1.5 rounded-full bg-current" /> : null}
      {kw.term}
      {kw.count > 1 ? <span className="opacity-70">×{kw.count}</span> : null}
      {icon}
    </>
  );
  return (
    <Tooltip content={title}>
      {onClick ? (
        <button type="button" onClick={onClick} className={className}>
          {body}
        </button>
      ) : (
        <span className={className}>{body}</span>
      )}
    </Tooltip>
  );
}

function CheckRow({ check }: { check: AtsCheck }) {
  const Icon = check.status === "pass" ? Check : check.status === "warn" ? AlertTriangle : X;
  return (
    <li className="flex items-start gap-2.5 py-2">
      <span
        className={cn(
          "mt-0.5 grid size-5 shrink-0 place-items-center rounded-full",
          check.status === "pass" && "bg-matched-soft text-matched-ink",
          check.status === "warn" && "bg-attention-soft text-attention-ink",
          check.status === "fail" && "bg-gap-soft text-gap-ink",
        )}
      >
        <Icon aria-hidden="true" className="size-3" strokeWidth={3} />
      </span>
      <div className="min-w-0">
        <p className="text-[0.8125rem] font-semibold text-ink">{check.label}</p>
        {check.detail ? <p className="text-xs leading-relaxed text-ink-muted">{check.detail}</p> : null}
      </div>
    </li>
  );
}

export interface ScorePanelProps {
  report: AtsReport;
  baseline: number | null;
  keywords: JobKeyword[];
  matches: KeywordMatch[];
  flags: IntegrityFlag[];
  onDismissFlag: (flag: IntegrityFlag) => void;
  /** Add a usable keyword to the CV's skills section. */
  onAddSkill: (term: string) => void;
  /** The user confirms they have a skill the posting asks for. */
  onConfirmSkill: (keyword: JobKeyword) => void;
}

export function ScorePanel({ report, baseline, keywords, matches, flags, onDismissFlag, onAddSkill, onConfirmSkill }: ScorePanelProps) {
  const [showPassed, setShowPassed] = useState(false);
  const status = useMemo(() => new Map(matches.map((m) => [m.keywordId, m.status])), [matches]);
  const byId = useMemo(() => new Map(keywords.map((k) => [k.id, k])), [keywords]);

  const found = report.coverage.filter((k) => k.found);
  const usable = report.coverage.filter((k) => !k.found && (status.get(k.keywordId) ?? "missing") !== "missing");
  const gaps = report.coverage.filter((k) => !k.found && (status.get(k.keywordId) ?? "missing") === "missing");
  const open = report.checks.filter((c) => c.status !== "pass").sort((a, b) => (a.status === b.status ? b.weight - a.weight : a.status === "fail" ? -1 : 1));
  const passed = report.checks.filter((c) => c.status === "pass");
  const delta = baseline === null ? null : report.score - baseline;
  const s = report.stats;

  return (
    <div className="space-y-8">
      <div className="flex items-center gap-5 rounded-card border border-line bg-surface p-5 shadow-card">
        <ScoreRing value={report.score} size={104} strokeWidth={9} label="ATS match score" />
        <div className="min-w-0 space-y-1.5">
          <p className="text-display text-[1.5rem] leading-tight text-ink">{scoreLabel(report.score)}</p>
          {delta !== null && baseline !== null ? (
            <p className="text-[0.8125rem] text-ink-muted">
              Your untailored CV scored <strong className="font-bold text-ink-soft">{baseline}</strong>
              {delta > 0 ? (
                <span className="ml-1.5 rounded-full bg-matched-soft px-2 py-0.5 text-xs font-bold text-matched-ink">+{delta}</span>
              ) : null}
            </p>
          ) : null}
          <p className="text-xs leading-relaxed text-ink-faint">
            Must-haves {s.mustCovered}/{s.mustTotal} · Preferred {s.preferredCovered}/{s.preferredTotal} · {s.wordCount} words
          </p>
        </div>
      </div>

      {flags.length ? (
        <Section title="Accuracy check" aside={`${flags.length} to review`}>
          <p className="text-xs leading-relaxed text-ink-muted">
            Every claim is compared with your profile. Check these before you send — fix the text, or dismiss a flag if it is true.
          </p>
          <ul className="space-y-2">
            {flags.map((flag) => (
              <li key={flag.id} className={cn("rounded-card border p-3", flag.severity === "high" ? "border-gap-line bg-gap-soft/60" : "border-attention-line bg-attention-soft/60")}>
                <div className="flex items-start gap-2.5">
                  <CircleAlert aria-hidden="true" className={cn("mt-0.5 size-4 shrink-0", flag.severity === "high" ? "text-gap-ink" : "text-attention-ink")} />
                  <div className="min-w-0 flex-1 space-y-1">
                    <p className="text-[0.6875rem] font-bold tracking-wide text-ink-muted uppercase">{flag.location}</p>
                    {flag.text ? <p className="text-[0.8125rem] font-medium text-ink">“{flag.text}”</p> : null}
                    <p className="text-xs leading-relaxed text-ink-soft">{flag.reason}</p>
                    {flag.suggestion ? <p className="text-xs leading-relaxed text-ink-muted">{flag.suggestion}</p> : null}
                  </div>
                  <Button variant="ghost" size="sm" onClick={() => onDismissFlag(flag)}>
                    It’s true
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        </Section>
      ) : (
        <Callout variant="success" icon={<ShieldCheck aria-hidden="true" className="size-[1.125rem]" />} title="Accuracy check passed">
          Nothing in this CV goes beyond the facts in your profile.
        </Callout>
      )}

      <Section title="Score breakdown">
        <div className="space-y-3">
          {(Object.keys(CATEGORY_LABEL) as AtsCategory[]).map((cat) => (
            <div key={cat} className="space-y-1.5">
              <div className="flex items-baseline justify-between gap-3">
                <Tooltip content={CATEGORY_LABEL[cat].hint}>
                  <span className="cursor-help text-[0.8125rem] font-semibold text-ink-soft underline decoration-line-strong decoration-dotted underline-offset-4">{CATEGORY_LABEL[cat].label}</span>
                </Tooltip>
                <span className="text-xs font-bold tabular-nums text-ink">{report.breakdown[cat]}</span>
              </div>
              <Progress value={report.breakdown[cat]} label={CATEGORY_LABEL[cat].label} tone={scoreTone(report.breakdown[cat])} size="sm" />
            </div>
          ))}
        </div>
      </Section>

      <Section title="Keywords" aside={`${found.length} of ${report.coverage.length} in your CV`}>
        {usable.length ? (
          <div className="space-y-2 rounded-card border border-attention-line bg-attention-soft/50 p-3">
            <p className="flex items-center gap-1.5 text-xs font-bold text-attention-ink">
              <Sparkles aria-hidden="true" className="size-3.5" />
              You have these — they’re not in the CV yet
            </p>
            <div className="flex flex-wrap gap-1.5">
              {usable.map((k) => (
                <KeywordPill
                  key={k.keywordId}
                  kw={k}
                  tone="attention"
                  title={`${IMPORTANCE_LABEL[k.importance]} · tap to add to your skills, or work it into a bullet with the ✦ button`}
                  icon={<Plus aria-hidden="true" className="size-3" />}
                  onClick={() => {
                    onAddSkill(k.term);
                    toast.success(`“${k.term}” added to your skills`);
                  }}
                />
              ))}
            </div>
          </div>
        ) : null}
        {gaps.length ? (
          <div className="space-y-2 rounded-card border border-gap-line bg-gap-soft/50 p-3">
            <p className="text-xs font-bold text-gap-ink">Gaps — the posting asks for these and your profile doesn’t show them</p>
            <div className="flex flex-wrap gap-1.5">
              {gaps.map((k) => (
                <KeywordPill
                  key={k.keywordId}
                  kw={k}
                  tone="gap"
                  title={`${IMPORTANCE_LABEL[k.importance]} · tap if you genuinely have this`}
                  onClick={() => {
                    const kw = byId.get(k.keywordId);
                    if (kw) onConfirmSkill(kw);
                  }}
                />
              ))}
            </div>
            <p className="text-xs leading-relaxed text-ink-muted">We never add a skill you haven’t claimed. Tap one you really have to confirm it and unlock it for this CV.</p>
          </div>
        ) : null}
        <div className="flex flex-wrap gap-1.5">
          {found.map((k) => (
            <KeywordPill
              key={k.keywordId}
              kw={k}
              tone={k.matchType === "exact" ? "matched" : "close"}
              title={`${IMPORTANCE_LABEL[k.importance]} · ${k.matchType === "exact" ? "exact wording" : "close variant — the exact wording scores slightly higher"} · in ${k.zones.join(", ")}`}
            />
          ))}
        </div>
        <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[0.6875rem] font-semibold text-ink-faint">
          <span className="inline-flex items-center gap-1.5"><span className="size-2 rounded-full bg-matched" /> Exact wording</span>
          <span className="inline-flex items-center gap-1.5"><span className="size-2 rounded-full bg-close" /> Close variant</span>
          <span className="inline-flex items-center gap-1.5"><span className="size-1.5 rounded-full bg-ink-muted" /> Must-have</span>
        </p>
      </Section>

      {report.suggestions.length ? (
        <Section title="What would raise the score">
          <ul className="space-y-2">
            {report.suggestions.map((sug, i) => (
              <li key={i} className="flex items-start gap-2.5 text-[0.8125rem] leading-relaxed text-ink-soft">
                <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-accent" aria-hidden="true" />
                {sug}
              </li>
            ))}
          </ul>
        </Section>
      ) : null}

      <Section title="Checks" aside={`${passed.length} of ${report.checks.length} passed`}>
        <ul className="divide-y divide-line">
          {open.map((c) => (
            <CheckRow key={c.id} check={c} />
          ))}
          {showPassed ? passed.map((c) => <CheckRow key={c.id} check={c} />) : null}
        </ul>
        {passed.length ? (
          <button type="button" onClick={() => setShowPassed((v) => !v)} className="inline-flex items-center gap-1 text-xs font-bold text-accent-ink">
            <ChevronDown aria-hidden="true" className={cn("size-3.5 transition-transform", showPassed && "rotate-180")} />
            {showPassed ? "Hide passed checks" : `Show ${passed.length} passed checks`}
          </button>
        ) : null}
      </Section>
    </div>
  );
}
