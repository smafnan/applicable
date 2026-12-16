"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowRight, Building2, Check, Link2, MapPin, Plus, TextCursorInput } from "lucide-react";
import { DesignGallery } from "@/components/design/DesignGallery";
import { ResumeDocument } from "@/components/document/ResumeDocument";
import { PageContainer } from "@/components/shell/AppShell";
import { Button, Callout, Card, PageHeader, RegisterMark, ScoreRing, Skeleton, Stepper, Textarea, Tooltip, toast, type RegisterState, type StepItem } from "@/components/ui";
import { OptionsForm } from "@/components/workspace/options";
import { ApiError } from "@/lib/api-types";
import { api, isAbort } from "@/lib/api-client";
import { scoreResume } from "@/lib/ats";
import { DEFAULT_DESIGN_ID, PRESET_DESIGNS, resolveDesign } from "@/lib/design/presets";
import { waitNote } from "@/lib/engine-labels";
import { generateDocuments } from "@/lib/generate";
import { missingSetup, useAiStatus } from "@/lib/hooks/use-ai-status";
import { isProfileUsable, newId, profileToResume } from "@/lib/resume";
import { flushAppStore, useAppStore, useHydrated } from "@/lib/store";
import { trackingSchema, type Application, type GenerationOptions, type JobAnalysis, type JobKeyword, type JobPosting, type KeywordMatch, type MasterProfile } from "@/lib/types";
import { cn, countWords, hostnameOf, looksLikeUrl } from "@/lib/utils";

export const DRAFT_KEY = "applicable:new-job-draft";

interface Draft {
  input: string;
  /** Start analysing straight away (set by the dashboard composer). */
  auto?: boolean;
}

export function saveJobDraft(draft: Draft): void {
  try {
    sessionStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
  } catch {
    /* private mode: the wizard simply starts empty */
  }
}

function readDraft(): Draft {
  try {
    const raw = sessionStorage.getItem(DRAFT_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<Draft>;
      if (typeof parsed.input === "string") return { input: parsed.input, auto: parsed.auto === true };
    }
  } catch {
    /* ignore */
  }
  return { input: "" };
}

type Phase = "input" | "analyzing" | "review" | "generating";
interface Problem {
  title: string;
  message: string;
  action?: { href: string; label: string };
}

function describe(err: unknown, fallbackTitle: string): Problem {
  if (err instanceof ApiError) {
    if (err.code === "no_api_key" || err.code === "invalid_api_key") return { title: "Claude isn’t connected", message: err.message, action: { href: "/settings", label: "Open settings" } };
    if (err.code === "engine_unavailable") return { title: "The AI engine isn’t ready", message: err.message, action: { href: "/settings", label: "Open settings" } };
    if (err.code === "access_denied") return { title: "Access code needed", message: err.message, action: { href: "/settings", label: "Open settings" } };
    if (err.code === "fetch_failed") return { title: "That link couldn’t be read", message: `${err.message} Open the posting, copy the full description and paste it here instead.` };
    return { title: fallbackTitle, message: err.message };
  }
  return { title: fallbackTitle, message: "Something went wrong. Check your connection and try again." };
}

export function NewApplication() {
  const hydrated = useHydrated();
  // With cacheComponents, /new stays mounted (hidden) after the user leaves it,
  // so its state would come back on the next visit: a finished or cancelled run,
  // and the job text of the last visit instead of a newly pasted one. bfcacheId
  // changes on every push/replace to /new and stays the same on back/forward,
  // so each new visit gets a fresh wizard that re-reads the saved draft, while
  // the browser's Back button still returns to the step the user left.
  const { bfcacheId } = useRouter();
  if (!hydrated) {
    return (
      <PageContainer size="md">
        <Skeleton className="mb-6 h-12 w-80" />
        <Skeleton className="h-72" />
      </PageContainer>
    );
  }
  return <Wizard key={bfcacheId} />;
}

