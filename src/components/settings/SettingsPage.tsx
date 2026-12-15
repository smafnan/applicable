"use client";

import { useEffect, useRef, useState } from "react";
import { Download, KeyRound, LogIn, RefreshCw, Trash2, Upload } from "lucide-react";
import { PageContainer } from "@/components/shell/AppShell";
import { Badge, Button, Callout, Card, ConfirmDialog, Field, Input, PageHeader, RadioCards, SegmentedControl, Select, Skeleton, toast } from "@/components/ui";
import { OptionsForm } from "@/components/workspace/options";
import { PRESET_DESIGNS, DEFAULT_DESIGN_ID } from "@/lib/design/presets";
import { api } from "@/lib/api-client";
import { SIGN_IN_ENGINES, type SignInEngine } from "@/lib/api-types";
import { downloadText } from "@/lib/export/download";
import { engineLine } from "@/lib/engine-labels";
import { refreshStatus, useAiStatus } from "@/lib/hooks/use-ai-status";
import { parseBackup, useAppStore, useHydrated, useStorageStatus } from "@/lib/store";
import { AI_MODELS } from "@/lib/types";
import { describeRestore, type RestoreSummary } from "./backup";
import { engineOptions, gptModelOptions, localModelOptions } from "./engines";

/** How long Settings keeps watching for a sign-in to finish. */
const SIGN_IN_WATCH_MS = 3 * 60_000;
const SIGN_IN_NAME: Record<SignInEngine, string> = { "claude-plan": "Claude", "chatgpt-plan": "ChatGPT", "gemini-plan": "Google" };
/** The part of the status that says whether the engine's program is installed and signed in. */
const SIGN_IN_STATE = { "claude-plan": "claudePlan", "chatgpt-plan": "chatgptPlan", "gemini-plan": "geminiPlan" } as const satisfies Record<SignInEngine, string>;

/**
 * Opens Claude Code's, Codex's or Gemini's own sign-in in a terminal window, then
 * watches the status until the user has signed in there (or gives up quietly
 * after a few minutes). The app itself never handles the login.
 */
function useSignIn() {
  const [pending, setPending] = useState<SignInEngine | null>(null);
  const watch = useRef<number | null>(null);
  const stop = () => {
    if (watch.current !== null) window.clearInterval(watch.current);
    watch.current = null;
    setPending(null);
  };
  useEffect(() => () => {
    if (watch.current !== null) window.clearInterval(watch.current);
  }, []);

  const start = async (engine: SignInEngine) => {
    const name = SIGN_IN_NAME[engine];
    const signedIn = (s: Awaited<ReturnType<typeof refreshStatus>>) => s?.local?.[SIGN_IN_STATE[engine]]?.signedIn;
    stop();
    setPending(engine);
    try {
      const res = await api.signIn(engine);
      if (!res.opened && !res.command) {
        await refreshStatus();
        toast.success(`Already signed in to ${name}`);
        stop();
        return;
      }
      toast.info(
        res.opened
          ? engine === "gemini-plan"
            ? "Gemini opened in a new window. Choose “Sign in with Google” there and finish in your browser."
            : `A sign-in window opened. Finish signing in to ${name} there.`
          : `Open a terminal and run “${res.command}”, then come back here.`,
        { description: "This page notices when you are done." },
      );
      const until = Date.now() + SIGN_IN_WATCH_MS;
      watch.current = window.setInterval(() => {
        void refreshStatus().then((status) => {
          if (signedIn(status)) {
            stop();
            toast.success(`Signed in to ${name}`);
          } else if (Date.now() > until) {
            stop();
          }
        });
      }, 5000);
    } catch (err) {
      stop();
      toast.error(err instanceof Error ? err.message : "Could not start the sign-in.");
    }
  };
  return { pending, start };
}

