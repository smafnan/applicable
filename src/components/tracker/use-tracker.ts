"use client";

import { useCallback, useMemo, useState, useSyncExternalStore } from "react";
import { resolveDesign } from "@/lib/design/presets";
import { scoreResume } from "@/lib/ats";
import { newId } from "@/lib/resume";
import { useAppStore, useHydrated } from "@/lib/store";
import {
  appliedDay,
  bySource,
  companyOf,
  dueItems,
  funnel,
  insights,
  isQuiet,
  loggedApplication,
  quietDays,
  roleOf,
  STATUS_LABEL,
  stageReached,
  summarize,
  weeklyActivity,
  withStatus,
  type DueItem,
  type FunnelStep,
  type LoggedInput,
  type SourceRow,
  type TrackerSummary,
  type WeekPoint,
} from "@/lib/tracker";
import { sampleApplications, sampleScore } from "@/lib/tracker-sample";
import type { Application, ApplicationStatus, Tracking } from "@/lib/types";

/* ---------------- the clock ---------------- */

let clock = 0;
const subscribeClock = (onTick: () => void) => {
  const timer = window.setInterval(() => {
    clock = Date.now();
    onTick();
  }, 60_000);
  return () => window.clearInterval(timer);
};
const readClock = () => (clock ||= Date.now());

/** The current time, refreshed every minute; 0 on the server, where nothing dated is drawn. */
export function useNow(): number {
  return useSyncExternalStore(subscribeClock, readClock, () => 0);
}

/* ---------------- the model ---------------- */

export interface TrackerRow {
  app: Application;
  id: string;
  company: string;
  role: string;
  location: string;
  status: ApplicationStatus;
  statusLabel: string;
  /** The day applied (YYYY-MM-DD), or null when not sent or not recorded. */
  appliedOn: string | null;
  /** Days since the last news; null when no date is known. */
  quietDays: number | null;
  quiet: boolean;
  /** 0 not sent, 1 applied, 2 screening, 3 interview, 4 offer, 5 accepted. */
  stage: number;
  /** ATS match of the tailored CV, 0 to 100; null for an application that has no documents. */
  score: number | null;
}

export type TrackerData = "mine" | "sample";

export interface TrackerModel {
  /** False until the saved data has loaded and the clock is known. */
  ready: boolean;
  now: number;
  data: TrackerData;
  setData(data: TrackerData): void;
  /** How many applications the user really has. */
  ownCount: number;
  rows: TrackerRow[];
  summary: TrackerSummary;
  funnel: FunnelStep[];
  weeks: WeekPoint[];
  sources: SourceRow[];
  due: DueItem[];
  /** The figures read out in plain sentences. */
  readings: string[];
  selected: TrackerRow | null;
  select(id: string | null): void;
  /** Sample data is for looking at: it cannot be edited. */
  readOnly: boolean;
  setStatus(id: string, status: ApplicationStatus): void;
  setTracking(id: string, patch: Partial<Tracking>): void;
  setNotes(id: string, notes: string): void;
  log(input: LoggedInput): string;
  remove(id: string): void;
}

function rowOf(app: Application, now: number, score: number | null): TrackerRow {
  return {
    app,
    id: app.id,
    company: companyOf(app),
    role: roleOf(app),
    location: app.analysis.location.trim(),
    status: app.status,
    statusLabel: STATUS_LABEL[app.status],
    appliedOn: appliedDay(app),
    quietDays: quietDays(app, now),
    quiet: isQuiet(app, now),
    stage: stageReached(app),
    score,
  };
}

/**
 * Everything a tracker screen shows and can do, whatever it looks like: the
 * rows, the figures, the chart series and the actions. `initial` picks what
 * to show first; with no applications of their own the user sees the samples.
 */
export function useTracker(): TrackerModel {
  const hydrated = useHydrated();
  const now = useNow();
  const applications = useAppStore((s) => s.applications);
  const customDesigns = useAppStore((s) => s.customDesigns);
  const [chosen, setChosen] = useState<TrackerData | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const ready = hydrated && now > 0;
  const data: TrackerData = chosen ?? (applications.length === 0 ? "sample" : "mine");
  // The samples are dated back from today, so they are rebuilt only when the day changes.
  const day = ready ? new Date(now).toDateString() : "";
  const samples = useMemo(() => (day ? sampleApplications(new Date(day).getTime() + 12 * 3_600_000) : []), [day]);
  const source = data === "sample" ? samples : applications;

  const rows = useMemo(() => {
    if (!ready) return [];
    return source.map((app) => {
      let score: number | null = null;
      if (data === "sample") score = sampleScore(app.id);
      else if (app.origin !== "logged") {
        score = scoreResume(app.resume, app.analysis, { matches: app.matches, design: resolveDesign(app.designId, customDesigns) }).score;
      }
      return rowOf(app, now, score);
    });
    // The clock ticks every minute; the rows only change with the day.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, source, data, customDesigns, day]);

  const figures = useMemo(
    () => ({ summary: summarize(source, now), funnel: funnel(source), weeks: weeklyActivity(source, now, 12), sources: bySource(source), due: dueItems(source, now), readings: insights(source, now) }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [source, day],
  );

  const readOnly = data === "sample";
  const update = useAppStore.getState().updateApplication;

  const setStatus = useCallback(
    (id: string, status: ApplicationStatus) => {
      if (!readOnly) update(id, (a) => withStatus(a, status, new Date().toISOString()));
    },
    [readOnly, update],
  );
  const setTracking = useCallback(
    (id: string, patch: Partial<Tracking>) => {
      if (!readOnly) update(id, (a) => ({ ...a, tracking: { ...a.tracking, ...patch } }));
    },
    [readOnly, update],
  );
  const setNotes = useCallback(
    (id: string, notes: string) => {
      if (!readOnly) update(id, (a) => ({ ...a, notes }));
    },
    [readOnly, update],
  );
  const log = useCallback((input: LoggedInput) => {
    const id = newId("app");
    useAppStore.getState().addApplication(loggedApplication(input, id, new Date().toISOString()));
    // Logging a real application leaves the samples.
    setChosen("mine");
    return id;
  }, []);
  const remove = useCallback(
    (id: string) => {
      if (readOnly) return;
      useAppStore.getState().removeApplication(id);
      setSelectedId((current) => (current === id ? null : current));
    },
    [readOnly],
  );

  return {
    ready,
    now,
    data,
    setData: setChosen,
    ownCount: applications.length,
    rows,
    ...figures,
    selected: rows.find((r) => r.id === selectedId) ?? null,
    select: setSelectedId,
    readOnly,
    setStatus,
    setTracking,
    setNotes,
    log,
    remove,
  };
}

/* ---------------- small helpers the looks share ---------------- */

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "12 Dec" from YYYY-MM-DD (the year is added when it is not this one). */
export function shortDay(day: string | null, now: number): string {
  const m = day ? /^(\d{4})-(\d{2})-(\d{2})/.exec(day) : null;
  if (!m) return "";
  const text = `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]}`;
  return now && Number(m[1]) !== new Date(now).getFullYear() ? `${text} ${m[1]}` : text;
}

/** "today", "in 3 days", "2 days ago". */
export function relativeDays(inDays: number): string {
  if (inDays === 0) return "today";
  if (inDays === 1) return "tomorrow";
  if (inDays === -1) return "yesterday";
  return inDays > 0 ? `in ${inDays} days` : `${-inDays} days ago`;
}

export const percent = (share: number | null) => (share === null ? "–" : `${Math.round(share * 100)}%`);
