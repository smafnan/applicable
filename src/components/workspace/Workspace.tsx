"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useDeferredValue, useMemo, useRef, useState } from "react";
import { ArrowLeft, ClipboardCopy, Copy, Download, Eye, FileText, FileType2, Gauge, MoreHorizontal, Palette, PencilLine, Printer, RefreshCw, ScanText, Trash2 } from "lucide-react";
import { DesignCustomizer } from "@/components/design/DesignCustomizer";
import { DesignGallery } from "@/components/design/DesignGallery";
import { CoverLetterDocument } from "@/components/document/CoverLetterDocument";
import { PagedDocument, usePrintDocument, type PrintJob } from "@/components/document/PagedDocument";
import { ResumeDocument } from "@/components/document/ResumeDocument";
import { ContentEditor, type SectionLayout } from "@/components/editor/ContentEditor";
import { RewriteProvider, rewriteFacts, type RewriteCtx } from "@/components/editor/rewrite";
import { fullSectionOrder, syncCustomSections, withFullSectionOrder } from "@/components/editor/section-order";
import {
  Button,
  Callout,
  Checkbox,
  ConfirmDialog,
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  EmptyState,
  IconButton,
  Progress,
  ScoreRing,
  SegmentedControl,
  Select,
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  Skeleton,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  toast,
} from "@/components/ui";
import { ApiError } from "@/lib/api-types";
import { isAbort } from "@/lib/api-client";
import { checkCoverLetterIntegrity, checkIntegrity, coverLetterToPlainText, resumeToPlainText, scoreResume, usableKeywords } from "@/lib/ats";
import { analysisText } from "@/lib/job-text";
import { PRESET_DESIGNS, isPresetId, resolveDesign } from "@/lib/design/presets";
import type { DesignSpec } from "@/lib/design/spec";
import { buildCoverLetterDocx, buildResumeDocx } from "@/lib/export/docx";
import { copyText, downloadBlob, downloadText } from "@/lib/export/download";
import { aiCheckOf } from "@/lib/ai-check";
import { applyRegenerated, generateDocuments, isLetterFlag, withOptions } from "@/lib/generate";
import { useMediaQuery } from "@/lib/hooks/use-media-query";
import { usePrintShortcut } from "@/lib/hooks/use-print-shortcut";
import { cn } from "@/lib/utils";
import { documentFileStem, isProfileUsable, newId } from "@/lib/resume";
import { useAppStore, useApplication, useHydrated, useStorageStatus } from "@/lib/store";
import { APPLICATION_STATUSES, type Application, type ApplicationStatus, type CoverLetter, type GenerationOptions, type IntegrityFlag, type JobKeyword, type ResumeDoc, type SectionKey } from "@/lib/types";
import { dismissFlag as withDismissed, uniqueFlags, withoutDismissed } from "./flags";
import { CoverLetterEditor, LetterInsights, NoLetter } from "./LetterPanels";
import { OptionsForm } from "./options";
import { ScorePanel } from "./ScorePanel";

type DocKind = "cv" | "letter";
type View = "edit" | "preview" | "score";

export const STATUS_LABEL: Record<ApplicationStatus, string> = {
  draft: "Draft",
  ready: "Ready to send",
  applied: "Applied",
  interview: "Interview",
  offer: "Offer",
  rejected: "Closed",
};

const squash = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();

export function WorkspaceSkeleton() {
  return (
    <div className="space-y-6 p-6">
      <Skeleton className="h-10 w-72" />
      <div className="grid gap-6 lg:grid-cols-[28rem_1fr]">
        <Skeleton className="h-[70vh]" />
        <Skeleton className="hidden h-[70vh] lg:block" />
      </div>
    </div>
  );
}

export function Workspace({ id }: { id: string }) {
  const hydrated = useHydrated();
  const app = useApplication(id);
  if (!hydrated) return <WorkspaceSkeleton />;
  if (!app) {
    return (
      <div className="mx-auto max-w-xl px-4 py-20">
        <EmptyState
          icon={<FileText aria-hidden="true" />}
          title="This application isn’t here"
          action={
            <Button asChild variant="primary">
              <Link href="/">Back to applications</Link>
            </Button>
          }
        >
          It may have been deleted, or it was created in a different browser — applications are stored on the device that made them.
        </EmptyState>
      </div>
    );
  }
  return <WorkspaceInner app={app} />;
}

