"use client";

import { createContext, useContext, useRef, useState, type ReactNode } from "react";
import { Check, Sparkles } from "lucide-react";
import { Button, Chip, IconButton, Input, Popover, PopoverContent, PopoverTrigger, Spinner, toast } from "@/components/ui";
import { ApiError, type RewriteRequest } from "@/lib/api-types";
import { api, isAbort } from "@/lib/api-client";
import { profileToPlainText, resumeToPlainText } from "@/lib/ats";
import { withoutContacts } from "@/lib/privacy";
import type { MasterProfile, ResumeDoc } from "@/lib/types";

/** The server accepts at most 30,000 characters of facts. */
const MAX_FACTS = 29_000;

/**
 * The facts a rewrite must stay within: the structured profile (or, without
 * one, the CV itself) with no contact details and no raw imported CV text.
 */
export function rewriteFacts(profile: MasterProfile | null | undefined, resume: ResumeDoc): string {
  const text = profile
    ? profileToPlainText({ ...profile, rawText: "" })
    : resumeToPlainText({ ...resume, contact: { ...resume.contact, fullName: "", email: "", phone: "", location: "", links: [], photo: undefined } });
  const clean = withoutContacts(text).trim();
  return clean.length > MAX_FACTS ? clean.slice(0, MAX_FACTS) : clean;
}

export interface RewriteCtx {
  jobTitle: string;
  /** Keywords from the posting the candidate can truthfully use. */
  keywords: string[];
  /** Usable keywords that are not in the CV yet — offered as one-tap instructions. */
  suggestKeywords: string[];
  /** Plain-text master profile: the facts a rewrite must stay within. */
  facts: string;
  language?: string;
}

const RewriteContext = createContext<RewriteCtx | null>(null);

export function RewriteProvider({ value, children }: { value: RewriteCtx | null; children: ReactNode }) {
  return <RewriteContext.Provider value={value}>{children}</RewriteContext.Provider>;
}

const PRESETS: Record<RewriteRequest["kind"], Array<{ label: string; instruction: string }>> = {
  bullet: [
    { label: "Stronger", instruction: "Lead with a strong action verb and make the result clear." },
    { label: "Shorter", instruction: "Make it more concise — one line if possible." },
    { label: "Match the job", instruction: "Mirror the job posting's wording where it is truthful." },
  ],
  summary: [
    { label: "Sharper", instruction: "Make it sharper and more specific to this job." },
    { label: "Shorter", instruction: "Cut it to 2–3 tight sentences." },
    { label: "Match the job", instruction: "Mirror the job posting's wording where it is truthful." },
  ],
  paragraph: [
    { label: "Warmer", instruction: "Make it warmer and more personal, without clichés." },
    { label: "Shorter", instruction: "Make it more concise." },
    { label: "More specific", instruction: "Make it more concrete and specific to this employer." },
  ],
  headline: [
    { label: "Match the job", instruction: "Align it with the job title, truthfully." },
    { label: "Shorter", instruction: "Make it shorter." },
  ],
};

/** A sparkle button that offers AI rewrites of one piece of text. Renders nothing outside a RewriteProvider. */
export function RewriteButton({ text, kind, onApply }: { text: string; kind: RewriteRequest["kind"]; onApply: (text: string) => void }) {
  const ctx = useContext(RewriteContext);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [custom, setCustom] = useState("");
  const [options, setOptions] = useState<string[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const abort = useRef<AbortController | null>(null);

  if (!ctx) return null;

  const run = async (instruction: string) => {
    abort.current?.abort();
    const controller = new AbortController();
    abort.current = controller;
    setBusy(true);
    setError(null);
    setOptions(null);
    try {
      const res = await api.rewrite(
        { text, kind, instruction, jobTitle: ctx.jobTitle, keywords: ctx.keywords, factsContext: ctx.facts, language: ctx.language },
        { signal: controller.signal },
      );
      setOptions(res.options);
      if (!res.options.length) setError("No rewrite stayed within your facts. Try a different instruction.");
    } catch (err) {
      if (isAbort(err)) return;
      setError(err instanceof ApiError ? err.message : "The rewrite failed. Please try again.");
    } finally {
      if (abort.current === controller) setBusy(false);
    }
  };

  const onOpenChange = (next: boolean) => {
    setOpen(next);
    if (!next) {
      abort.current?.abort();
      setBusy(false);
      setOptions(null);
      setError(null);
      setCustom("");
    }
  };

  const keywordChips = kind === "headline" ? [] : ctx.suggestKeywords.slice(0, 6);

  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>
        <IconButton aria-label="Improve with AI" variant="ghost" size="sm" disabled={!text.trim()} className="text-ai-ink hover:bg-ai-soft">
          <Sparkles aria-hidden="true" className="size-4" />
        </IconButton>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[min(24rem,calc(100vw-2rem))] space-y-3 p-4">
        <div className="space-y-1">
          <p className="text-sm font-bold text-ink">Improve with AI</p>
          <p className="text-xs leading-relaxed text-ink-muted">Rewrites stay within the facts in your profile — no invented numbers or skills.</p>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {PRESETS[kind].map((p) => (
            <Chip key={p.label} tone="ai" size="sm" onClick={() => void run(p.instruction)} disabled={busy}>
              {p.label}
            </Chip>
          ))}
          {keywordChips.map((k) => (
            <Chip key={k} tone="accent" variant="outline" size="sm" onClick={() => void run(`Work in the keyword "${k}" naturally, only if it is truthful for this text.`)} disabled={busy}>
              + {k}
            </Chip>
          ))}
        </div>
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (custom.trim()) void run(custom.trim());
          }}
        >
          <Input size="sm" value={custom} onChange={(e) => setCustom(e.target.value)} placeholder="Or tell it what to change…" aria-label="Rewrite instruction" />
          <Button type="submit" size="sm" variant="secondary" disabled={busy || !custom.trim()}>
            Go
          </Button>
        </form>
        {busy ? (
          <p className="flex items-center gap-2 text-[0.8125rem] font-medium text-ai-ink">
            <Spinner className="size-4" /> Rewriting…
          </p>
        ) : null}
        {error ? <p className="text-[0.8125rem] font-medium text-gap-ink">{error}</p> : null}
        {options?.length ? (
          <ul className="space-y-2">
            {options.map((option, i) => (
              <li key={i}>
                <button
                  type="button"
                  onClick={() => {
                    onApply(option);
                    onOpenChange(false);
                    toast.success("Rewrite applied");
                  }}
                  className="group flex w-full items-start gap-2.5 rounded-control border border-line bg-surface p-3 text-left text-[0.8125rem] leading-relaxed text-ink-soft transition-colors hover:border-ai-line hover:bg-ai-soft"
                >
                  <Check aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-ink-ghost group-hover:text-ai-ink" />
                  {option}
                </button>
              </li>
            ))}
          </ul>
        ) : null}
      </PopoverContent>
    </Popover>
  );
}
