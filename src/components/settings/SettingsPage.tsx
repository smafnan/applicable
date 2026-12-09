"use client";

import { useRef, useState } from "react";
import { CheckCircle2, Download, KeyRound, Trash2, Upload } from "lucide-react";
import { PageContainer } from "@/components/shell/AppShell";
import { Button, Callout, Card, ConfirmDialog, Field, Input, PageHeader, SegmentedControl, Select, Skeleton, toast } from "@/components/ui";
import { OptionsForm } from "@/components/workspace/options";
import { PRESET_DESIGNS, DEFAULT_DESIGN_ID } from "@/lib/design/presets";
import { downloadText } from "@/lib/export/download";
import { useAiStatus } from "@/lib/hooks/use-ai-status";
import { parseBackup, useAppStore, useHydrated, useStorageStatus } from "@/lib/store";
import { AI_MODELS } from "@/lib/types";
import { describeRestore, type RestoreSummary } from "./backup";

export function SettingsPage() {
  const hydrated = useHydrated();
  const settings = useAppStore((s) => s.settings);
  const customDesigns = useAppStore((s) => s.customDesigns);
  const counts = useAppStore((s) => s.applications.length);
  const storage = useStorageStatus();
  const ai = useAiStatus();
  const [showKey, setShowKey] = useState(false);
  const [clearOpen, setClearOpen] = useState(false);
  /** A backup file that has been read and checked, waiting for the user to confirm the restore. */
  const [restore, setRestore] = useState<{ text: string; summary: RestoreSummary } | null>(null);
  const [restoreOpen, setRestoreOpen] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const update = useAppStore.getState().updateSettings;

  if (!hydrated) {
    return (
      <PageContainer size="md">
        <Skeleton className="mb-6 h-12 w-48" />
        <Skeleton className="h-96" />
      </PageContainer>
    );
  }

  const serverKey = ai.server?.serverKey ?? false;
  const modelOptions: Array<{ value: string; label: string; description: string }> = AI_MODELS.map((m) => ({ value: m.id, label: m.label, description: m.note }));
  if (!modelOptions.some((m) => m.value === settings.model)) modelOptions.push({ value: settings.model, label: settings.model, description: "Custom model" });

  return (
    <PageContainer size="md">
      <PageHeader eyebrow="Settings" title="Settings" description="Your AI connection, drafting defaults and your data." />
      <div className="space-y-6">
        <Card padding="lg" className="space-y-5">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h2 className="text-[1.0625rem] font-bold text-ink">AI connection</h2>
              <p className="text-[0.8125rem] leading-relaxed text-ink-muted">Applicable drafts with Claude. Reading postings, tailoring and the accuracy audit all run through it.</p>
            </div>
            {ai.ready ? (
              <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-matched-soft px-2.5 py-1 text-xs font-bold text-matched-ink">
                <CheckCircle2 aria-hidden="true" className="size-3.5" /> Connected
              </span>
            ) : null}
          </div>
          {serverKey && !settings.apiKey ? (
            <Callout variant="success">This deployment has its own Claude key{ai.server?.accessCodeRequired ? ", protected by an access code" : ""}. You don’t need to add one.</Callout>
          ) : null}
          {ai.needsKey ? (
            <Callout variant="warning" title="Add a Claude API key to start drafting">
              Create one at console.anthropic.com → API keys, then paste it below. It is stored only in this browser and sent only with your own drafting requests.
            </Callout>
          ) : null}
          <Field label="Claude API key" optional={serverKey} hint="Starts with sk-ant-. Kept in this browser; never included in backups.">
            <Input
              type={showKey ? "text" : "password"}
              value={settings.apiKey}
              onChange={(e) => update({ apiKey: e.target.value.trim() })}
              placeholder="sk-ant-…"
              autoComplete="off"
              spellCheck={false}
              mono
              leading={<KeyRound aria-hidden="true" className="size-4" />}
              trailing={
                settings.apiKey ? (
                  <button type="button" onClick={() => setShowKey((v) => !v)} className="text-xs font-bold text-accent-ink">
                    {showKey ? "Hide" : "Show"}
                  </button>
                ) : undefined
              }
            />
          </Field>
          {ai.server?.accessCodeRequired ? (
            <Field label="Access code" hint="Given to you by whoever runs this deployment.">
              <Input type="password" value={settings.accessCode} onChange={(e) => update({ accessCode: e.target.value.trim() })} autoComplete="off" />
            </Field>
          ) : null}
          <Field label="Model" hint="Opus is the best balance for CV writing. If the model declines a request, Applicable retries on a fallback model automatically.">
            <Select value={settings.model} onValueChange={(v) => update({ model: v })} options={modelOptions} />
          </Field>
        </Card>

        <Card padding="lg" className="space-y-5">
          <div>
            <h2 className="text-[1.0625rem] font-bold text-ink">Drafting defaults</h2>
            <p className="text-[0.8125rem] text-ink-muted">Used for every new application. You can change them per job.</p>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Paper size" labelFor="group" hint="A4 for most of the world; Letter for the US and Canada.">
              <SegmentedControl
                aria-label="Paper size"
                layout="fill"
                value={settings.pageSize}
                onValueChange={(v) => update({ pageSize: v })}
                options={[
                  { value: "A4", label: "A4" },
                  { value: "Letter", label: "US Letter" },
                ]}
              />
            </Field>
            <Field label="Default design">
              <Select
                value={settings.defaultDesignId || DEFAULT_DESIGN_ID}
                onValueChange={(v) => update({ defaultDesignId: v })}
                options={[...customDesigns, ...PRESET_DESIGNS].map((d) => ({ value: d.id, label: d.name }))}
              />
            </Field>
          </div>
          <OptionsForm value={settings.defaultOptions} onChange={(o) => update({ defaultOptions: o })} />
        </Card>

        <Card padding="lg" className="space-y-5">
          <div>
            <h2 className="text-[1.0625rem] font-bold text-ink">Your data</h2>
            <p className="text-[0.8125rem] leading-relaxed text-ink-muted">
              Your profile, {counts} {counts === 1 ? "application" : "applications"} and designs live in this browser
              {storage.mode === "memory" ? " — but storage is blocked, so they will be lost when this tab closes." : "."} Nothing is kept on a server. Export a backup to move to another device.
            </p>
          </div>
          <div className="flex flex-wrap gap-2.5">
            <Button
              variant="secondary"
              leadingIcon={<Download aria-hidden="true" />}
              onClick={() => {
                downloadText(`applicable-backup-${new Date().toISOString().slice(0, 10)}.json`, useAppStore.getState().exportData(), "application/json");
                toast.success("Backup downloaded", { description: "API key and access code are not included." });
              }}
            >
              Export backup
            </Button>
            <input
              ref={fileInput}
              type="file"
              accept="application/json,.json"
              className="sr-only"
              tabIndex={-1}
              aria-hidden="true"
              onChange={async (e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (!file) return;
                // Check the file first; nothing is replaced until the user confirms.
                const text = await file.text();
                const backup = parseBackup(text);
                if (backup.ok) {
                  setRestore({ text, summary: describeRestore(backup, useAppStore.getState()) });
                  setRestoreOpen(true);
                } else toast.error("That backup couldn’t be restored", { description: backup.error });
              }}
            />
            <Button variant="secondary" leadingIcon={<Upload aria-hidden="true" />} onClick={() => fileInput.current?.click()}>
              Restore a backup
            </Button>
            <Button variant="danger" leadingIcon={<Trash2 aria-hidden="true" />} onClick={() => setClearOpen(true)}>
              Delete everything
            </Button>
          </div>
        </Card>
      </div>

      <ConfirmDialog
        open={restoreOpen}
        onOpenChange={setRestoreOpen}
        tone="danger"
        title="Replace your data with this backup?"
        description={restore?.summary.description}
        confirmLabel="Replace with backup"
        onConfirm={() => {
          if (!restore) return;
          const result = useAppStore.getState().importData(restore.text);
          if (result.ok) toast.success("Backup restored");
          else toast.error("That backup couldn’t be restored", { description: result.error });
        }}
      >
        {restore?.summary.problems.length ? (
          <Callout variant="warning" title="Parts of this file can’t be used">
            <ul className="mt-1 list-disc space-y-1 pl-4">
              {restore.summary.problems.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          </Callout>
        ) : null}
      </ConfirmDialog>

      <ConfirmDialog
        open={clearOpen}
        onOpenChange={setClearOpen}
        tone="danger"
        title="Delete everything?"
        description="Your profile, every application, your custom designs and your saved API key will be erased from this browser. This cannot be undone."
        confirmLabel="Delete everything"
        typeToConfirm="delete"
        onConfirm={() => {
          useAppStore.getState().clearAll();
          toast.success("Everything was deleted");
        }}
      />
    </PageContainer>
  );
}
