"use client";

import { useRef, useState } from "react";
import { FileUp, PencilLine, ShieldCheck, Upload } from "lucide-react";
import { ContentEditor, TagInput } from "@/components/editor/ContentEditor";
import { PageContainer } from "@/components/shell/AppShell";
import { Button, Callout, Card, ConfirmDialog, Dialog, DialogBody, DialogContent, DialogDescription, DialogHeader, DialogTitle, Field, FileDrop, PageHeader, Progress, Skeleton, Tabs, TabsContent, TabsList, TabsTrigger, Textarea, toast } from "@/components/ui";
import { ApiError } from "@/lib/api-types";
import { api, isAbort } from "@/lib/api-client";
import { missingSetup, useAiStatus } from "@/lib/hooks/use-ai-status";
import { emptyProfile, isProfileUsable } from "@/lib/resume";
import { flushAppStore, useAppStore, useHydrated } from "@/lib/store";
import type { MasterProfile } from "@/lib/types";
import { formatRelativeTime } from "@/lib/utils";

const ACCEPT = [".pdf", ".docx", ".txt", ".md"] as const;

/** Upload-or-paste importer. Calls `onDone` with the parsed profile. */
function Importer({ onDone, compact = false }: { onDone: (profile: MasterProfile, warnings: string[]) => void; compact?: boolean }) {
  const ai = useAiStatus();
  const missing = missingSetup(ai);
  const [file, setFile] = useState<File | null>(null);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const abort = useRef<AbortController | null>(null);

  const run = async (input: File | { text: string }) => {
    abort.current?.abort();
    const controller = new AbortController();
    abort.current = controller;
    setBusy("Reading your CV…");
    setError(null);
    try {
      const res = await api.parseProfile(input, { signal: controller.signal, onProgress: (s, m) => s !== "heartbeat" && m && setBusy(m) });
      onDone(res.profile, res.warnings);
    } catch (err) {
      if (!isAbort(err)) setError(err instanceof ApiError ? err.message : "Your CV couldn’t be read. Try a different file, or paste the text.");
    } finally {
      if (abort.current === controller) setBusy(null);
    }
  };

  return (
    <div className="space-y-4">
      {missing === "code" ? (
        <Callout variant="warning" title="Enter your access code to import a CV">
          Reading a CV into structured sections uses the AI, and this app is protected by an access code. Enter the code you were given in Settings — or start from a blank profile and type it in.
        </Callout>
      ) : missing === "engine" ? (
        <Callout variant="warning" title="Choose an AI engine to import a CV">
          Reading a CV into structured sections uses the AI. Pick your Claude plan, a model on this computer or an API key in Settings — or start from a blank profile and type it in.
        </Callout>
      ) : missing ? (
        <Callout variant="warning" title="Connect Claude to import a CV">
          Reading a CV into structured sections uses the AI. {missing === "key-and-code" ? "Add your API key and the access code you were given in Settings" : "Add your API key in Settings"} — or start from a blank profile and type it in.
        </Callout>
      ) : null}
      <Tabs defaultValue="file">
        <TabsList variant="pill" fill className="mb-4">
          <TabsTrigger value="file">Upload a file</TabsTrigger>
          <TabsTrigger value="text">Paste text</TabsTrigger>
        </TabsList>
        <TabsContent value="file">
          <FileDrop
            value={file}
            onChange={(f) => {
              setFile(f);
              setError(null);
              if (f) void run(f);
            }}
            accept={ACCEPT}
            maxSizeMB={10}
            title="Drop your CV here, or choose a file"
            hint="PDF, Word (.docx) or plain text · up to 10 MB"
            icon={<FileUp aria-hidden="true" />}
            busy={!!busy}
            busyLabel={busy ?? undefined}
            error={error}
            disabled={ai.ready === false}
            compact={compact}
            paste
          />
        </TabsContent>
        <TabsContent value="text" className="space-y-3">
          <Textarea minRows={compact ? 6 : 10} maxRows={18} autoGrow value={text} onChange={(e) => setText(e.target.value)} aria-label="CV text" placeholder="Paste the full text of your CV or LinkedIn profile…" />
          {error ? <p className="text-[0.8125rem] font-medium text-gap-ink">{error}</p> : null}
          {busy ? <Progress value={null} label={busy} tone="ai" size="sm" /> : null}
          <Button variant="primary" disabled={text.trim().length < 150 || ai.ready === false} loading={!!busy} loadingText={busy ?? "Reading…"} leadingIcon={<Upload aria-hidden="true" />} onClick={() => void run({ text })}>
            Import this text
          </Button>
        </TabsContent>
      </Tabs>
    </div>
  );
}

