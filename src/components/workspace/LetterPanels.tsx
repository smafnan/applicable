"use client";

import { useMemo } from "react";
import { CircleAlert, MailPlus, ShieldCheck } from "lucide-react";
import { BulletsEditor } from "@/components/editor/ContentEditor";
import { Button, Callout, Chip, EmptyState, Field, Input, Textarea } from "@/components/ui";
import { coverLetterBody, findKeyword } from "@/lib/ats";
import type { AuditState, CoverLetter, GenerationOptions, IntegrityFlag, JobKeyword, KeywordMatch } from "@/lib/types";
import { cn, countWords } from "@/lib/utils";

const WORD_RANGE: Record<GenerationOptions["coverLength"], [number, number]> = {
  short: [170, 250],
  standard: [250, 350],
  detailed: [350, 450],
};

export function NoLetter({ onWrite, busy }: { onWrite: () => void; busy: boolean }) {
  return (
    <EmptyState
      icon={<MailPlus aria-hidden="true" />}
      title="No cover letter yet"
      action={
        <Button variant="primary" onClick={onWrite} loading={busy} loadingText="Writing…">
          Write the cover letter
        </Button>
      }
    >
      It is drafted against your tailored CV, so the two tell the same story.
    </EmptyState>
  );
}

export function CoverLetterEditor({ letter, onChange }: { letter: CoverLetter; onChange: (fn: (prev: CoverLetter) => CoverLetter) => void }) {
  const set = (patch: Partial<CoverLetter>) => onChange((prev) => ({ ...prev, ...patch }));
  const text = (label: string, key: keyof Omit<CoverLetter, "paragraphs">, placeholder?: string) => (
    <Field label={label}>
      <Input size="sm" value={letter[key]} onChange={(e) => set({ [key]: e.target.value })} placeholder={placeholder} />
    </Field>
  );
  return (
    <div className="space-y-3">
      <section className="space-y-3 rounded-card border border-line bg-surface p-4 shadow-card">
        <h3 className="text-[0.9375rem] font-bold text-ink">Addressed to</h3>
        <div className="grid gap-3 sm:grid-cols-2">
          {text("Recipient name", "recipientName", "Hiring Manager")}
          {text("Recipient title", "recipientTitle")}
          {text("Company", "company")}
          {text("Date", "date")}
        </div>
        <Field label="Company address" optional>
          <Textarea autoGrow minRows={1} value={letter.companyAddress} onChange={(e) => set({ companyAddress: e.target.value })} />
        </Field>
        {text("Subject line", "subject", "Application for …")}
      </section>
      <section className="space-y-3 rounded-card border border-line bg-surface p-4 shadow-card">
        <h3 className="text-[0.9375rem] font-bold text-ink">Letter</h3>
        {text("Greeting", "greeting", "Dear …,")}
        <BulletsEditor label="Paragraphs" kind="paragraph" addLabel="Add paragraph" bullets={letter.paragraphs} onChange={(p) => set({ paragraphs: p })} />
        <div className="grid gap-3 sm:grid-cols-2">
          {text("Sign-off", "closing", "Kind regards,")}
          {text("Signature", "signature")}
        </div>
      </section>
    </div>
  );
}

