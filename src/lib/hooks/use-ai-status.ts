"use client";

import { useEffect, useState } from "react";
import { api } from "@/lib/api-client";
import type { StatusResponse } from "@/lib/api-types";
import { useAppStore, useHydrated } from "@/lib/store";

let cached: Promise<StatusResponse | null> | null = null;

function loadStatus(): Promise<StatusResponse | null> {
  cached ??= api.status().catch(() => null);
  return cached;
}

export interface AiStatus {
  /** null while unknown (settings or server status still loading). */
  ready: boolean | null;
  /** The server has a key, but it is protected by an access code the user has not entered. */
  needsAccessCode: boolean;
  /** No server key: the user must add their own. */
  needsKey: boolean;
  server: StatusResponse | null;
}

/** Whether drafting can run right now, from the server's status and the user's saved credentials. */
export function useAiStatus(): AiStatus {
  const hydrated = useHydrated();
  const apiKey = useAppStore((s) => s.settings.apiKey);
  const accessCode = useAppStore((s) => s.settings.accessCode);
  const [server, setServer] = useState<StatusResponse | null | undefined>(undefined);

  useEffect(() => {
    let alive = true;
    void loadStatus().then((s) => {
      if (alive) setServer(s);
    });
    return () => {
      alive = false;
    };
  }, []);

  if (!hydrated || server === undefined) return { ready: null, needsAccessCode: false, needsKey: false, server: null };
  if (apiKey.trim()) return { ready: true, needsAccessCode: false, needsKey: false, server };
  if (server?.serverKey) {
    const needsAccessCode = server.accessCodeRequired && !accessCode.trim();
    return { ready: !needsAccessCode, needsAccessCode, needsKey: false, server };
  }
  return { ready: false, needsAccessCode: false, needsKey: true, server };
}