/** Where the AI runs: the user's Claude or ChatGPT plan, their Google account, an API key, or a model on this computer. */
function EngineCard() {
  const settings = useAppStore((s) => s.settings);
  const ai = useAiStatus();
  const [showKey, setShowKey] = useState(false);
  const [checking, setChecking] = useState(false);
  const signIn = useSignIn();
  const update = useAppStore.getState().updateSettings;

  const local = ai.server?.local;
  const serverKey = ai.server?.serverKey ?? false;
  const options = local ? engineOptions(local, { apiKey: settings.apiKey, serverKey, localModel: settings.localModel, gptModel: settings.gptModel }) : [];
  // An app that is installed but signed out gets a button that opens its own sign-in.
  const signIns = SIGN_IN_ENGINES.filter((e) => {
    const app = local?.[SIGN_IN_STATE[e]];
    return !!app?.installed && !app.signedIn;
  });
  const choice = local ? settings.engine : "api";
  // What the choice comes down to right now, so the right controls show for "Automatic" too.
  const inUse = choice === "auto" ? ai.engine : choice;
  const modelOptions: Array<{ value: string; label: string; description: string }> = AI_MODELS.map((m) => ({ value: m.id, label: m.label, description: m.note }));
  if (!modelOptions.some((m) => m.value === settings.model)) modelOptions.push({ value: settings.model, label: settings.model, description: "Custom model" });

  const checkAgain = async () => {
    setChecking(true);
    const status = await refreshStatus();
    setChecking(false);
    if (!status) toast.error("Could not reach the app to check. Is it still running?");
    else toast.success("Checked just now");
  };

  return (
    <Card padding="lg" className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="min-w-0">
          <h2 className="text-[1.0625rem] font-bold text-ink">What drafts for you</h2>
          <p className="max-w-prose text-[0.8125rem] leading-relaxed text-ink-muted">
            {local
              ? "Reading postings, tailoring and the accuracy check all run through one AI engine. Choose where it runs."
              : "Applicable drafts with Claude. Reading postings, tailoring and the accuracy check all run through it."}
          </p>
        </div>
        {ai.ready === null ? null : (
          <Badge tone={ai.ready ? "matched" : "attention"} dot>
            {ai.ready ? engineLine(ai, settings.localModel) : "Not ready yet"}
          </Badge>
        )}
      </div>

      {local ? (
        <>
          <RadioCards
            aria-label="AI engine"
            value={choice}
            onValueChange={(v) => update({ engine: v })}
            options={options.map((o) => ({
              value: o.value,
              label: o.label,
              description: o.description,
              badge: (
                <Badge tone={o.status.tone} size="sm" dot>
                  {o.status.text}
                </Badge>
              ),
            }))}
          />
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            {signIns.map((engine) => (
              <Button
                key={engine}
                size="sm"
                loading={signIn.pending === engine}
                loadingText="Waiting for sign-in…"
                leadingIcon={<LogIn aria-hidden="true" />}
                onClick={() => void signIn.start(engine)}
              >
                Sign in with {SIGN_IN_NAME[engine]}
              </Button>
            ))}
            <Button variant="secondary" size="sm" loading={checking} loadingText="Checking…" leadingIcon={<RefreshCw aria-hidden="true" />} onClick={checkAgain}>
              Check again
            </Button>
            <p className="text-xs text-ink-faint">
              {signIns.length ? "Sign-in opens in a terminal window and your browser. Applicable never sees your password." : "After you install or sign in to an app, start Ollama or add a model."}
            </p>
          </div>
        </>
      ) : null}

      {!local && serverKey && !settings.apiKey ? (
        <Callout variant="success">This deployment has its own Claude key{ai.server?.accessCodeRequired ? ", protected by an access code" : ""}. You don’t need to add one.</Callout>
      ) : null}
      {ai.needsKey ? (
        <Callout variant="warning" title="Add a Claude API key to start drafting">
          Create one at console.anthropic.com → API keys, then paste it below. It is stored only in this browser and sent only with your own drafting requests.
        </Callout>
      ) : null}

      {choice === "api" ? (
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
                <button type="button" onClick={() => setShowKey((v) => !v)} className="text-xs font-bold text-ink underline decoration-ink-ghost underline-offset-4">
                  {showKey ? "Hide" : "Show"}
                </button>
              ) : undefined
            }
          />
        </Field>
      ) : null}
      {ai.server?.accessCodeRequired ? (
        <Field label="Access code" hint="Given to you by whoever runs this deployment.">
          <Input type="password" value={settings.accessCode} onChange={(e) => update({ accessCode: e.target.value.trim() })} autoComplete="off" />
        </Field>
      ) : null}

      {inUse === "chatgpt-plan" && local ? (
        <Field label="ChatGPT model" hint="The models your plan offers through Codex. Larger models use up your plan’s limits faster.">
          <Select
            value={settings.gptModel && local.chatgptPlan.models.some((m) => m.id === settings.gptModel) ? settings.gptModel : "auto"}
            onValueChange={(v) => update({ gptModel: v === "auto" ? "" : v })}
            options={gptModelOptions(local.chatgptPlan.models)}
          />
        </Field>
      ) : inUse === "local" && local ? (
        local.ollama.models.length ? (
          <Field label="Local model" hint="Larger models write better and take longer. A full application takes several minutes on a laptop.">
            <Select
              value={settings.localModel && local.ollama.models.some((m) => m.name === settings.localModel) ? settings.localModel : "auto"}
              onValueChange={(v) => update({ localModel: v === "auto" ? "" : v })}
              options={localModelOptions(local.ollama.models, local.ollama.defaultModel)}
            />
          </Field>
        ) : null
      ) : (
        <Field
          label="Claude model"
          hint={
            inUse === "claude-plan"
              ? "Opus is the best balance for CV writing. Larger models use up your plan’s limits faster."
              : "Opus is the best balance for CV writing. If the model declines a request, Applicable retries on a fallback model automatically."
          }
        >
          <Select value={settings.model} onValueChange={(v) => update({ model: v })} options={modelOptions} />
        </Field>
      )}
    </Card>
  );
}

export function SettingsPage() {
  const hydrated = useHydrated();
  const settings = useAppStore((s) => s.settings);
  const customDesigns = useAppStore((s) => s.customDesigns);
  const counts = useAppStore((s) => s.applications.length);
  const storage = useStorageStatus();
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

  return (
    <PageContainer size="md">
      <PageHeader title="Settings" description="What drafts for you, your drafting defaults and your data." />
      <div className="space-y-6">
        <EngineCard />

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
