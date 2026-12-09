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
  /** The server has a key, but it is protected by an access code the user has not entered. */
  needsAccessCode: boolean;
  /** No server key: the user must add their own. */
  needsKey: boolean;
  server: StatusResponse | null;
}

/**
 * `server` is undefined while the first request runs and null when it failed.
 * An unknown status is not read as "no key": drafting stays available and the
 * server answers with a clear error if it really has no key.
 */
export function aiStatusFrom(input: { hydrated: boolean; apiKey: string; accessCode: string; server: StatusResponse | null | undefined }): AiStatus {
  const { hydrated, apiKey, accessCode, server } = input;
  if (!hydrated || server === undefined) return { ready: null, needsAccessCode: false, needsKey: false, server: null };
  if (apiKey.trim()) return { ready: true, needsAccessCode: false, needsKey: false, server };
  if (server === null) return { ready: null, needsAccessCode: false, needsKey: false, server: null };
  if (server.serverKey) {
    const needsAccessCode = server.accessCodeRequired && !accessCode.trim();
    return { ready: !needsAccessCode, needsAccessCode, needsKey: false, server };
  }
  return { ready: false, needsAccessCode: false, needsKey: true, server };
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
