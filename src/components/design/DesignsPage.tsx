"use client";

import { useMemo, useRef, useState } from "react";
import { ArrowLeft, ImageUp, Save, Star, Trash2, WandSparkles } from "lucide-react";
import { CoverLetterDocument } from "@/components/document/CoverLetterDocument";
import { PagedDocument } from "@/components/document/PagedDocument";
import { ResumeDocument } from "@/components/document/ResumeDocument";
import { PageContainer } from "@/components/shell/AppShell";
import { Badge, Button, Callout, Card, ConfirmDialog, FileDrop, PageHeader, SegmentedControl, Skeleton, toast } from "@/components/ui";
import { ApiError } from "@/lib/api-types";
import { api, isAbort } from "@/lib/api-client";
import { DEFAULT_DESIGN_ID, PRESET_DESIGNS, isPresetId } from "@/lib/design/presets";
import { SAMPLE_COVER_LETTER, SAMPLE_RESUME } from "@/lib/design/sample";
import type { DesignSpec } from "@/lib/design/spec";
import { missingSetup, useAiStatus } from "@/lib/hooks/use-ai-status";
import { isProfileUsable, newId, profileToResume } from "@/lib/resume";
import { useAppStore, useHydrated } from "@/lib/store";
import { AtsSafety, DesignGallery } from "./DesignGallery";
import { DesignCustomizer } from "./DesignCustomizer";

const SAMPLE_ACCEPT = [".pdf", ".png", ".jpg", ".jpeg", ".webp"] as const;

interface Editing {
  spec: DesignSpec;
  /** Not saved yet (a preset being customised, or a design just read from a sample). */
  isNew: boolean;
  observations: string[];
}