function SavedIndicator() {
  const status = useStorageStatus();
  return (
    <span className="text-[0.6875rem] font-semibold text-ink-faint" role="status">
      {status.saving ? "Saving…" : status.lastSavedAt ? "Saved" : ""}
    </span>
  );
}

function WorkspaceInner({ app }: { app: Application }) {
  const router = useRouter();
  const id = app.id;
  const profile = useAppStore((s) => s.profile);
  const customDesigns = useAppStore((s) => s.customDesigns);
  const pageSize = useAppStore((s) => s.settings.pageSize);
  const isDesktop = useMediaQuery("(min-width: 64rem)");

  const [doc, setDoc] = useState<DocKind>("cv");
  const [view, setView] = useState<View>("edit");
  const [plain, setPlain] = useState(false);
  const [pages, setPages] = useState(1);
  const [designOpen, setDesignOpen] = useState(false);
  const [regenOpen, setRegenOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [confirmSkill, setConfirmSkill] = useState<JobKeyword | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  /** The documents a running "Regenerate" will replace. Their editors are locked until it ends. */
  const [busyParts, setBusyParts] = useState<{ resume: boolean; letter: boolean } | null>(null);
  const abort = useRef<AbortController | null>(null);

  const update = useCallback((fn: (a: Application) => Application) => useAppStore.getState().updateApplication(id, fn), [id]);
  const design = useMemo(() => resolveDesign(app.designId, customDesigns, pageSize), [app.designId, customDesigns, pageSize]);
  // What the editor lists is what the preview, exports and score show, even for
  // a CV saved with a custom section missing from its section order.
  const resume = useMemo(() => withFullSectionOrder(app.resume), [app.resume]);
  const letter = app.coverLetter;
  const deferredResume = useDeferredValue(resume);
  const deferredLetter = useDeferredValue(letter);
  const { keywords } = app.analysis;

  const report = useMemo(() => scoreResume(deferredResume, app.analysis, { matches: app.matches, design }), [deferredResume, app.analysis, app.matches, design]);

  /* ---------------- accuracy flags: live deterministic + stored AI ---------------- */
  const { cvFlags, letterFlags } = useMemo(() => {
    const cvText = squash(resumeToPlainText(deferredResume));
    const letterText = deferredLetter ? squash(coverLetterToPlainText(deferredLetter, deferredResume.contact)) : "";
    const storedAi = app.integrity.filter((f) => f.source === "ai" && !f.dismissed);
    const live = (flags: IntegrityFlag[]) => withoutDismissed(flags, app.integrity);
    const still = (flags: IntegrityFlag[], text: string) => flags.filter((f) => f.text.trim() && text.includes(squash(f.text)));
    // The job title and the posting let the checks tell the employer's facts
    // ("you serve 2,000 hospitals") and the role's name apart from claims.
    const opts = { keywords, matches: app.matches, jobTitle: app.analysis.title };
    const letterOpts = { ...opts, jobText: app.job.rawText.trim() || analysisText(app.analysis) };
    // A CV section may be called "Cover letter": the CV tells an old flag of its own apart from the letter's.
    const aboutLetter = (f: IntegrityFlag) => isLetterFlag(f, deferredResume);
    const cv = [...(profile ? live(checkIntegrity(deferredResume, profile, opts)) : []), ...still(storedAi.filter((f) => !aboutLetter(f)), cvText)];
    const lt = deferredLetter ? [...(profile ? live(checkCoverLetterIntegrity(deferredLetter, profile, letterOpts)) : []), ...still(storedAi.filter(aboutLetter), letterText)] : [];
    return { cvFlags: uniqueFlags(cv), letterFlags: uniqueFlags(lt) };
  }, [app.integrity, app.matches, app.analysis, app.job.rawText, deferredResume, deferredLetter, keywords, profile]);

  // Whether the AI fact-check finished for each document: without it, a clean rule check is not a pass.
  const aiCheck = useMemo(() => aiCheckOf(app), [app]);

  const dismissFlag = (flag: IntegrityFlag) => update((a) => ({ ...a, integrity: withDismissed(a.integrity, flag) }));

  /* ---------------- AI rewrite context ---------------- */
  const rewriteCtx = useMemo<RewriteCtx>(() => {
    const usable = usableKeywords(keywords, app.matches);
    const inCv = new Set(report.coverage.filter((c) => c.found).map((c) => c.keywordId));
    return {
      jobTitle: app.analysis.title,
      keywords: usable.map((k) => k.term),
      suggestKeywords: usable.filter((k) => !inCv.has(k.id)).sort((a, b) => b.weight - a.weight).map((k) => k.term),
      facts: rewriteFacts(profile, resume),
      language: app.analysis.language,
    };
    // `resume` is only the fallback fact source when there is no profile.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [keywords, app.matches, app.analysis.title, app.analysis.language, report.coverage, profile]);

  /* ---------------- editing ---------------- */
  // Adding or deleting a custom section also updates the section order, which is what the outputs follow.
  const setResume = useCallback((fn: (r: ResumeDoc) => ResumeDoc) => update((a) => ({ ...a, resume: syncCustomSections(a.resume, fn(a.resume)) })), [update]);
  const setLetter = useCallback((fn: (l: CoverLetter) => CoverLetter) => update((a) => (a.coverLetter ? { ...a, coverLetter: fn(a.coverLetter) } : a)), [update]);

  const order = useMemo<SectionKey[]>(() => fullSectionOrder(resume), [resume]);

  const layout: SectionLayout = {
    order,
    hidden: resume.hiddenSections,
    titles: resume.sectionTitles,
    onMove: (key, dir) =>
      setResume((r) => {
        const i = order.indexOf(key);
        const j = i + dir;
        if (i < 0 || j < 0 || j >= order.length) return r;
        const next = order.slice();
        [next[i], next[j]] = [next[j], next[i]];
        return { ...r, sectionOrder: next };
      }),
    onToggle: (key) => setResume((r) => ({ ...r, hiddenSections: r.hiddenSections.includes(key) ? r.hiddenSections.filter((k) => k !== key) : [...r.hiddenSections, key] })),
    onTitle: (key, title) =>
      setResume((r) => {
        const titles = { ...r.sectionTitles };
        if (title) titles[key] = title;
        else delete titles[key];
        return { ...r, sectionTitles: titles };
      }),
  };

  const addSkill = (term: string) =>
    setResume((r) => {
      if (r.skills.some((g) => g.skills.some((s) => s.toLowerCase() === term.toLowerCase()))) return r;
      if (!r.skills.length) return { ...r, skills: [{ id: newId("skill"), name: "Skills", skills: [term] }] };
      return { ...r, skills: r.skills.map((g, i) => (i === 0 ? { ...g, skills: [...g.skills, term] } : g)) };
    });

  const confirmHaveSkill = (kw: JobKeyword) => {
    useAppStore.getState().updateProfile((p) => (p.confirmedSkills.some((s) => s.toLowerCase() === kw.term.toLowerCase()) ? p : { ...p, confirmedSkills: [...p.confirmedSkills, kw.term] }));
    update((a) => ({ ...a, matches: a.matches.map((m) => (m.keywordId === kw.id ? { ...m, status: "supported" as const, evidence: "Confirmed by you" } : m)) }));
    toast.success(`“${kw.term}” confirmed`, { description: "Saved to your profile. Add it to your skills or work it into a bullet." });
  };

  /* ---------------- design ---------------- */
  const allDesigns = useMemo(() => [...customDesigns, ...PRESET_DESIGNS].map((d) => (d.page.size === pageSize ? d : { ...d, page: { ...d.page, size: pageSize } })), [customDesigns, pageSize]);
  const customize = (next: DesignSpec) => {
    const store = useAppStore.getState();
    if (isPresetId(design.id)) {
      const copy: DesignSpec = { ...next, id: newId("design"), name: `${design.name} (custom)`, source: "custom" };
      store.saveDesign(copy);
      update((a) => ({ ...a, designId: copy.id }));
    } else {
      store.saveDesign(next);
    }
  };

  /* ---------------- regenerate ---------------- */
  const regenerate = async (parts: { resume: boolean; letter: boolean }, options: GenerationOptions) => {
    if (!isProfileUsable(profile)) {
      toast.error("Add your profile first", { description: "Drafting needs your career history." });
      return;
    }
    abort.current?.abort();
    const controller = new AbortController();
    abort.current = controller;
    // The editors of the documents being rewritten are locked until this ends (see `locked`),
    // so nothing typed meanwhile can be replaced by the new draft.
    const start = { resume: app.resume, coverLetter: app.coverLetter };
    setBusy(parts.resume ? "Tailoring your CV…" : "Writing your cover letter…");
    setBusyParts(parts);
    try {
      const result = await generateDocuments({
        profile,
        analysis: app.analysis,
        matches: app.matches,
        options,
        design,
        parts,
        resume,
        signal: controller.signal,
        onProgress: (_step, stage, message) => {
          if (stage !== "heartbeat" && message) setBusy(message);
        },
      });
      // A document changed anyway (e.g. in another tab) is kept, not overwritten.
      let kept: Array<"resume" | "letter"> = [];
      update((a) => {
        const next = applyRegenerated(a, result, start, options);
        kept = next.kept;
        return next.app;
      });
      const newResumeSaved = !!result.resume && !kept.includes("resume");
      if (kept.length) {
        const what = kept.length === 2 ? "CV and cover letter" : kept[0] === "resume" ? "CV" : "cover letter";
        toast.warning(`The new ${what} ${kept.length === 2 ? "were" : "was"} not applied`, {
          description: `The ${what} changed while ${kept.length === 2 ? "they were" : "it was"} being rewritten, so the changed version was kept. Use Regenerate to try again.`,
          duration: 12_000,
        });
      }
      if (result.letterError) {
        toast.error("The cover letter could not be written", { description: `${result.letterError.message} ${newResumeSaved ? "The new CV is saved; the previous letter was kept." : "The previous letter was kept."}`, duration: 12_000 });
      } else if (!kept.length) {
        toast.success(parts.resume && parts.letter ? "CV and cover letter rewritten" : parts.resume ? "CV rewritten" : "Cover letter ready");
      }
      if (!parts.resume && parts.letter) setDoc("letter");
    } catch (err) {
      if (!isAbort(err)) {
        // Nothing was written, but the choices made for the run are kept, so trying again starts from them.
        const current = useAppStore.getState().applications.find((a) => a.id === id);
        if (current && withOptions(current, options) !== current) update((a) => withOptions(a, options));
        toast.error("Drafting didn’t finish", { description: err instanceof ApiError ? err.message : "Something went wrong. Please try again." });
      }
    } finally {
      if (abort.current === controller) {
        abort.current = null;
        setBusy(null);
        setBusyParts(null);
      }
    }
  };

  /* ---------------- export ---------------- */
  const stem = documentFileStem(resume.contact.fullName, app.analysis.title, app.analysis.company);
  const fileName = `${stem}-${doc === "cv" ? "CV" : "Cover-Letter"}`;
  const docNode =
    doc === "cv" || !deferredLetter ? <ResumeDocument resume={deferredResume} design={design} /> : <CoverLetterDocument letter={deferredLetter} contact={deferredResume.contact} design={design} />;
  const plainText = doc === "cv" || !letter ? resumeToPlainText(resume, design.content.sectionTitles) : coverLetterToPlainText(letter, resume.contact);

  // With no letter written yet, the CV is printed (and named) instead.
  const printJob = (): PrintJob =>
    doc === "cv" || !letter
      ? { title: `${stem}-CV`, design, node: <ResumeDocument resume={resume} design={design} /> }
      : { title: fileName, design, node: <CoverLetterDocument letter={letter} contact={resume.contact} design={design} /> };
  // The browser's own Print menu prints the document shown too, not this page.
  const { print, portal } = usePrintDocument({ current: printJob });
  const exportPdf = () => {
    print(printJob());
    toast("Choose “Save as PDF” in the print dialog", { description: "Keep margins on “None” or “Default” and leave “Background graphics” ticked." });
  };
  const exportDocx = async () => {
    try {
      const meta = { jobTitle: app.analysis.title, company: app.analysis.company, keywords: rewriteCtx.keywords };
      const blob = doc === "cv" || !letter ? await buildResumeDocx(resume, design, meta) : await buildCoverLetterDocx(letter, resume.contact, design, meta);
      downloadBlob(`${fileName}.docx`, blob);
    } catch {
      toast.error("The Word file could not be created.");
    }
  };

  const showLetterEmpty = doc === "letter" && !letter;
  // Ctrl+P (Cmd+P on a Mac) prints the document shown, exactly as Export > PDF does.
  usePrintShortcut(() => {
    if (showLetterEmpty) toast("There is no cover letter to print yet", { description: "Write it first, or switch to the CV to print that." });
    else exportPdf();
  });
  /** The document in the left panel is being regenerated: editing it now would be lost, so it is paused. */
  const locked = !!busyParts && (doc === "cv" ? busyParts.resume : busyParts.letter && !!letter);
  const leftView: "edit" | "score" = view === "score" ? "score" : "edit";
  const showPreview = isDesktop || view === "preview";
  const showLeft = isDesktop || view !== "preview";
  const pageWarning = doc === "cv" ? (pages > 2 ? `This CV runs to ${pages} pages. Two is the most recruiters expect — trim older roles or lower the text size in Design.` : null) : pages > 1 ? "A cover letter should fit on one page. Shorten a paragraph or lower the text size in Design." : null;

  return (
    <RewriteProvider value={rewriteCtx}>
      <div className="flex flex-col lg:h-dvh lg:overflow-hidden">
        {/* ---------- top bar ---------- */}
        <header className="sticky top-14 z-20 shrink-0 space-y-3 border-b border-line bg-canvas/95 px-4 py-3 backdrop-blur lg:static lg:px-6">
          <div className="flex items-center gap-3">
            <Link href="/" aria-label="Back to applications" className="grid size-8 shrink-0 place-items-center rounded-control text-ink-muted transition-colors hover:bg-ink/6 hover:text-ink pointer-coarse:size-11">
              <ArrowLeft aria-hidden="true" className="size-4" />
            </Link>
            <ScoreRing value={report.score} size={44} label="ATS match score" animate={false} className="shrink-0" />
            <div className="min-w-0 flex-1">
              <h1 className="truncate text-[1.0625rem] leading-tight font-bold text-ink">{app.analysis.title || "Untitled role"}</h1>
              <p className="flex items-center gap-2 truncate text-xs font-medium text-ink-muted">
                <span className="truncate">{[app.analysis.company, app.analysis.location].filter(Boolean).join(" · ") || "Company not stated"}</span>
                <SavedIndicator />
              </p>
            </div>
            <div className="hidden items-center gap-2 lg:flex">
              <SegmentedControl
                aria-label="Document"
                size="sm"
                value={doc}
                onValueChange={setDoc}
                options={[
                  { value: "cv", label: "CV" },
                  { value: "letter", label: "Cover letter" },
                ]}
              />
              <Select aria-label="Status" size="sm" value={app.status} onValueChange={(v) => update((a) => ({ ...a, status: v }))} options={APPLICATION_STATUSES.map((s) => ({ value: s, label: STATUS_LABEL[s] }))} className="w-40" />
            </div>
            <Button variant="secondary" size="sm" leadingIcon={<Palette aria-hidden="true" />} onClick={() => setDesignOpen(true)} className="hidden sm:inline-flex">
              Design
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="primary" size="sm" leadingIcon={<Download aria-hidden="true" />}>
                  Export
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-64">
                <DropdownMenuLabel>{doc === "cv" ? "CV" : "Cover letter"}</DropdownMenuLabel>
                <DropdownMenuItem icon={<Printer aria-hidden="true" />} onSelect={exportPdf} disabled={showLetterEmpty}>
                  PDF — keeps the design
                </DropdownMenuItem>
                <DropdownMenuItem icon={<FileType2 aria-hidden="true" />} onSelect={() => void exportDocx()} disabled={showLetterEmpty}>
                  Word (.docx) — safest for ATS
                </DropdownMenuItem>
                <DropdownMenuItem icon={<FileText aria-hidden="true" />} onSelect={() => downloadText(`${fileName}.txt`, plainText)} disabled={showLetterEmpty}>
                  Plain text (.txt)
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  icon={<ClipboardCopy aria-hidden="true" />}
                  disabled={showLetterEmpty}
                  onSelect={async () => {
                    if (await copyText(plainText)) toast.success("Copied — ready to paste into a form");
                    else toast.error("Copying was blocked by the browser.");
                  }}
                >
                  Copy as text
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <IconButton aria-label="More actions" variant="ghost" size="sm">
                  <MoreHorizontal aria-hidden="true" />
                </IconButton>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-60">
                <DropdownMenuItem icon={<RefreshCw aria-hidden="true" />} onSelect={() => setRegenOpen(true)}>
                  Regenerate…
                </DropdownMenuItem>
                <DropdownMenuItem icon={<Palette aria-hidden="true" />} onSelect={() => setDesignOpen(true)} className="sm:hidden">
                  Design
                </DropdownMenuItem>
                <DropdownMenuItem
                  icon={<Copy aria-hidden="true" />}
                  onSelect={() => {
                    const copyId = useAppStore.getState().duplicateApplication(id);
                    if (copyId) {
                      toast.success("Application duplicated");
                      router.push(`/applications/${copyId}`);
                    }
                  }}
                >
                  Duplicate
                </DropdownMenuItem>
                {app.job.url ? (
                  <DropdownMenuItem icon={<Eye aria-hidden="true" />} onSelect={() => window.open(app.job.url, "_blank", "noopener")}>
                    Open the job posting
                  </DropdownMenuItem>
                ) : null}
                <DropdownMenuSeparator />
                <DropdownMenuItem icon={<Trash2 aria-hidden="true" />} tone="danger" onSelect={() => setDeleteOpen(true)}>
                  Delete application
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>

          {/* phone: document + view switchers */}
          <div className="flex items-center gap-2 lg:hidden">
            <SegmentedControl
              aria-label="Document"
              size="sm"
              value={doc}
              onValueChange={setDoc}
              options={[
                { value: "cv", label: "CV" },
                { value: "letter", label: "Letter" },
              ]}
            />
            <SegmentedControl
              aria-label="View"
              size="sm"
              layout="fill"
              className="flex-1"
              value={view}
              onValueChange={setView}
              options={[
                { value: "edit", label: "Edit", icon: <PencilLine aria-hidden="true" /> },
                { value: "preview", label: "Preview", icon: <Eye aria-hidden="true" /> },
                { value: "score", label: "Score", icon: <Gauge aria-hidden="true" /> },
              ]}
            />
          </div>
        </header>

        {busy ? (
          <div className="shrink-0 space-y-2 border-b border-ai-line bg-ai-soft px-4 py-3 lg:px-6" role="status">
            <div className="flex items-center justify-between gap-3">
              <p className="text-[0.8125rem] font-semibold text-ai-ink">{busy}</p>
              <Button variant="ghost" size="sm" onClick={() => abort.current?.abort()}>
                Cancel
              </Button>
            </div>
            <Progress value={null} label={busy} tone="ai" size="xs" />
          </div>
        ) : null}

        {/* ---------- body ---------- */}
        <div className="lg:grid lg:min-h-0 lg:flex-1 lg:grid-cols-[minmax(24rem,32rem)_minmax(0,1fr)]">
          {showLeft ? (
            <div className="scrollbar-quiet border-line lg:overflow-y-auto lg:border-r">
              <div className="sticky top-0 z-10 hidden border-b border-line bg-canvas/95 px-6 pt-3 backdrop-blur lg:block">
                <SegmentedControl
                  aria-label="Panel"
                  size="sm"
                  layout="fill"
                  className="mb-3"
                  value={leftView}
                  onValueChange={setView}
                  options={[
                    { value: "edit", label: "Edit", icon: <PencilLine aria-hidden="true" /> },
                    { value: "score", label: doc === "cv" ? `Score · ${report.score}` : "Review", icon: <Gauge aria-hidden="true" /> },
                  ]}
                />
              </div>
              <div className="p-4 lg:p-6">
                {locked ? (
                  <Callout
                    variant="info"
                    title={`Editing is paused while the ${doc === "cv" ? "CV" : "cover letter"} is rewritten`}
                    className="mb-4"
                    action={
                      <Button variant="secondary" size="sm" onClick={() => abort.current?.abort()}>
                        Cancel rewrite
                      </Button>
                    }
                  >
                    The new draft replaces this one, so changes made now would be lost. Cancel the rewrite to keep this version and edit it.
                  </Callout>
                ) : null}
                <div inert={locked || undefined} aria-busy={locked || undefined} className={cn("transition-opacity", locked && "opacity-60")}>
                  {doc === "cv" ? (
                    leftView === "edit" ? (
                      <ContentEditor value={resume} onChange={setResume} layout={layout} initialOpen="summary" />
                    ) : (
                      <ScorePanel report={report} baseline={app.baselineScore} keywords={keywords} matches={app.matches} flags={cvFlags} aiCheck={aiCheck.resume} onDismissFlag={dismissFlag} onAddSkill={addSkill} onConfirmSkill={setConfirmSkill} />
                    )
                  ) : !letter ? (
                    <NoLetter busy={!!busy} onWrite={() => void regenerate({ resume: false, letter: true }, { ...app.options, includeCoverLetter: true })} />
                  ) : leftView === "edit" ? (
                    <CoverLetterEditor letter={letter} onChange={setLetter} />
                  ) : (
                    <LetterInsights letter={letter} keywords={keywords} matches={app.matches} length={app.options.coverLength} flags={letterFlags} aiCheck={aiCheck.letter} onDismissFlag={dismissFlag} />
                  )}
                </div>
              </div>
            </div>
          ) : null}

          {showPreview ? (
            <div className="scrollbar-quiet desk-surface lg:overflow-y-auto">
              <div className="mx-auto max-w-[56rem] space-y-4 p-4 lg:p-8">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <SegmentedControl
                    aria-label="Preview mode"
                    size="sm"
                    value={plain ? "text" : "design"}
                    onValueChange={(v) => setPlain(v === "text")}
                    options={[
                      { value: "design", label: "Designed", icon: <Palette aria-hidden="true" /> },
                      { value: "text", label: "What an ATS reads", icon: <ScanText aria-hidden="true" /> },
                    ]}
                  />
                  <p className="text-xs font-semibold text-ink-muted">
                    {design.name} · {design.page.size}
                    {!plain && !showLetterEmpty ? ` · ${pages} ${pages === 1 ? "page" : "pages"}` : ""}
                  </p>
                </div>
                {pageWarning && !plain && !showLetterEmpty ? <Callout variant="warning">{pageWarning}</Callout> : null}
                {showLetterEmpty ? (
                  <div className="rounded-card border border-dashed border-line-strong bg-surface/70 p-10 text-center text-sm text-ink-muted">The cover letter will appear here once it is written.</div>
                ) : plain ? (
                  <pre className="sheet-paper overflow-x-auto rounded-[2px] p-6 font-mono text-[0.75rem] leading-relaxed whitespace-pre-wrap text-ink-soft sm:p-10">{plainText}</pre>
                ) : (
                  <PagedDocument design={design} maxScale={1.15} onPageCount={setPages}>
                    {docNode}
                  </PagedDocument>
                )}
                {app.notes && doc === "cv" && !plain ? (
                  <details className="rounded-card border border-line bg-surface/80 p-4 text-[0.8125rem] text-ink-soft">
                    <summary className="cursor-pointer font-bold text-ink">What was tailored, and why</summary>
                    <ul className="mt-3 space-y-1.5 leading-relaxed">
                      {app.notes.split("\n").filter(Boolean).map((n, i) => (
                        <li key={i} className="flex gap-2">
                          <span className="mt-2 size-1 shrink-0 rounded-full bg-ink-ghost" aria-hidden="true" />
                          {n}
                        </li>
                      ))}
                    </ul>
                  </details>
                ) : null}
              </div>
            </div>
          ) : null}
        </div>
      </div>

      {portal}

      <DesignSheet
        open={designOpen}
        onOpenChange={setDesignOpen}
        design={design}
        designs={allDesigns}
        onSelect={(d) => update((a) => ({ ...a, designId: d.id }))}
        onCustomize={customize}
        renderDoc={(d) => (doc === "cv" || !letter ? <ResumeDocument resume={deferredResume} design={d} /> : <CoverLetterDocument letter={letter} contact={deferredResume.contact} design={d} />)}
      />

      <RegenerateDialog key={regenOpen ? "open" : "closed"} open={regenOpen} onOpenChange={setRegenOpen} options={app.options} hasLetter={!!letter} initial={doc} onRun={(parts, options) => void regenerate(parts, options)} />

      <ConfirmDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        tone="danger"
        title="Delete this application?"
        description="The tailored CV and cover letter for this job will be removed from this browser. This cannot be undone."
        confirmLabel="Delete application"
        onConfirm={() => {
          useAppStore.getState().removeApplication(id);
          toast.success("Application deleted");
          router.replace("/");
        }}
      />

      <ConfirmDialog
        open={!!confirmSkill}
        onOpenChange={(o) => !o && setConfirmSkill(null)}
        title={`Do you have “${confirmSkill?.term ?? ""}”?`}
        description="Only confirm what you could back up in an interview. It is saved to your profile and can then be used in this CV and future ones."
        confirmLabel="Yes, I have this"
        onConfirm={() => {
          if (confirmSkill) confirmHaveSkill(confirmSkill);
        }}
      />
    </RewriteProvider>
  );
}

/* ------------------------------------------------------------------ */

function DesignSheet({ open, onOpenChange, design, designs, onSelect, onCustomize, renderDoc }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  design: DesignSpec;
  designs: DesignSpec[];
  onSelect: (design: DesignSpec) => void;
  onCustomize: (next: DesignSpec) => void;
  renderDoc: (design: DesignSpec) => React.ReactNode;
}) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent size="lg">
        <SheetHeader>
          <SheetTitle>Design</SheetTitle>
          <SheetDescription>Same content, different look. Switching never changes your wording.</SheetDescription>
        </SheetHeader>
        <SheetBody>
          <Tabs defaultValue="gallery">
            <TabsList variant="pill" fill className="mb-5">
              <TabsTrigger value="gallery">Choose a design</TabsTrigger>
              <TabsTrigger value="customize">Customise</TabsTrigger>
            </TabsList>
            <TabsContent value="gallery" className="space-y-5">
              {open ? <DesignGallery designs={designs} selectedId={design.id} onSelect={onSelect} renderDoc={renderDoc} thumbWidth={150} /> : null}
              <p className="text-xs leading-relaxed text-ink-muted">
                Want your own look?{" "}
                <Link href="/designs" className="font-bold text-accent-ink underline underline-offset-2">
                  Upload a sample CV
                </Link>{" "}
                and Applicable will recreate its design.
              </p>
            </TabsContent>
            <TabsContent value="customize">
              <DesignCustomizer design={design} onChange={onCustomize} />
            </TabsContent>
          </Tabs>
        </SheetBody>
      </SheetContent>
    </Sheet>
  );
}

