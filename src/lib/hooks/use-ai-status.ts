"use client";

import { useEffect, useState } from "react";
import { api } from "@/lib/api-client";
import type { StatusResponse } from "@/lib/api-types";
import { useAppStore, useHydrated } from "@/lib/store";
import type { AiEngine, EngineChoice } from "@/lib/types";

let cached: Promise<StatusResponse | null> | null = null;

/**
 * The server's status, fetched once per page load. A failed request resolves
 * to null and is not kept, so the next call asks again.
 */
export function loadStatus(): Promise<StatusResponse | null> {
  cached ??= api.status().catch(() => {
    cached = null;
    return null;
  });
  return cached;
}

const listeners = new Set<() => void>();

/**
 * Asks the server again and tells every page that shows the status. Used by
 * Settings after the user signs in to Claude Code or Codex, or starts Ollama.
 */
export function refreshStatus(): Promise<StatusResponse | null> {
  cached = null;
  const next = loadStatus();
  void next.then(() => listeners.forEach((listener) => listener()));
  return next;
}

export interface AiStatus {
  /** null while unknown (settings or server status still loading, or the status could not be fetched). */
  ready: boolean | null;
  /**
   * The app is protected by an access code the user has not entered. The
   * server asks for it on every request, whichever key is then used.
   */
  needsAccessCode: boolean;
  /** An API key is what is missing: there is none, and here or with this choice nothing else will do. */
  needsKey: boolean;
  /** The engine chosen in Settings is not ready (signed out, not running, no model), or none is. */
  needsEngine: boolean;
  /** Whose key drafting uses: the user's own (Settings) or the app's; null when no key is used or known. */
  keySource: "user" | "server" | null;
  /** The engine drafting uses right now; null when none is ready or it is not known. */
  engine: AiEngine | null;
  server: StatusResponse | null;
}

export interface AiStatusInput {
  hydrated: boolean;
  apiKey: string;
  accessCode: string;
  server: StatusResponse | null | undefined;
  /** The choice in Settings; "auto" when absent. */
  engine?: EngineChoice;
  /** The local model named in Settings; empty for the server's pick. */
  localModel?: string;
  /** The ChatGPT plan's model named in Settings; empty for Codex's default. */
  gptModel?: string;
}

/**
 * `server` is undefined while the first request runs and null when it failed.
 * An unknown status is not read as "no key": drafting stays available and the
 * server answers with a clear error if it really has no key.
 */
export function aiStatusFrom(input: AiStatusInput): AiStatus {
  const { hydrated, apiKey, accessCode, server } = input;
  const unknown: AiStatus = { ready: null, needsAccessCode: false, needsKey: false, needsEngine: false, keySource: null, engine: null, server: null };
  if (!hydrated || server === undefined) return unknown;
  const own = !!apiKey.trim();
  const asked = input.engine ?? "auto";
  if (server === null) {
    // Only the user's own key is known to be there.
    const byKey = own && (asked === "auto" || asked === "api");
    return { ...unknown, ready: byKey ? true : null, keySource: byKey ? "user" : null, engine: byKey ? "api" : null };
  }
  // This computer's engines are only offered by a server that is this computer.
  const local = server.local;
  const choice: EngineChoice = local ? asked : asked === "api" ? "api" : "auto";
  const hasKey = own || server.serverKey;
  const planReady = !!local?.claudePlan.signedIn;
  const named = input.localModel?.trim();
  const localReady = !!local?.ollama.running && (named ? local.ollama.models.some((m) => m.name === named) : local.ollama.models.length > 0);
  const gpt = input.gptModel?.trim();
  const gptReady = !!local?.chatgptPlan.signedIn && (!gpt || local.chatgptPlan.models.some((m) => m.id === gpt));
  const geminiReady = !!local?.geminiPlan?.signedIn;
  const engine: AiEngine | null =
    choice === "api"
      ? hasKey ? "api" : null
      : choice === "claude-plan"
        ? planReady ? "claude-plan" : null
        : choice === "chatgpt-plan"
          ? gptReady ? "chatgpt-plan" : null
          : choice === "gemini-plan"
            ? geminiReady ? "gemini-plan" : null
            : choice === "local"
              ? localReady ? "local" : null
              : // Automatic, in the server's order: the plans, the Google account, a key, then a local model.
                planReady ? "claude-plan" : gptReady ? "chatgpt-plan" : geminiReady ? "gemini-plan" : hasKey ? "api" : localReady ? "local" : null;
  const needsAccessCode = server.accessCodeRequired && !accessCode.trim();
  const needsKey = engine === null && (choice === "api" || !local);
  const needsEngine = engine === null && !needsKey;
  const keySource = engine === "api" ? (own ? "user" : "server") : null;
  return { ready: !needsAccessCode && engine !== null, needsAccessCode, needsKey, needsEngine, keySource, engine, server };
}

/**
 * What the user still has to add in Settings before the AI can be used, for
 * the "connect" callouts of the pages that need it: an API key, the access
 * code, or both. Null when nothing is known to be missing. When only the
 * code is missing, a key (the app's or the user's) is already there, so the
 * callout must not ask for one.
 */
export function missingSetup(ai: Pick<AiStatus, "ready" | "needsKey" | "needsAccessCode"> & Partial<Pick<AiStatus, "needsEngine">>): "key" | "code" | "key-and-code" | "engine" | null {
  if (ai.ready !== false) return null;
  if (ai.needsKey && ai.needsAccessCode) return "key-and-code";
  if (ai.needsAccessCode) return "code";
  // On the user's own computer the answer is not necessarily a key: the Claude plan or a local model will do.
  return ai.needsEngine ? "engine" : "key";
}

/** Whether drafting can run right now, from the server's status and the user's saved credentials. */
export function useAiStatus(): AiStatus {
  const hydrated = useHydrated();
  const apiKey = useAppStore((s) => s.settings.apiKey);
  const accessCode = useAppStore((s) => s.settings.accessCode);
  const engine = useAppStore((s) => s.settings.engine);
  const localModel = useAppStore((s) => s.settings.localModel);
  const gptModel = useAppStore((s) => s.settings.gptModel);
  const [server, setServer] = useState<StatusResponse | null | undefined>(undefined);

  useEffect(() => {
    const onRefresh = () => void loadStatus().then((s) => s && setServer(s));
    listeners.add(onRefresh);
    return () => {
      listeners.delete(onRefresh);
    };
  }, []);

  useEffect(() => {
    let alive = true;
    const load = () =>
      void loadStatus().then((s) => {
        if (alive && (s || server === undefined)) setServer(s);
      });
    if (server === undefined) {
      load();
    } else if (server === null) {
      // The status request failed: try again when the user comes back to the tab or the connection returns.
      window.addEventListener("focus", load);
      window.addEventListener("online", load);
    }
    return () => {
      alive = false;
      window.removeEventListener("focus", load);
      window.removeEventListener("online", load);
    };
  }, [server]);

  return aiStatusFrom({ hydrated, apiKey, accessCode, server, engine, localModel, gptModel });
}