export function ProfilePage() {
  const hydrated = useHydrated();
  const profile = useAppStore((s) => s.profile);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [importOpen, setImportOpen] = useState(false);
  const [pending, setPending] = useState<{ profile: MasterProfile; warnings: string[] } | null>(null);

  const accept = (next: MasterProfile, notes: string[]) => {
    // Keep what only the user can know: confirmed skills, extra facts and the photo.
    const prev = useAppStore.getState().profile;
    useAppStore.getState().setProfile({
      ...next,
      confirmedSkills: prev?.confirmedSkills.length ? prev.confirmedSkills : next.confirmedSkills,
      additionalFacts: prev?.additionalFacts || next.additionalFacts,
      contact: { ...next.contact, photo: prev?.contact.photo ?? next.contact.photo },
      updatedAt: new Date().toISOString(),
    });
    void flushAppStore();
    setWarnings(notes);
    setImportOpen(false);
    toast.success("Profile imported", { description: "Check each section — this is what every application is written from." });
    window.scrollTo({ top: 0 });
  };

  if (!hydrated) {
    return (
      <PageContainer size="md">
        <Skeleton className="mb-6 h-12 w-64" />
        <Skeleton className="h-96" />
      </PageContainer>
    );
  }

  if (!profile) {
    return (
      <PageContainer size="md">
        <PageHeader
          title="Start with the CV you have"
          description="Upload it once. Applicable turns it into a structured master profile, the single source every tailored CV and cover letter is written from."
        />
        <Card padding="lg" className="space-y-6">
          <Importer
            onDone={(next, notes) =>
              // An import can still be running after "Start from a blank profile": ask before it replaces what was typed since.
              useAppStore.getState().profile ? setPending({ profile: next, warnings: notes }) : accept(next, notes)
            }
          />
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-5">
            <p className="flex items-center gap-2 text-[0.8125rem] text-ink-muted">
              <ShieldCheck aria-hidden="true" className="size-4 text-matched" />
              Stored in this browser only. Your email and phone number are removed before the text goes to the AI, and your photo is never sent. A scanned PDF has no text to clean, so its pages are sent as they are.
            </p>
            <Button variant="secondary" leadingIcon={<PencilLine aria-hidden="true" />} onClick={() => useAppStore.getState().setProfile({ ...emptyProfile(), updatedAt: new Date().toISOString() })}>
              Start from a blank profile
            </Button>
          </div>
        </Card>
      </PageContainer>
    );
  }

  const usable = isProfileUsable(profile);
  return (
    <PageContainer size="md">
      <PageHeader
        title={<span className="marked-you">{profile.contact.fullName || "Your master profile"}</span>}
        description={`Everything true about your career, in one place. Tailored CVs only ever draw on what is here.${profile.updatedAt ? ` Updated ${formatRelativeTime(profile.updatedAt)}.` : ""}`}
        actions={
          <Button variant="secondary" leadingIcon={<FileUp aria-hidden="true" />} onClick={() => setImportOpen(true)}>
            Import a CV
          </Button>
        }
      />
      <div className="space-y-5">
        {!usable ? (
          <Callout variant="info" title="Add a little more to get started">
            Add your name and at least one role or education entry — then you can tailor your first application.
          </Callout>
        ) : null}
        {warnings.length ? (
          <Callout variant="warning" title="Please double-check after the import" onDismiss={() => setWarnings([])}>
            <ul className="mt-1 list-disc space-y-1 pl-4">
              {warnings.map((w, i) => (
                <li key={i}>{w}</li>
              ))}
            </ul>
          </Callout>
        ) : null}

        <ContentEditor value={profile} onChange={(fn) => useAppStore.getState().updateProfile(fn)} initialOpen={usable ? "experience" : "contact"} />

        <Card padding="lg" className="space-y-5">
          <div>
            <h2 className="text-[1.0625rem] font-bold text-ink">Things your CV doesn’t say</h2>
            <p className="text-[0.8125rem] leading-relaxed text-ink-muted">The more real detail you give, the stronger — and more honest — every tailored CV becomes.</p>
          </div>
          <TagInput
            label="Skills you have that aren’t written above"
            values={profile.confirmedSkills}
            onChange={(v) => useAppStore.getState().updateProfile((p) => ({ ...p, confirmedSkills: v }))}
            placeholder="e.g. Figma, stakeholder management, SQL"
          />
          <Field label="Extra facts the AI may use" optional hint="Numbers, achievements, context, career goals — anything true. E.g. “Team of 6 at Acme. Cut onboarding time from 14 to 9 days. Open to relocating.”">
            <Textarea autoGrow minRows={4} value={profile.additionalFacts} onChange={(e) => useAppStore.getState().updateProfile((p) => ({ ...p, additionalFacts: e.target.value }))} />
          </Field>
        </Card>
      </div>

      <Dialog open={importOpen} onOpenChange={setImportOpen}>
        <DialogContent size="lg">
          <DialogHeader>
            <DialogTitle>Import a CV</DialogTitle>
            <DialogDescription>The imported CV replaces the sections of your profile. Your confirmed skills, extra facts and photo are kept.</DialogDescription>
          </DialogHeader>
          <DialogBody>{importOpen ? <Importer compact onDone={(p, w) => setPending({ profile: p, warnings: w })} /> : null}</DialogBody>
        </DialogContent>
      </Dialog>
      <ConfirmDialog
        open={!!pending}
        onOpenChange={(o) => !o && setPending(null)}
        title="Replace your current profile?"
        description="Your roles, education and skills will be replaced by the imported CV. Applications you have already created are not changed."
        confirmLabel="Replace profile"
        onConfirm={() => {
          if (pending) accept(pending.profile, pending.warnings);
          setPending(null);
        }}
      />
    </PageContainer>
  );
}