function RegenerateDialog({ open, onOpenChange, options, hasLetter, initial, onRun }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  options: GenerationOptions;
  hasLetter: boolean;
  initial: DocKind;
  onRun: (parts: { resume: boolean; letter: boolean }, options: GenerationOptions) => void;
}) {
  const [draft, setDraft] = useState(options);
  const [parts, setParts] = useState({ resume: initial === "cv", letter: initial === "letter" || !hasLetter });
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="md">
        <DialogHeader>
          <DialogTitle>Regenerate</DialogTitle>
          <DialogDescription>Write a fresh draft from your profile. A regenerated document replaces the current one, including your edits to it.</DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-5">
          <div className="space-y-2.5">
            <Checkbox checked={parts.resume} onCheckedChange={(v) => setParts((p) => ({ ...p, resume: v }))} label="CV" description="Re-tailor the CV for this job." />
            <Checkbox checked={parts.letter} onCheckedChange={(v) => setParts((p) => ({ ...p, letter: v }))} label="Cover letter" description={hasLetter ? "Rewrite the letter against the CV." : "Write a letter against the CV."} />
          </div>
          <OptionsForm value={draft} onChange={setDraft} showLetterToggle={false} />
        </DialogBody>
        <DialogFooter>
          <Button variant="secondary" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            variant="primary"
            disabled={!parts.resume && !parts.letter}
            leadingIcon={<RefreshCw aria-hidden="true" />}
            onClick={() => {
              onOpenChange(false);
              onRun(parts, { ...draft, includeCoverLetter: draft.includeCoverLetter || parts.letter });
            }}
          >
            Regenerate
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