export function DesignsPage() {
  const hydrated = useHydrated();
  const profile = useAppStore((s) => s.profile);
  const customDesigns = useAppStore((s) => s.customDesigns);
  const settings = useAppStore((s) => s.settings);
  const ai = useAiStatus();
  const [editing, setEditing] = useState<Editing | null>(null);
  const [previewDoc, setPreviewDoc] = useState<"cv" | "letter">("cv");
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [toDelete, setToDelete] = useState<DesignSpec | null>(null);
  const abort = useRef<AbortController | null>(null);

  const resume = useMemo(() => (isProfileUsable(profile) ? profileToResume(profile) : SAMPLE_RESUME), [profile]);
  const sized = (d: DesignSpec): DesignSpec => (d.page.size === settings.pageSize ? d : { ...d, page: { ...d.page, size: settings.pageSize } });
  const defaultId = settings.defaultDesignId || DEFAULT_DESIGN_ID;

  const analyse = async (f: File) => {
    abort.current?.abort();
    const controller = new AbortController();
    abort.current = controller;
    setBusy("Studying the layout, fonts and colours…");
    setError(null);
    try {
      const res = await api.analyzeDesign(f, { signal: controller.signal, onProgress: (s, m) => s !== "heartbeat" && m && setBusy(m) });
      setEditing({ spec: sized(res.design), isNew: true, observations: res.observations });
      setFile(null);
      window.scrollTo({ top: 0 });
    } catch (err) {
      if (!isAbort(err)) setError(err instanceof ApiError ? err.message : "That sample couldn’t be read. Try a PDF or a clear screenshot.");
    } finally {
      if (abort.current === controller) setBusy(null);
    }
  };

  const open = (design: DesignSpec) => {
    setPreviewDoc("cv");
    if (isPresetId(design.id)) setEditing({ spec: { ...sized(design), id: newId("design"), name: `${design.name} (custom)`, source: "custom" }, isNew: true, observations: [] });
    else setEditing({ spec: sized(design), isNew: false, observations: [] });
    window.scrollTo({ top: 0 });
  };

  if (!hydrated) {
    return (
      <PageContainer size="lg">
        <Skeleton className="mb-6 h-12 w-56" />
        <Skeleton className="h-96" />
      </PageContainer>
    );
  }

  /* ---------------- studio ---------------- */
  if (editing) {
    const { spec } = editing;
    const save = (makeDefault: boolean) => {
      const store = useAppStore.getState();
      store.saveDesign(spec);
      if (makeDefault) store.updateSettings({ defaultDesignId: spec.id });
      toast.success(makeDefault ? "Design saved and set as default" : "Design saved", { description: "Pick it for any application from the Design button." });
      setEditing(null);
    };
    return (
      <PageContainer size="xl">
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
          <button type="button" onClick={() => setEditing(null)} className="inline-flex items-center gap-1.5 text-[0.8125rem] font-semibold text-ink-muted hover:text-ink">
            <ArrowLeft aria-hidden="true" className="size-4" /> All designs
          </button>
          <div className="flex flex-wrap items-center gap-2">
            <AtsSafety design={spec} />
            <Button variant="secondary" leadingIcon={<Star aria-hidden="true" />} onClick={() => save(true)}>
              Save as my default
            </Button>
            <Button variant="primary" leadingIcon={<Save aria-hidden="true" />} onClick={() => save(false)}>
              {editing.isNew ? "Save design" : "Save changes"}
            </Button>
          </div>
        </div>
        <div className="grid gap-6 lg:grid-cols-[24rem_minmax(0,1fr)]">
          <div className="space-y-5">
            {editing.observations.length ? (
              <Callout variant="ai" icon={<WandSparkles aria-hidden="true" className="size-[1.125rem]" />} title="Recreated from your sample">
                <ul className="mt-1 list-disc space-y-1 pl-4">
                  {editing.observations.map((o, i) => (
                    <li key={i}>{o}</li>
                  ))}
                </ul>
              </Callout>
            ) : null}
            {spec.ats.notes.length ? (
              <Callout variant={spec.ats.safety === "high" ? "info" : "warning"} title="How ATS-friendly is it?">
                <ul className="mt-1 list-disc space-y-1 pl-4">
                  {spec.ats.notes.map((n, i) => (
                    <li key={i}>{n}</li>
                  ))}
                </ul>
              </Callout>
            ) : null}
            <Card padding="lg">
              <DesignCustomizer design={spec} showName onChange={(next) => setEditing({ ...editing, spec: next })} />
            </Card>
          </div>
          <div className="desk-surface space-y-4 rounded-panel border border-line p-4 sm:p-6 lg:sticky lg:top-6 lg:max-h-[calc(100dvh-3rem)] lg:self-start lg:overflow-y-auto">
            <SegmentedControl
              aria-label="Preview document"
              size="sm"
              value={previewDoc}
              onValueChange={setPreviewDoc}
              options={[
                { value: "cv", label: "CV" },
                { value: "letter", label: "Cover letter" },
              ]}
            />
            <PagedDocument design={spec}>
              {previewDoc === "cv" ? <ResumeDocument resume={resume} design={spec} /> : <CoverLetterDocument letter={SAMPLE_COVER_LETTER} contact={resume.contact} design={spec} />}
            </PagedDocument>
          </div>
        </div>
      </PageContainer>
    );
  }

  /* ---------------- gallery ---------------- */
  const actions = (design: DesignSpec) => (
    <div className="flex items-center justify-center gap-1">
      {design.id === defaultId ? (
        <Badge tone="accent" size="sm" icon={<Star aria-hidden="true" />}>
          Default
        </Badge>
      ) : (
        <Button variant="ghost" size="sm" onClick={() => useAppStore.getState().updateSettings({ defaultDesignId: design.id })}>
          Make default
        </Button>
      )}
      {!isPresetId(design.id) ? (
        <Button variant="ghost" size="sm" aria-label={`Delete ${design.name}`} onClick={() => setToDelete(design)} className="text-gap-ink">
          <Trash2 aria-hidden="true" className="size-4" />
        </Button>
      ) : null}
    </div>
  );

  return (
    <PageContainer size="lg">
      <PageHeader title="Make it look like you" description="Ten ready-made designs, all adjustable — or hand over a CV you like the look of and Applicable will recreate its design for your own content." />

      <div className="space-y-10">
        <Card padding="lg" className="grid gap-6 md:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)] md:items-center">
          <div className="space-y-3">
            <span className="grid size-11 place-items-center rounded-card bg-ai-soft text-ai-ink">
              <WandSparkles aria-hidden="true" className="size-5" />
            </span>
            <h2 className="text-display text-[1.5rem] leading-tight text-ink">Recreate a design from a sample</h2>
            <p className="text-sm leading-relaxed text-ink-muted">
              Upload any CV whose look you like — a PDF or a screenshot. Applicable studies its layout, typography, colours and section styling, and builds a matching design. Only the look is copied, never the content. The file is sent to the AI as it is, so use a sample without personal details if you prefer.
            </p>
          </div>
          <div className="space-y-3">
            {missingSetup(ai) === "code" ? (
              <Callout variant="warning">Enter your access code in Settings to analyse a sample.</Callout>
            ) : ai.ready === false ? (
              <Callout variant="warning">{ai.needsEngine ? "Choose an AI engine in Settings to analyse a sample." : "Connect Claude in Settings to analyse a sample."}</Callout>
            ) : null}
            <FileDrop
              value={file}
              onChange={(f) => {
                setFile(f);
                setError(null);
                if (f) void analyse(f);
              }}
              accept={SAMPLE_ACCEPT}
              maxSizeMB={10}
              title="Drop a sample CV here, or choose a file"
              hint="PDF, PNG, JPG or WEBP · up to 10 MB"
              icon={<ImageUp aria-hidden="true" />}
              busy={!!busy}
              busyLabel={busy ?? undefined}
              error={error}
              disabled={ai.ready === false}
              paste
            />
          </div>
        </Card>

        {customDesigns.length ? (
          <section className="space-y-5">
            <h2 className="text-display text-[1.5rem] text-ink">Your designs</h2>
            <DesignGallery designs={customDesigns.map(sized)} selectedId={defaultId} onSelect={open} renderDoc={(d) => <ResumeDocument resume={resume} design={d} />} thumbWidth={176} cardActions={actions} />
          </section>
        ) : null}

        <section className="space-y-5">
          <div>
            <h2 className="text-display text-[1.5rem] text-ink">Built-in designs</h2>
            <p className="text-[0.8125rem] text-ink-muted">Tap one to preview and adjust it. Your changes are saved as your own design.</p>
          </div>
          <DesignGallery designs={PRESET_DESIGNS.map(sized)} selectedId={defaultId} onSelect={open} renderDoc={(d) => <ResumeDocument resume={resume} design={d} />} thumbWidth={176} cardActions={actions} />
        </section>
      </div>

      <ConfirmDialog
        open={!!toDelete}
        onOpenChange={(o) => !o && setToDelete(null)}
        tone="danger"
        title={`Delete “${toDelete?.name ?? ""}”?`}
        description="Applications using this design will switch to the default design. Their wording is not affected."
        confirmLabel="Delete design"
        onConfirm={() => {
          if (!toDelete) return;
          const store = useAppStore.getState();
          store.removeDesign(toDelete.id);
          if (store.settings.defaultDesignId === toDelete.id) store.updateSettings({ defaultDesignId: "" });
          toast.success("Design deleted");
        }}
      />
    </PageContainer>
  );
}