function Wizard() {
  const router = useRouter();
  const profile = useAppStore((s) => s.profile);
  const settings = useAppStore((s) => s.settings);
  const customDesigns = useAppStore((s) => s.customDesigns);
  const ai = useAiStatus();
  const missing = missingSetup(ai);

  const [draft] = useState(readDraft);
  const [input, setInput] = useState(draft.input);
  const [phase, setPhase] = useState<Phase>("input");
  const [problem, setProblem] = useState<Problem | null>(null);
  const [message, setMessage] = useState("");
  const [stage, setStage] = useState(0);
  const [job, setJob] = useState<JobPosting | null>(null);
  const [analysis, setAnalysis] = useState<JobAnalysis | null>(null);
  const [matches, setMatches] = useState<KeywordMatch[]>([]);
  const [fetchWarnings, setFetchWarnings] = useState<string[]>([]);
  const [confirmed, setConfirmed] = useState<Set<string>>(new Set());
  const [options, setOptions] = useState<GenerationOptions>(settings.defaultOptions);
  const [designId, setDesignId] = useState(settings.defaultDesignId || DEFAULT_DESIGN_ID);
  const abort = useRef<AbortController | null>(null);
  const autoStarted = useRef(false);

  const ready = isProfileUsable(profile);
  const trimmed = input.trim();
  const isLink = looksLikeUrl(trimmed);
  const words = countWords(trimmed);
  const canAnalyze = ready && ai.ready !== false && (isLink || trimmed.length >= 200);

  useEffect(() => () => abort.current?.abort(), []);

  const analyze = async (p: MasterProfile) => {
    abort.current?.abort();
    const controller = new AbortController();
    abort.current = controller;
    setProblem(null);
    setPhase("analyzing");
    setStage(0);
    setMessage(isLink ? `Reading the posting on ${hostnameOf(trimmed)}…` : "Reading the job description…");
    try {
      let text = trimmed;
      let url = "";
      let warnings: string[] = [];
      if (isLink) {
        url = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
        const fetched = await api.fetchJob(url, controller.signal);
        text = fetched.text;
        url = fetched.finalUrl || url;
        warnings = fetched.warnings;
      }
      setStage(1);
      setMessage("Working out what this employer is really asking for…");
      const result = await api.analyzeJob({ text, url: url || undefined }, { signal: controller.signal, onProgress: (s, m) => s !== "heartbeat" && m && setMessage(m) });
      setStage(2);
      setMessage("Comparing the job with your profile…");
      const matched = await api.match({ profile: p, analysis: result }, { signal: controller.signal, onProgress: (s, m) => s !== "heartbeat" && m && setMessage(m) });
      setJob({ url, rawText: text, source: url ? "url" : "paste", fetchedAt: new Date().toISOString() });
      setAnalysis(result);
      setMatches(matched.matches);
      setFetchWarnings(warnings);
      setConfirmed(new Set());
      setPhase("review");
      window.scrollTo({ top: 0 });
    } catch (err) {
      if (isAbort(err)) {
        setPhase("input");
        return;
      }
      setProblem(describe(err, "The job couldn’t be analysed"));
      setPhase("input");
    }
  };

  // Arriving from the dashboard composer: start straight away.
  useEffect(() => {
    if (autoStarted.current || !draft.auto || !canAnalyze || ai.ready !== true || !isProfileUsable(profile)) return;
    autoStarted.current = true;
    saveJobDraft({ input: draft.input });
    void analyze(profile);
    // Runs once when the prerequisites are known.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ai.ready, canAnalyze]);

  const design = useMemo(() => resolveDesign(designId, customDesigns, settings.pageSize), [designId, customDesigns, settings.pageSize]);
  const baseResume = useMemo(() => (profile ? profileToResume(profile) : null), [profile]);
  const effectiveMatches = useMemo(
    () => matches.map((m) => (confirmed.has(m.keywordId) ? { ...m, status: "supported" as const, evidence: "Confirmed by you" } : m)),
    [matches, confirmed],
  );
  const baseline = useMemo(() => (analysis && baseResume ? scoreResume(baseResume, analysis, { matches: effectiveMatches, design }).score : null), [analysis, baseResume, effectiveMatches, design]);

  const generate = async () => {
    if (!isProfileUsable(profile) || !analysis || !job) return;
    abort.current?.abort();
    const controller = new AbortController();
    abort.current = controller;
    setProblem(null);
    setPhase("generating");
    setStage(0);
    setMessage("Tailoring your CV to this job…");
    window.scrollTo({ top: 0 });

    // Skills the user just confirmed become part of the profile before drafting.
    const confirmedTerms = analysis.keywords.filter((k) => confirmed.has(k.id)).map((k) => k.term);
    let p = profile;
    if (confirmedTerms.length) {
      const have = new Set(profile.confirmedSkills.map((s) => s.toLowerCase()));
      p = { ...profile, confirmedSkills: [...profile.confirmedSkills, ...confirmedTerms.filter((t) => !have.has(t.toLowerCase()))] };
      useAppStore.getState().setProfile(p);
    }

    try {
      const result = await generateDocuments({
        profile: p,
        analysis,
        matches: effectiveMatches,
        options,
        design,
        parts: { resume: true, letter: options.includeCoverLetter },
        signal: controller.signal,
        onProgress: (step, s, m) => {
          if (s === "heartbeat") return;
          if (step === "letter") setStage(2);
          else if (s === "audit" || s === "revise" || s === "score") setStage(1);
          if (m) setMessage(m);
        },
      });
      if (!result.resume) throw new Error("no resume");
      const now = new Date().toISOString();
      const app: Application = {
        id: newId("app"),
        createdAt: now,
        updatedAt: now,
        status: "draft",
        job,
        analysis,
        matches: effectiveMatches,
        resume: result.resume,
        coverLetter: result.coverLetter ?? null,
        designId: design.id,
        integrity: result.integrity,
        options,
        baselineScore: baseline,
        notes: result.notes.join("\n"),
        aiCheck: result.aiCheck,
        origin: "tailored",
        history: [{ at: now, status: "draft", note: "" }],
        tracking: trackingSchema.parse({}),
      };
      useAppStore.getState().addApplication(app);
      void flushAppStore();
      abort.current = null;
      try {
        sessionStorage.removeItem(DRAFT_KEY);
      } catch {
        /* ignore */
      }
      router.replace(`/applications/${app.id}`);
      if (result.letterError) {
        toast.error("The cover letter could not be written", {
          description: `${result.letterError.message} Your CV is saved: open the Cover letter tab to try the letter again.`,
          duration: 12_000,
        });
      }
    } catch (err) {
      if (!isAbort(err)) setProblem(describe(err, "Drafting didn’t finish"));
      setPhase("review");
    }
  };

  /* ---------------- progress screens ---------------- */
  if (phase === "analyzing" || phase === "generating") {
    const labels =
      phase === "analyzing"
        ? [isLink ? "Read the posting" : "Read the description", "Extract requirements & keywords", "Compare with your profile"]
        : ["Tailor the CV to the job", "Check every claim against your profile", ...(options.includeCoverLetter ? ["Write the cover letter"] : [])];
    const steps: StepItem[] = labels.map((label, i) => ({ id: String(i), label, status: i < stage ? "done" : i === stage ? "active" : "pending" }));
    return (
      <PageContainer size="md">
        <div className="mx-auto max-w-lg space-y-8 py-8 sm:py-16">
          <div className="space-y-3 text-center">
            <span aria-hidden="true" className="relative isolate mx-auto block size-14">
              <span className="absolute top-0 left-0 size-10 rounded-[1px] bg-ask" />
              <span className="absolute top-0 left-0 size-10 animate-seek-register rounded-[1px] bg-you mix-blend-multiply [--from-x:1rem] [--from-y:1rem]" />
            </span>
            <h1 className="text-display text-[1.75rem] text-ink">{phase === "analyzing" ? "Reading the job…" : "Writing your application…"}</h1>
            <p className="min-h-10 text-sm leading-relaxed text-ink-muted" role="status">
              {message}
            </p>
          </div>
          <div
            role="progressbar"
            aria-label="Working"
            aria-valuemin={0}
            aria-valuemax={steps.length}
            aria-valuenow={Math.min(stage, steps.length)}
            aria-valuetext={`Step ${Math.min(stage + 1, steps.length)} of ${steps.length}: ${labels[Math.min(stage, labels.length - 1)]}`}
            className="flex gap-1"
          >
            {steps.map((step) => (
              <span key={step.id} className={cn("relative h-2 flex-1 overflow-hidden rounded-[1px]", step.status === "done" ? "bg-matched" : "bg-ink/10")}>
                {step.status === "active" ? <span className="absolute inset-y-0 left-0 w-2/5 animate-progress-sweep bg-ask" /> : null}
              </span>
            ))}
          </div>
          <Card padding="lg">
            <Stepper aria-label="Progress" orientation="vertical" steps={steps} busy />
          </Card>
          <p className="text-center text-xs leading-relaxed text-ink-faint">
            {waitNote(phase, ai.engine)}
          </p>
          <div className="text-center">
            <Button variant="ghost" onClick={() => abort.current?.abort()}>
              Cancel
            </Button>
          </div>
        </div>
      </PageContainer>
    );
  }

  /* ---------------- review ---------------- */
  if (phase === "review" && analysis && baseResume) {
    return (
      <Review
        analysis={analysis}
        matches={effectiveMatches}
        originalMatches={matches}
        confirmed={confirmed}
        onToggleConfirm={(id) =>
          setConfirmed((prev) => {
            const next = new Set(prev);
            if (next.has(id)) next.delete(id);
            else next.add(id);
            return next;
          })
        }
        baseline={baseline}
        warnings={[...fetchWarnings, ...analysis.warnings]}
        problem={problem}
        options={options}
        onOptions={setOptions}
        designId={design.id}
        onDesign={setDesignId}
        designs={[...customDesigns, ...PRESET_DESIGNS]}
        renderDoc={(d) => <ResumeDocument resume={baseResume} design={d} />}
        onBack={() => setPhase("input")}
        onGenerate={() => void generate()}
      />
    );
  }

  /* ---------------- input ---------------- */
  return (
    <PageContainer size="md">
      <PageHeader
        title="Which job are you applying for?"
        description="Paste the link to the posting, or the full job description. Applicable reads it the way an applicant tracking system does, then tailors your CV and cover letter to it."
      />
      <div className="space-y-5">
        {!ready ? (
          <Callout variant="warning" title="Add your CV first" action={<Button asChild variant="primary" size="sm"><Link href="/profile">Set up my profile</Link></Button>}>
            Applicable tailors what is true about you, so it needs your career history before it can write anything. Your job text below is kept.
          </Callout>
        ) : null}
        {ready && missing ? (
          <Callout variant="warning" title={missing === "code" ? "Enter your access code" : missing === "engine" ? "Choose an AI engine to start drafting" : "Connect Claude to start drafting"} action={<Button asChild variant="primary" size="sm"><Link href="/settings">Open settings</Link></Button>}>
            {missing === "code"
              ? "This deployment is protected by an access code."
              : missing === "engine"
                ? "In Settings, pick your Claude plan, a model on this computer, or an API key. The one you picked is not ready yet."
              : missing === "key-and-code"
                ? "Add your Claude API key and the access code you were given in Settings. Both are stored only in this browser."
                : "Add your Claude API key in Settings. It is stored only in this browser."}
          </Callout>
        ) : null}
        {problem ? (
          <Callout variant="danger" role="alert" title={problem.title} onDismiss={() => setProblem(null)} action={problem.action ? <Button asChild size="sm" variant="secondary"><Link href={problem.action.href}>{problem.action.label}</Link></Button> : undefined}>
            {problem.message}
          </Callout>
        ) : null}

        <div className="press-plate-ask press-job rounded-[2px] bg-ask p-4 sm:p-5">
          <h2 className="mb-3 text-[0.9375rem] font-bold text-ink">The job</h2>
        <Card padding="none" className="press-input overflow-hidden rounded-[2px] border-0 shadow-raised">
          <Textarea
            autoGrow
            minRows={9}
            maxRows={22}
            value={input}
            onChange={(e) => {
              setInput(e.target.value);
              saveJobDraft({ input: e.target.value });
            }}
            aria-label="Job link or job description"
            placeholder={"https://company.com/careers/senior-product-manager\n\nor paste the whole job description here"}
            wrapperClassName="border-0 shadow-none ring-0 focus-within:ring-0 rounded-none"
            className="p-5 text-[0.9375rem] leading-relaxed"
          />
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line bg-surface-soft px-5 py-3.5">
            <p className="flex items-center gap-2 text-[0.8125rem] font-semibold text-ink-muted">
              {isLink ? (
                <>
                  <Link2 aria-hidden="true" className="size-4 text-ask-ink" /> Link to {hostnameOf(trimmed)}. Applicable will fetch the posting.
                </>
              ) : trimmed ? (
                <>
                  <TextCursorInput aria-hidden="true" className="size-4 text-ask-ink" /> Job description · {words} words
                  {trimmed.length < 200 ? <span className="text-attention-ink">Paste the full posting for best results.</span> : null}
                </>
              ) : (
                "A link or pasted text both work"
              )}
            </p>
            <Button variant="primary" size="lg" disabled={!canAnalyze} trailingIcon={<ArrowRight aria-hidden="true" />} onClick={() => profile && void analyze(profile)}>
              Analyse this job
            </Button>
          </div>
        </Card>
        </div>
        <p className="text-xs leading-relaxed text-ink-faint">
          Some job boards (LinkedIn, Indeed) block automated reading. If a link fails, open the posting, select the whole description, copy and paste it here.
        </p>
      </div>
    </PageContainer>
  );
}

/* ------------------------------------------------------------------ */

const WORK_MODE = { onsite: "On-site", hybrid: "Hybrid", remote: "Remote", unspecified: "" } as const;

type TokenState = "matched" | "close" | "ai" | "gap" | "confirmed";
const TOKEN_MARK: Record<TokenState, RegisterState> = { matched: "exact", close: "close", ai: "ai", gap: "gap", confirmed: "exact" };

/** A keyword from the posting with its register mark. Must-haves are set bold. */
function KeywordToken({ kw, tone, onClick, pressed, title }: { kw: JobKeyword; tone: TokenState; onClick?: () => void; pressed?: boolean; title: string }) {
  const must = kw.importance === "must";
  const className = cn(
    "inline-flex min-h-8 items-center gap-1.5 rounded-[3px] border bg-surface px-2.5 text-[0.8125rem] text-ink transition-colors duration-150",
    must ? "border-line-strong font-bold" : "border-line font-medium",
    onClick && "hover:border-ink hover:bg-surface-soft pointer-coarse:min-h-11",
    pressed && "border-matched bg-matched-soft",
  );
  const body = (
    <>
      <RegisterMark state={TOKEN_MARK[tone]} />
      {kw.term}
      {must ? <span className="sr-only"> (must-have)</span> : null}
      {onClick ? pressed ? <Check aria-hidden="true" className="size-3.5" /> : <Plus aria-hidden="true" className="size-3.5" /> : null}
    </>
  );
  return (
    <Tooltip content={title}>
      {onClick ? (
        <button type="button" onClick={onClick} aria-pressed={pressed} className={className}>
          {body}
        </button>
      ) : (
        <span className={className}>{body}</span>
      )}
    </Tooltip>
  );
}

function Review(props: {
  analysis: JobAnalysis;
  matches: KeywordMatch[];
  originalMatches: KeywordMatch[];
  confirmed: Set<string>;
  onToggleConfirm: (id: string) => void;
  baseline: number | null;
  warnings: string[];
  problem: Problem | null;
  options: GenerationOptions;
  onOptions: (o: GenerationOptions) => void;
  designId: string;
  onDesign: (id: string) => void;
  designs: ReturnType<typeof resolveDesign>[];
  renderDoc: (d: ReturnType<typeof resolveDesign>) => React.ReactNode;
  onBack: () => void;
  onGenerate: () => void;
}) {
  const { analysis, originalMatches, confirmed, baseline } = props;
  const status = new Map(originalMatches.map((m) => [m.keywordId, m]));
  const sorted = [...analysis.keywords].sort((a, b) => b.weight - a.weight);
  const have = sorted.filter((k) => (status.get(k.id)?.status ?? "missing") !== "missing");
  const gaps = sorted.filter((k) => (status.get(k.id)?.status ?? "missing") === "missing");
  const mustTotal = sorted.filter((k) => k.importance === "must").length;
  const mustHave = sorted.filter((k) => k.importance === "must" && ((status.get(k.id)?.status ?? "missing") !== "missing" || confirmed.has(k.id))).length;
  const meta = [analysis.company, analysis.location, WORK_MODE[analysis.workMode], analysis.seniority, analysis.employmentType].filter(Boolean);

  return (
    <PageContainer size="lg">
      <PageHeader
        back={{ href: "/", label: "Applications" }}
        title={analysis.title || "This job"}
        description={
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
            {analysis.company ? (
              <span className="inline-flex items-center gap-1.5">
                <Building2 aria-hidden="true" className="size-4" />
                {analysis.company}
              </span>
            ) : null}
            {analysis.location ? (
              <span className="inline-flex items-center gap-1.5">
                <MapPin aria-hidden="true" className="size-4" />
                {analysis.location}
              </span>
            ) : null}
            {meta.slice(2).map((m) => (
              <span key={m}>{m}</span>
            ))}
          </span>
        }
      />

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="space-y-6">
          {props.problem ? (
            <Callout variant="danger" role="alert" title={props.problem.title} action={props.problem.action ? <Button asChild size="sm" variant="secondary"><Link href={props.problem.action.href}>{props.problem.action.label}</Link></Button> : undefined}>
              {props.problem.message}
            </Callout>
          ) : null}
          {props.warnings.map((w, i) => (
            <Callout key={i} variant="warning">
              {w}
            </Callout>
          ))}

          <Card padding="lg" className="space-y-5">
            <div className="flex items-center gap-5">
              <ScoreRing value={baseline} size={92} label="Current match score" />
              <div className="space-y-1">
                <h2 className="text-display text-[1.375rem] leading-snug text-ink">Your CV today, against this job</h2>
                <p className="text-data text-[0.8125rem] font-medium text-ink-soft">
                  {have.length + confirmed.size} of {sorted.length} keywords · {mustHave} of {mustTotal} must-haves
                </p>
                <p className="text-[0.8125rem] leading-relaxed text-ink-muted">Tailoring rewrites your real experience in this posting’s language and puts the right terms where recruiters and ATS look first.</p>
              </div>
            </div>
            {analysis.summary ? <p className="border-t border-line pt-4 text-sm leading-relaxed text-ink-soft">{analysis.summary}</p> : null}
          </Card>

          <Card padding="lg" className="space-y-4">
            <div>
              <h2 className="text-[1.0625rem] font-bold text-ink">You already match</h2>
              <p className="text-[0.8125rem] text-ink-muted">Found in your profile. These will be worked into the CV in the posting’s exact wording.</p>
            </div>
            <div className="flex flex-wrap gap-2">
              {have.length ? (
                have.map((k) => {
                  const m = status.get(k.id);
                  const viaAi = m?.status === "supported";
                  return <KeywordToken key={k.id} kw={k} tone={viaAi ? "ai" : m?.status === "variant" ? "close" : "matched"} title={viaAi ? `Supported by your profile: “${m?.evidence ?? ""}”` : (m?.evidence || "In your profile")} />;
                })
              ) : (
                <p className="text-sm text-ink-muted">No direct matches yet. Check the gaps below.</p>
              )}
            </div>
            <p className="flex flex-wrap gap-x-4 gap-y-1 text-[0.6875rem] font-semibold text-ink-faint">
              <span className="inline-flex items-center gap-1.5"><RegisterMark state="exact" /> In your profile, same wording</span>
              <span className="inline-flex items-center gap-1.5"><RegisterMark state="close" /> In your profile, other wording</span>
              <span className="inline-flex items-center gap-1.5"><RegisterMark state="ai" /> Backed by a quote from your profile</span>
              <span className="inline-flex items-center gap-1.5"><strong className="font-bold text-ink">Bold</strong> Must-have</span>
            </p>
          </Card>

          {gaps.length ? (
            <Card padding="lg" className="space-y-4">
              <div>
                <h2 className="text-[1.0625rem] font-bold text-ink">Gaps: do you have any of these?</h2>
                <p className="text-[0.8125rem] leading-relaxed text-ink-muted">
                  The posting asks for these and your profile doesn’t mention them. Choose the ones you really have and they’ll be used. Anything you leave is kept out. Applicable never invents experience.
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                {gaps.map((k) => (
                  <KeywordToken key={k.id} kw={k} tone={confirmed.has(k.id) ? "confirmed" : "gap"} pressed={confirmed.has(k.id)} onClick={() => props.onToggleConfirm(k.id)} title={k.evidence ? `From the posting: “${k.evidence}”` : "Asked for in the posting"} />
                ))}
              </div>
            </Card>
          ) : null}

          {analysis.responsibilities.length || analysis.mustHaves.length ? (
            <Card padding="lg">
              <details>
                <summary className="cursor-pointer text-[1.0625rem] font-bold text-ink">What the employer is asking for</summary>
                <div className="mt-4 grid gap-6 sm:grid-cols-2">
                  {[
                    { title: "Requirements", items: analysis.mustHaves },
                    { title: "Nice to have", items: analysis.niceToHaves },
                    { title: "The role", items: analysis.responsibilities },
                    { title: "Values", items: analysis.companyValues },
                  ]
                    .filter((g) => g.items.length)
                    .map((g) => (
                      <div key={g.title} className="space-y-2">
                        <h3 className="text-[0.8125rem] font-bold text-ink">{g.title}</h3>
                        <ul className="space-y-1.5 text-[0.8125rem] leading-relaxed text-ink-soft">
                          {g.items.slice(0, 8).map((item, i) => (
                            <li key={i} className="flex gap-2">
                              <span className="mt-2 size-1 shrink-0 rounded-full bg-ink-ghost" aria-hidden="true" />
                              {item}
                            </li>
                          ))}
                        </ul>
                      </div>
                    ))}
                </div>
              </details>
            </Card>
          ) : null}

          <Card padding="lg" className="space-y-4">
            <h2 className="text-[1.0625rem] font-bold text-ink">Pick a design</h2>
            <p className="-mt-2 text-[0.8125rem] text-ink-muted">You can change it any time. The wording stays the same.</p>
            <DesignGallery designs={props.designs} selectedId={props.designId} onSelect={(d) => props.onDesign(d.id)} renderDoc={props.renderDoc} thumbWidth={124} />
          </Card>
        </div>

        <aside className="space-y-5 lg:sticky lg:top-6 lg:self-start">
          <Card padding="lg" className="space-y-5">
            <h2 className="text-[1.0625rem] font-bold text-ink">How should it read?</h2>
            <OptionsForm value={props.options} onChange={props.onOptions} />
            <Button variant="primary" size="lg" fullWidth trailingIcon={<ArrowRight aria-hidden="true" />} onClick={props.onGenerate}>
              {props.options.includeCoverLetter ? "Create CV & cover letter" : "Create my CV"}
            </Button>
            <Button variant="ghost" fullWidth onClick={props.onBack}>
              Change the job
            </Button>
          </Card>
        </aside>
      </div>
    </PageContainer>
  );
}