export function LetterInsights({ letter, keywords, matches, length, flags, aiCheck, onDismissFlag }: {
  letter: CoverLetter;
  keywords: JobKeyword[];
  matches: KeywordMatch[];
  length: GenerationOptions["coverLength"];
  flags: IntegrityFlag[];
  /** Whether the AI fact-check of this letter finished; "incomplete" means only the rule checks ran. */
  aiCheck?: AuditState;
  onDismissFlag: (flag: IntegrityFlag) => void;
}) {
  const body = coverLetterBody(letter);
  const words = countWords(body);
  const [min, max] = WORD_RANGE[length];
  const usable = useMemo(() => {
    const ok = new Set(matches.filter((m) => m.status !== "missing").map((m) => m.keywordId));
    return keywords.filter((k) => ok.has(k.id));
  }, [keywords, matches]);
  const used = useMemo(() => usable.filter((k) => findKeyword(body, k).count > 0), [usable, body]);
  const unused = usable.filter((k) => !used.includes(k) && k.importance === "must").slice(0, 8);
  const inRange = words >= min && words <= max;

  return (
    <div className="space-y-7">
      <div className="grid grid-cols-2 gap-3">
        <div className="rounded-card border border-line bg-surface p-4 shadow-card">
          <p className="text-xs font-bold text-ink-muted">Length</p>
          <p className="text-numeral mt-1 text-[1.75rem] text-ink">{words}</p>
          <p className={cn("text-xs font-semibold", inRange ? "text-matched-ink" : "text-attention-ink")}>
            {inRange ? "Right length" : words < min ? "A little short" : "A little long"} · aim for {min}–{max} words
          </p>
        </div>
        <div className="rounded-card border border-line bg-surface p-4 shadow-card">
          <p className="text-xs font-bold text-ink-muted">Job keywords</p>
          <p className="text-numeral mt-1 text-[1.75rem] text-ink">{used.length}</p>
          <p className="text-xs font-semibold text-ink-muted">woven in naturally; a letter should not be a keyword list</p>
        </div>
      </div>

      {flags.length ? (
        <section className="space-y-3">
          <h3 className="text-[0.9375rem] font-bold text-ink">Accuracy check</h3>
          {aiCheck === "incomplete" ? (
            <p className="text-xs leading-relaxed font-semibold text-attention-ink">
              The AI fact-check did not finish, so only the automatic checks ran. Other sentences may still go beyond your profile.
            </p>
          ) : null}
          <ul className="space-y-2">
            {flags.map((flag) => (
              <li key={flag.id} className="flex items-start gap-2.5 rounded-card border border-attention-line bg-attention-soft/60 p-3">
                <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-attention-ink" />
                <div className="min-w-0 flex-1 space-y-1">
                  <p className="text-[0.6875rem] font-bold tracking-wide text-ink-muted uppercase">{flag.location}</p>
                  {flag.text ? <p className="text-[0.8125rem] font-medium text-ink">“{flag.text}”</p> : null}
                  <p className="text-xs leading-relaxed text-ink-soft">{flag.reason}</p>
                </div>
                <Button variant="ghost" size="sm" onClick={() => onDismissFlag(flag)}>
                  It’s true
                </Button>
              </li>
            ))}
          </ul>
        </section>
      ) : aiCheck === "incomplete" ? (
        <Callout variant="warning" title="Partly checked">
          The automatic checks found nothing, but the AI fact-check did not finish, so the wording was not checked sentence by sentence.
          Read the letter against your profile before you send it.
        </Callout>
      ) : (
        <Callout variant="success" icon={<ShieldCheck aria-hidden="true" className="size-[1.125rem]" />} title="Accuracy check passed">
          The letter stays within the facts in your profile.
        </Callout>
      )}

      <section className="space-y-3">
        <h3 className="text-[0.9375rem] font-bold text-ink">Keywords in the letter</h3>
        <div className="flex flex-wrap gap-1.5">
          {used.length ? used.map((k) => <Chip key={k.id} tone="matched" size="sm">{k.term}</Chip>) : <p className="text-[0.8125rem] text-ink-muted">None of the posting’s keywords appear yet.</p>}
        </div>
        {unused.length ? (
          <>
            <p className="text-xs font-semibold text-ink-muted">Must-haves you could mention, if they fit:</p>
            <div className="flex flex-wrap gap-1.5">
              {unused.map((k) => (
                <Chip key={k.id} tone="attention" variant="outline" size="sm">
                  {k.term}
                </Chip>
              ))}
            </div>
          </>
        ) : null}
      </section>
    </div>
  );
}
