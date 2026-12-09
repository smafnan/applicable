"use client";

import { useEffect, useState } from "react";
import { api } from "@/lib/api-client";
import type { StatusResponse } from "@/lib/api-types";
import { useAppStore, useHydrated } from "@/lib/store";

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

export interface AiStatus {
  /** null while unknown (settings or server status still loading, or the status could not be fetched). */
  ready: boolean | null;
  /**
   * The app is protected by an access code the user has not entered. The
   * server asks for it on every request, whichever key is then used.
   */
  needsAccessCode: boolean;
  /** No server key: the user must add their own. */
  needsKey: boolean;
  /** Whose key drafting uses: the user's own (Settings) or the app's; null when neither is known to be there. */
  keySource: "user" | "server" | null;
  server: StatusResponse | null;
}

/**
 * `server` is undefined while the first request runs and null when it failed.
 * An unknown status is not read as "no key": drafting stays available and the
 * server answers with a clear error if it really has no key.
 */
export function aiStatusFrom(input: { hydrated: boolean; apiKey: string; accessCode: string; server: StatusResponse | null | undefined }): AiStatus {
  const { hydrated, apiKey, accessCode, server } = input;
  if (!hydrated || server === undefined) return { ready: null, needsAccessCode: false, needsKey: false, keySource: null, server: null };
  const own = !!apiKey.trim();
  if (server === null) return { ready: own ? true : null, needsAccessCode: false, needsKey: false, keySource: own ? "user" : null, server: null };
  const needsAccessCode = server.accessCodeRequired && !accessCode.trim();
  const needsKey = !own && !server.serverKey;
  return { ready: !needsAccessCode && !needsKey, needsAccessCode, needsKey, keySource: own ? "user" : server.serverKey ? "server" : null, server };
}

/**
 * What the user still has to add in Settings before the AI can be used, for
 * the "connect" callouts of the pages that need it: an API key, the access
 * code, or both. Null when nothing is known to be missing. When only the
 * code is missing, a key (the app's or the user's) is already there, so the
 * callout must not ask for one.
 */
export function missingSetup(ai: Pick<AiStatus, "ready" | "needsKey" | "needsAccessCode">): "key" | "code" | "key-and-code" | null {
  if (ai.ready !== false) return null;
  if (ai.needsKey && ai.needsAccessCode) return "key-and-code";
  return ai.needsAccessCode ? "code" : "key";
}

/** Whether drafting can run right now, from the server's status and the user's saved credentials. */
export function useAiStatus(): AiStatus {
  const hydrated = useHydrated();
  const apiKey = useAppStore((s) => s.settings.apiKey);
  const accessCode = useAppStore((s) => s.settings.accessCode);
  const [server, setServer] = useState<StatusResponse | null | undefined>(undefined);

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

  return aiStatusFrom({ hydrated, apiKey, accessCode, server });
}
