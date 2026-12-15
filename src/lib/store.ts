/**
 * The app's local-first data store.
 *
 * Everything the user creates lives in this browser: a Zustand store mirrored
 * to IndexedDB. Nothing here talks to a server. The only data that leaves the
 * device is what the AI requests send explicitly (see src/lib/api-client.ts).
 *
 *   const applications = useAppStore((s) => s.applications);
 *   const hydrated = useHydrated();      // render a skeleton until true
 *   const app = useApplication(id);
 *
 * Persistence: one versioned snapshot under one key. Loading migrates old
 * versions, validates every record against the zod schemas and drops what
 * cannot be repaired. Writes are debounced and flushed when the page is hidden.
 * If IndexedDB is unavailable the store keeps working in memory and
 * `useStorageStatus().mode` reports "memory" so the UI can warn.
 */
import { useSyncExternalStore } from "react";
import { createStore as createIdbStore, del as idbDel, get as idbGet, set as idbSet, update as idbUpdate, type UseStore } from "idb-keyval";
import type { z } from "zod";
import { create, type StoreApi, type UseBoundStore } from "zustand";
import { createStore as createVanillaStore } from "zustand/vanilla";
import { normalizeDesignSpec, type DesignSpec } from "./design/spec";
import { emptyProfile, newId } from "./resume";
import { recordStatus } from "./tracker";
import {
  AI_MODELS,
  DEFAULT_AI_MODEL,
  applicationSchema,
  certificationSchema,
  coverLetterSchema,
  customItemSchema,
  customSectionSchema,
  educationSchema,
  experienceSchema,
  integrityFlagSchema,
  jobAnalysisSchema,
  jobKeywordSchema,
  keywordMatchSchema,
  languageSchema,
  masterProfileSchema,
  projectSchema,
  resumeDocSchema,
  trackingSchema,
  settingsSchema,
  skillGroupSchema,
  type Application,
  type MasterProfile,
  type Settings,
} from "./types";

/* ------------------------------------------------------------------ */
/* Public state shape                                                  */
/* ------------------------------------------------------------------ */

/** The persisted part of the state. */
export interface AppData {
  profile: MasterProfile | null;
  applications: Application[];
  customDesigns: DesignSpec[];
  settings: Settings;
}

export interface AppState extends AppData {
  setProfile(profile: MasterProfile | null): void;
  /** Applies `fn` to the profile (an empty one if none exists yet) and stamps `updatedAt`. */
  updateProfile(fn: (p: MasterProfile) => MasterProfile): void;
  /** Adds an application at the top of the list (replaces one with the same id). */
  addApplication(app: Application): void;
  /** Applies `fn` to the application and stamps `updatedAt`. No-op for unknown ids. */
  updateApplication(id: string, fn: (a: Application) => Application): void;
  removeApplication(id: string): void;
  /** Copies an application as a new draft. Returns the new id, or null for unknown ids. */
  duplicateApplication(id: string): string | null;
  /** Upsert by id; the spec is normalised first. */
  saveDesign(design: DesignSpec): void;
  removeDesign(id: string): void;
  updateSettings(patch: Partial<Settings>): void;
  /** JSON backup of everything except the credentials (API key and access code). */
  exportData(): string;
  /** Replaces all data with a backup. Credentials saved in this browser, and its choice of AI engine, are kept. */
  importData(json: string): { ok: true } | { ok: false; error: string };
  /** Wipes the state and the persisted copy immediately. */
  clearAll(): void;
}

/** Current persisted snapshot version. Bump together with a new entry in MIGRATIONS. */
export const STORE_VERSION = 1;
export const STORE_KEY = "applicable:state";
/** Raw copy of a snapshot that needed repairs on load, kept so nothing is lost silently. */
export const RECOVERY_KEY = "applicable:state:recovery";

export interface PersistedSnapshot {
  version: number;
  savedAt: string;
  /** Random id of this write. Lets a tab tell whether anyone else has written since it last read or wrote. */
  rev?: string;
  data: AppData;
}

export function defaultSettings(): Settings {
  return settingsSchema.parse({});
}

export function defaultData(): AppData {
  return { profile: null, applications: [], customDesigns: [], settings: defaultSettings() };
}

function selectData(state: AppData): AppData {
  return {
    profile: state.profile,
    applications: state.applications,
    customDesigns: state.customDesigns,
    settings: state.settings,
  };
}

/* ------------------------------------------------------------------ */
/* Migration                                                           */
/* ------------------------------------------------------------------ */

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Upgrades the data of version N to version N + 1. Keyed by the version it upgrades FROM. */
export type Migration = (data: Record<string, unknown>) => Record<string, unknown>;

export const MIGRATIONS: Record<number, Migration> = {
  // v0 → v1: snapshots written before the version envelope existed carry the same shape.
  0: (data) => data,
};

export interface MigrationResult {
  data: Record<string, unknown>;
  fromVersion: number;
  /** True when the snapshot was written by a newer build than this one. */
  fromFuture: boolean;
}

/**
 * Brings anything that was once persisted (or exported) up to the current
 * shape. Accepts a versioned envelope `{ version, data }` or bare data
 * (treated as version 0). Never throws.
 */
export function migrateSnapshot(
  raw: unknown,
  migrations: Record<number, Migration> = MIGRATIONS,
  targetVersion: number = STORE_VERSION,
): MigrationResult {
  if (!isRecord(raw)) return { data: {}, fromVersion: 0, fromFuture: false };
  const isEnvelope = typeof raw.version === "number" && isRecord(raw.data);
  const fromVersion = isEnvelope ? Math.max(0, Math.floor(raw.version as number)) : 0;
  let data = (isEnvelope ? raw.data : raw) as Record<string, unknown>;
  for (let version = fromVersion; version < targetVersion; version += 1) {
    const step = migrations[version];
    if (!step) continue;
    try {
      const next = step(data);
      if (isRecord(next)) data = next;
    } catch {
      // A failing step leaves the data as it was; validation below salvages what it can.
    }
  }
  return { data, fromVersion, fromFuture: fromVersion > targetVersion };
}

/* ------------------------------------------------------------------ */
/* Validation + repair                                                 */
/* ------------------------------------------------------------------ */

export interface RepairReport {
  /** Applications that could not be read and were left out. */
  droppedApplications: number;
  /** Saved designs that could not be read and were left out. */
  droppedDesigns: number;
  /** The profile was present but unreadable. */
  profileReset: boolean;
  /** One or more settings were unreadable and went back to their defaults. */
  settingsReset: boolean;
}

export function hasRepairs(report: RepairReport): boolean {
  return report.droppedApplications > 0 || report.droppedDesigns > 0 || report.profileReset || report.settingsReset;
}

type FieldRepairs = Record<string, (value: unknown) => unknown>;

/**
 * Field-by-field rescue of an object that failed its schema: every field that
 * parses on its own is kept (after an optional repair), the rest fall back to
 * the schema defaults. Returns null when a field without a default is unusable.
 */
function salvage<Shape extends z.ZodRawShape>(
  schema: z.ZodObject<Shape>,
  raw: Record<string, unknown>,
  repairs: FieldRepairs = {},
): z.infer<z.ZodObject<Shape>> | null {
  const candidate: Record<string, unknown> = {};
  for (const [key, fieldSchema] of Object.entries(schema.shape)) {
    if (!(key in raw) && !(key in repairs)) continue;
    const value = key in repairs ? repairs[key](raw[key]) : raw[key];
    const parsed = (fieldSchema as z.ZodType).safeParse(value);
    if (parsed.success) candidate[key] = parsed.data;
  }
  const result = schema.safeParse(candidate);
  return result.success ? result.data : null;
}

/** Keeps the entries of a list that parse (giving id-less ones an id first) and drops the rest. */
function repairList(schema: z.ZodType, prefix: string, prepare?: (item: Record<string, unknown>) => Record<string, unknown>) {
  return (value: unknown): unknown[] => {
    if (!Array.isArray(value)) return [];
    const kept: unknown[] = [];
    for (const item of value) {
      if (!isRecord(item)) continue;
      const withId = typeof item.id === "string" && item.id ? item : { ...item, id: newId(prefix) };
      const parsed = schema.safeParse(prepare ? prepare(withId) : withId);
      if (parsed.success) kept.push(parsed.data);
    }
    return kept;
  };
}

const CONTENT_REPAIRS: FieldRepairs = {
  contact: (value) => (isRecord(value) ? value : {}),
  experience: repairList(experienceSchema, "exp"),
  education: repairList(educationSchema, "edu"),
  skills: repairList(skillGroupSchema, "skill"),
  projects: repairList(projectSchema, "proj"),
  certifications: repairList(certificationSchema, "cert"),
  languages: repairList(languageSchema, "lang"),
  custom: repairList(customSectionSchema, "custom", (section) => ({
    ...section,
    items: repairList(customItemSchema, "item")(section.items),
  })),
};

function repairProfile(raw: unknown): MasterProfile | null {
  if (!isRecord(raw)) return null;
  const direct = masterProfileSchema.safeParse(raw);
  return direct.success ? direct.data : salvage(masterProfileSchema, raw, CONTENT_REPAIRS);
}

function repairApplication(raw: unknown, fallbackTime: string): Application | null {
  if (!isRecord(raw) || typeof raw.id !== "string" || !raw.id) return null;
  const direct = applicationSchema.safeParse(raw);
  if (direct.success) return direct.data;
  const timestamp = (value: unknown) => (typeof value === "string" && value ? value : fallbackTime);
  return salvage(applicationSchema, raw, {
    createdAt: (value) => timestamp(value ?? raw.updatedAt),
    updatedAt: (value) => timestamp(value ?? raw.createdAt),
    job: (value) => (isRecord(value) ? value : {}),
    analysis: (value) =>
      isRecord(value) ? (salvage(jobAnalysisSchema, value, { keywords: repairList(jobKeywordSchema, "kw") }) ?? {}) : {},
    resume: (value) => (isRecord(value) ? (salvage(resumeDocSchema, value, CONTENT_REPAIRS) ?? {}) : {}),
    matches: (value) =>
      Array.isArray(value) ? value.filter((match) => keywordMatchSchema.safeParse(match).success) : [],
    integrity: repairList(integrityFlagSchema, "flag"),
    coverLetter: (value) => (coverLetterSchema.safeParse(value).success ? value : null),
  });
}

function repairSettings(raw: unknown): { settings: Settings; reset: boolean } {
  const defaults = defaultSettings();
  if (raw === undefined || raw === null) return { settings: defaults, reset: false };
  if (!isRecord(raw)) return { settings: defaults, reset: true };
  const direct = settingsSchema.safeParse(raw);
  const settings = direct.success ? direct.data : (salvage(settingsSchema, raw) ?? defaults);
  let reset = !direct.success;
  if (!AI_MODELS.some((model) => model.id === settings.model)) {
    settings.model = DEFAULT_AI_MODEL;
    reset = true;
  }
  return { settings, reset };
}

/**
 * Turns untrusted, current-version data into valid AppData. Records that
 * cannot be repaired are dropped (and counted) instead of throwing.
 */
export function repairData(raw: unknown, fallbackTime: string = new Date().toISOString()): { data: AppData; report: RepairReport } {
  const source = isRecord(raw) ? raw : {};
  const report: RepairReport = { droppedApplications: 0, droppedDesigns: 0, profileReset: false, settingsReset: false };

  let profile: MasterProfile | null = null;
  if (source.profile !== undefined && source.profile !== null) {
    profile = repairProfile(source.profile);
    report.profileReset = profile === null;
  }

  const applications: Application[] = [];
  const seenApplications = new Set<string>();
  for (const entry of Array.isArray(source.applications) ? source.applications : []) {
    const application = repairApplication(entry, fallbackTime);
    if (!application || seenApplications.has(application.id)) {
      report.droppedApplications += 1;
      continue;
    }
    seenApplications.add(application.id);
    applications.push(application);
  }

  const customDesigns: DesignSpec[] = [];
  const seenDesigns = new Set<string>();
  for (const entry of Array.isArray(source.customDesigns) ? source.customDesigns : []) {
    if (!isRecord(entry) || typeof entry.id !== "string" || !entry.id || seenDesigns.has(entry.id)) {
      report.droppedDesigns += 1;
      continue;
    }
    seenDesigns.add(entry.id);
    customDesigns.push(normalizeDesignSpec(entry));
  }

  const { settings, reset } = repairSettings(source.settings);
  report.settingsReset = reset;

  return { data: { profile, applications, customDesigns, settings }, report };
}

/** Migrate + validate in one step: what the store does with a persisted snapshot. */
export function loadSnapshot(raw: unknown, fallbackTime?: string): { data: AppData; report: RepairReport; fromFuture: boolean } {
  const migrated = migrateSnapshot(raw);
  return { ...repairData(migrated.data, fallbackTime), fromFuture: migrated.fromFuture };
}

/* ------------------------------------------------------------------ */
/* Backup (export / import)                                            */
/* ------------------------------------------------------------------ */

const BACKUP_APP = "applicable";

export interface BackupFile {
  app: typeof BACKUP_APP;
  kind: "backup";
  version: number;
  exportedAt: string;
  data: AppData;
}

/**
 * Serialises a backup. Credentials (API key, access code) are never written
 * to the file, and neither is the choice of AI engine, which depends on what
 * the computer has (Claude Code, a local model), not on the data.
 */
export function serializeBackup(data: AppData, exportedAt: string = new Date().toISOString()): string {
  const backup: BackupFile = {
    app: BACKUP_APP,
    kind: "backup",
    version: STORE_VERSION,
    exportedAt,
    data: { ...selectData(data), settings: { ...data.settings, apiKey: "", accessCode: "", engine: "auto", localModel: "", gptModel: "" } },
  };
  return JSON.stringify(backup, null, 2);
}

export type BackupParseResult =
  | { ok: true; data: AppData; report: RepairReport; exportedAt: string | null }
  | { ok: false; error: string };

/** Reads a backup file without touching the store — use it to preview before `importData`. */
export function parseBackup(json: string): BackupParseResult {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    return { ok: false, error: "That file isn't valid JSON, so it can't be an Applicable backup." };
  }
  if (!isRecord(raw)) {
    return { ok: false, error: "That file doesn't look like an Applicable backup." };
  }
  if ("app" in raw && raw.app !== BACKUP_APP) {
    return { ok: false, error: "That file comes from a different app, not Applicable." };
  }
  const body = isRecord(raw.data) ? raw.data : raw;
  const recognised = ["profile", "applications", "customDesigns", "settings"].some((key) => key in body);
  if (!recognised) {
    return { ok: false, error: "That file doesn't look like an Applicable backup." };
  }
  const migrated = migrateSnapshot(raw);
  if (migrated.fromFuture) {
    return {
      ok: false,
      error: "This backup was made with a newer version of Applicable. Update the app, then import it again.",
    };
  }
  const { data, report } = repairData(migrated.data);
  return { ok: true, data, report, exportedAt: typeof raw.exportedAt === "string" ? raw.exportedAt : null };
}

/* ------------------------------------------------------------------ */
/* Pure record helpers                                                 */
/* ------------------------------------------------------------------ */

/**
 * A deep copy of an application as a fresh draft. What the tracker recorded
 * about the original (its history, the day applied, the next step) stays with
 * the original, so the copy is not counted as sent.
 */
export function duplicateApplicationRecord(source: Application, id: string, timestamp: string): Application {
  return {
    ...structuredClone(source),
    id,
    createdAt: timestamp,
    updatedAt: timestamp,
    status: "draft",
    history: [{ at: timestamp, status: "draft", note: "" }],
    tracking: trackingSchema.parse({ source: source.tracking.source }),
  };
}

/* ------------------------------------------------------------------ */
/* Cross-tab merge                                                     */
/* ------------------------------------------------------------------ */

/*
 * Several tabs share one stored snapshot. Each tab remembers `base`: the
 * stored data its in-memory state was last brought in line with (loaded,
 * merged in, or written by itself). Before writing, and when another tab
 * says it saved, a tab merges three versions of every record:
 *
 *   base   – what was stored when this tab last synced,
 *   local  – this tab's state now,
 *   remote – what is stored now (possibly written by another tab).
 *
 * The rule, per record (the profile, each application and each design by id,
 * and each setting by key):
 *   - changed in this tab since base (edited, added or deleted)  -> this tab's version;
 *   - otherwise                                                  -> the stored version
 *     (so another tab's edits, additions and deletions come in).
 * Nothing either tab changed is lost. Only when both tabs changed the same
 * record does one version win: the tab that merges keeps its own, and the
 * other tab then picks that version up. "Changed in this tab" is a reference
 * check: the store's setters replace only the records they change, so an
 * untouched record is still the same object as in `base`.
 */

/** Structural equality for the JSON-like data the store keeps. */
export function sameValue(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    return a.every((item, i) => sameValue(item, b[i]));
  }
  const left = a as Record<string, unknown>;
  const right = b as Record<string, unknown>;
  const keys = new Set([...Object.keys(left), ...Object.keys(right)]);
  for (const key of keys) if (!sameValue(left[key], right[key])) return false;
  return true;
}

const sameItems = <T,>(a: readonly T[], b: readonly T[]) => a.length === b.length && a.every((item, i) => item === b[i]);

/** Same records, by reference. */
function sameData(a: AppData, b: AppData): boolean {
  return a.profile === b.profile && a.settings === b.settings && sameItems(a.applications, b.applications) && sameItems(a.customDesigns, b.customDesigns);
}

/**
 * The stored data with every record that did not change since `base` replaced
 * by base's own object, so the merge below can compare by reference and
 * records nobody touched keep their identity (no needless re-renders).
 */
function alignToBase(remote: AppData, base: AppData): AppData {
  const list = <T extends { id: string }>(next: T[], prev: T[]): T[] => {
    const byId = new Map(prev.map((item) => [item.id, item]));
    const out = next.map((item) => {
      const old = byId.get(item.id);
      return old !== undefined && sameValue(item, old) ? old : item;
    });
    return sameItems(out, prev) ? prev : out;
  };
  let settings = remote.settings;
  if (sameValue(remote.settings, base.settings)) settings = base.settings;
  else {
    const aligned: Record<string, unknown> = { ...remote.settings };
    for (const key of Object.keys(aligned)) {
      const old = (base.settings as Record<string, unknown>)[key];
      if (sameValue(aligned[key], old)) aligned[key] = old;
    }
    settings = aligned as Settings;
  }
  return {
    profile: sameValue(remote.profile, base.profile) ? base.profile : remote.profile,
    applications: list(remote.applications, base.applications),
    customDesigns: list(remote.customDesigns, base.customDesigns),
    settings,
  };
}

export interface MergeResult {
  /** The merged data. Records are the same objects as in `local` or in the stored data. */
  data: AppData;
  /** The stored data, aligned to `base`: the new base once `data` is in memory. */
  stored: AppData;
  /** At least one of this tab's changes was kept, so the result differs from what is stored. */
  keptLocal: boolean;
}

/** Three-way merge of this tab's state with the stored state. See the rule above. */
export function mergeData(base: AppData, local: AppData, remote: AppData): MergeResult {
  const stored = alignToBase(remote, base);
  let keptLocal = false;
  const pick = <T,>(baseValue: T, localValue: T, storedValue: T): T => {
    if (localValue === baseValue) return storedValue;
    keptLocal = true;
    return localValue;
  };

  const list = <T extends { id: string }>(baseList: T[], localList: T[], storedList: T[]): T[] => {
    if (localList === baseList) return storedList;
    const baseById = new Map(baseList.map((item) => [item.id, item]));
    const localById = new Map(localList.map((item) => [item.id, item]));
    const storedById = new Map(storedList.map((item) => [item.id, item]));
    const out: T[] = [];
    // This tab's order first, for everything this tab has.
    for (const item of localList) {
      const value = pick<T | undefined>(baseById.get(item.id), item, storedById.get(item.id));
      if (value) out.push(value);
    }
    // Then records only the stored side has: added by another tab (kept) or deleted here (dropped).
    storedList.forEach((item, i) => {
      if (localById.has(item.id)) return;
      const value = pick<T | undefined>(baseById.get(item.id), undefined, item);
      if (!value) return;
      // Place it after the record it follows in the stored list, or first.
      let at = 0;
      for (let j = i - 1; j >= 0; j -= 1) {
        const k = out.findIndex((existing) => existing.id === storedList[j].id);
        if (k >= 0) {
          at = k + 1;
          break;
        }
      }
      out.splice(at, 0, value);
    });
    if (sameItems(out, localList)) return localList;
    return sameItems(out, storedList) ? storedList : out;
  };

  let settings: Settings;
  if (local.settings === base.settings) settings = stored.settings;
  else {
    const merged: Record<string, unknown> = {};
    const keys = new Set([...Object.keys(local.settings), ...Object.keys(stored.settings)]);
    const field = (value: Settings, key: string) => (value as Record<string, unknown>)[key];
    for (const key of keys) merged[key] = pick(field(base.settings, key), field(local.settings, key), field(stored.settings, key));
    const asLocal = [...keys].every((key) => merged[key] === field(local.settings, key));
    settings = asLocal ? local.settings : (merged as Settings);
  }

  const data: AppData = {
    profile: pick(base.profile, local.profile, stored.profile),
    applications: list(base.applications, local.applications, stored.applications),
    customDesigns: list(base.customDesigns, local.customDesigns, stored.customDesigns),
    settings,
  };
  return { data, stored, keptLocal };
}

/** The data in a stored snapshot (defaults when nothing is stored). */
function readStored(raw: unknown, fallbackTime: string): AppData {
  return raw === undefined || raw === null ? defaultData() : loadSnapshot(raw, fallbackTime).data;
}

function revOf(raw: unknown): string | null {
  return isRecord(raw) && typeof raw.rev === "string" && raw.rev ? raw.rev : null;
}

/* ------------------------------------------------------------------ */
/* Storage adapters                                                    */
/* ------------------------------------------------------------------ */

export interface StorageAdapter {
  /** `indexeddb` survives reloads; `memory` does not. */
  readonly kind: "indexeddb" | "memory";
  getItem(key: string): Promise<unknown>;
  setItem(key: string, value: unknown): Promise<void>;
  /** Read-modify-write in one step, so another tab cannot write in between. `fn` must be synchronous. */
  update(key: string, fn: (current: unknown) => unknown): Promise<void>;
  removeItem(key: string): Promise<void>;
}

/** In-memory storage: the private-mode fallback, and the storage used by tests. */
export function createMemoryStorage(initial: Record<string, unknown> = {}): StorageAdapter & { dump(): Record<string, unknown> } {
  const items = new Map<string, unknown>(Object.entries(initial));
  return {
    kind: "memory",
    async getItem(key) {
      return items.has(key) ? structuredClone(items.get(key)) : undefined;
    },
    async setItem(key, value) {
      items.set(key, structuredClone(value));
    },
    async update(key, fn) {
      const current = items.has(key) ? structuredClone(items.get(key)) : undefined;
      items.set(key, structuredClone(fn(current)));
    },
    async removeItem(key) {
      items.delete(key);
    },
    dump() {
      return Object.fromEntries(items);
    },
  };
}

/** IndexedDB storage (idb-keyval). The database is opened on first use, never at import time. */
export function createIndexedDbStorage(databaseName = "applicable", objectStoreName = "keyval"): StorageAdapter {
  let handle: UseStore | null = null;
  const database = (): UseStore => {
    handle ??= createIdbStore(databaseName, objectStoreName);
    return handle;
  };
  return {
    kind: "indexeddb",
    async getItem(key) {
      return idbGet(key, database());
    },
    async setItem(key, value) {
      await idbSet(key, value, database());
    },
    async update(key, fn) {
      // One readwrite transaction: IndexedDB runs these one after another across tabs.
      await idbUpdate(key, fn, database());
    },
    async removeItem(key) {
      await idbDel(key, database());
    },
  };
}

function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(message)), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error instanceof Error ? error : new Error(String(error)));
      },
    );
  });
}

/* ------------------------------------------------------------------ */
/* Store factory                                                       */
/* ------------------------------------------------------------------ */

export interface StorageStatus {
  /** True once the persisted state has been loaded (or found empty/unavailable). */
  hydrated: boolean;
  /** Where data is kept. `memory` means it will be lost when the tab closes. */
  mode: "pending" | "indexeddb" | "memory";
  /** A change is waiting to be written, or is being written. */
  saving: boolean;
  /** Epoch milliseconds of the last successful write in this tab. */
  lastSavedAt: number | null;
  /** Message of the last failed write; cleared by the next successful one. */
  error: string | null;
  /** What had to be dropped or reset while loading, if anything. */
  repair: RepairReport | null;
}

const INITIAL_STATUS: StorageStatus = {
  hydrated: false,
  mode: "pending",
  saving: false,
  lastSavedAt: null,
  error: null,
  repair: null,
};

export interface AppStoreOptions {
  storage: StorageAdapter;
  /** Quiet time after the last change before writing. */
  debounceMs?: number;
  /** Upper bound on how long continuous editing can postpone a write. */
  maxWaitMs?: number;
  /** How long to wait for storage to answer on load before falling back to memory. */
  loadTimeoutMs?: number;
  /** Clock for timestamps (ISO strings). Injectable for tests. */
  now?: () => string;
  /** Called after each successful write (used for cross-tab sync). */
  onSaved?: () => void;
}

export interface AppStore {
  useStore: UseBoundStore<StoreApi<AppState>>;
  status: StoreApi<StorageStatus>;
  /** Loads the persisted state once. Safe to call repeatedly. */
  hydrate(): Promise<void>;
  /** Writes pending changes now. Resolves when storage has settled. */
  flush(): Promise<void>;
  /** Re-reads storage (another tab saved) and merges it into the state, keeping this tab's unsaved changes. */
  reload(): Promise<void>;
}

/** Builds an independent store + persistence pair. The app uses one instance; tests make their own. */
export function createAppStore(options: AppStoreOptions): AppStore {
  const debounceMs = options.debounceMs ?? 400;
  const maxWaitMs = options.maxWaitMs ?? 2500;
  const loadTimeoutMs = options.loadTimeoutMs ?? 4000;
  const now = options.now ?? (() => new Date().toISOString());

  let adapter = options.storage;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let dirty = false;
  let dirtySince = 0;
  let inFlight: Promise<void> = Promise.resolve();
  let applyingStoredState = false;
  let hydration: Promise<void> | null = null;
  /** The stored data this tab's state was last brought in line with (see "Cross-tab merge"). */
  let base: AppData = defaultData();
  /** `rev` of the snapshot `base` came from, or null when unknown. */
  let baseRev: string | null = null;

  const status = createVanillaStore<StorageStatus>(() => INITIAL_STATUS);

  const cancelPendingWrite = () => {
    if (timer) clearTimeout(timer);
    timer = null;
    dirty = false;
  };

  const useStore = create<AppState>()((set, get) => ({
    ...defaultData(),

    setProfile: (profile) =>
      set({ profile: profile ? { ...profile, updatedAt: profile.updatedAt || now() } : null }),

    updateProfile: (fn) => set((state) => ({ profile: { ...fn(state.profile ?? emptyProfile()), updatedAt: now() } })),

    addApplication: (app) =>
      set((state) => {
        // Every application starts its history with the status it arrives in.
        const dated = app.history.length ? app : { ...app, history: [{ at: app.createdAt || now(), status: app.status, note: "" }] };
        return { applications: [dated, ...state.applications.filter((existing) => existing.id !== app.id)] };
      }),

    updateApplication: (id, fn) =>
      set((state) => {
        if (!state.applications.some((app) => app.id === id)) return state;
        return {
          // A change of status, made anywhere in the app, is written into the history with its date.
          applications: state.applications.map((app) => (app.id === id ? { ...recordStatus(app, fn(app), now()), id, updatedAt: now() } : app)),
        };
      }),

    removeApplication: (id) => set((state) => ({ applications: state.applications.filter((app) => app.id !== id) })),

    duplicateApplication: (id) => {
      const index = get().applications.findIndex((app) => app.id === id);
      if (index < 0) return null;
      const copy = duplicateApplicationRecord(get().applications[index], newId("app"), now());
      set((state) => {
        const applications = [...state.applications];
        const position = applications.findIndex((app) => app.id === id);
        applications.splice(position < 0 ? 0 : position, 0, copy);
        return { applications };
      });
      return copy.id;
    },

    saveDesign: (design) => {
      const normalized = normalizeDesignSpec(design);
      set((state) => {
        const exists = state.customDesigns.some((existing) => existing.id === normalized.id);
        return {
          customDesigns: exists
            ? state.customDesigns.map((existing) => (existing.id === normalized.id ? normalized : existing))
            : [...state.customDesigns, normalized],
        };
      });
    },

    removeDesign: (id) =>
      set((state) => ({
        customDesigns: state.customDesigns.filter((design) => design.id !== id),
        settings: state.settings.defaultDesignId === id ? { ...state.settings, defaultDesignId: "" } : state.settings,
      })),

    updateSettings: (patch) => set((state) => ({ settings: { ...state.settings, ...patch } })),

    exportData: () => serializeBackup(get(), now()),

    importData: (json) => {
      const parsed = parseBackup(json);
      if (!parsed.ok) return parsed;
      const { apiKey, accessCode, engine, localModel, gptModel } = get().settings;
      set({ ...parsed.data, settings: { ...parsed.data.settings, apiKey, accessCode, engine, localModel, gptModel } });
      return { ok: true };
    },

    clearAll: () => {
      cancelPendingWrite();
      applyingStoredState = true;
      set(defaultData());
      applyingStoredState = false;
      base = selectData(get());
      baseRev = null;
      status.setState({ saving: false, repair: null });
      inFlight = inFlight
        .then(async () => {
          await adapter.removeItem(STORE_KEY);
          await adapter.removeItem(RECOVERY_KEY);
          status.setState({ lastSavedAt: Date.now(), error: null });
          options.onSaved?.();
        })
        .catch((error: unknown) => {
          status.setState({ error: error instanceof Error ? error.message : "Could not clear the saved data." });
        });
    },
  }));

  const applyStored = (data: AppData) => {
    applyingStoredState = true;
    useStore.setState(data);
    applyingStoredState = false;
  };

  /** Merges what is stored now into this tab's changes and writes the result, in one storage transaction. */
  const write = async (): Promise<void> => {
    const local = selectData(useStore.getState());
    const fromBase = base;
    const fromRev = baseRev;
    const rev = newId("rev");
    let written = local;
    try {
      await adapter.update(STORE_KEY, (raw) => {
        // Nobody else wrote since this tab last synced: this tab's state is the whole truth.
        const unchanged = fromRev !== null && revOf(raw) === fromRev;
        written = unchanged ? local : mergeData(fromBase, local, readStored(raw, now())).data;
        const snapshot: PersistedSnapshot = { version: STORE_VERSION, savedAt: now(), rev, data: written };
        return snapshot;
      });
    } catch (error) {
      status.setState({
        error: error instanceof Error && error.message ? error.message : "Could not save to this device.",
        saving: dirty,
      });
      return;
    }
    baseRev = rev;
    if (written === local) {
      base = written;
    } else {
      // The write took in another tab's changes: show them too, without touching
      // anything edited here while the write was in progress.
      const current = selectData(useStore.getState());
      const merged = mergeData(local, current, written);
      base = merged.stored;
      if (!sameData(merged.data, current)) applyStored(merged.data);
    }
    status.setState({ lastSavedAt: Date.now(), error: null, saving: dirty });
    options.onSaved?.();
  };

  const flush = (): Promise<void> => {
    if (timer) clearTimeout(timer);
    timer = null;
    if (!dirty) return inFlight;
    dirty = false;
    inFlight = inFlight.then(write);
    return inFlight;
  };

  const scheduleWrite = () => {
    if (!dirty) dirtySince = Date.now();
    dirty = true;
    if (!status.getState().saving) status.setState({ saving: true });
    if (timer) clearTimeout(timer);
    const remaining = Math.max(0, maxWaitMs - (Date.now() - dirtySince));
    timer = setTimeout(() => void flush(), Math.min(debounceMs, remaining));
  };

  useStore.subscribe((state, previous) => {
    if (applyingStoredState || !status.getState().hydrated) return;
    if (
      state.profile !== previous.profile ||
      state.applications !== previous.applications ||
      state.customDesigns !== previous.customDesigns ||
      state.settings !== previous.settings
    ) {
      scheduleWrite();
    }
  });

  const hydrate = (): Promise<void> => {
    hydration ??= (async () => {
      let raw: unknown;
      let mode: StorageStatus["mode"] = adapter.kind;
      try {
        raw = await withTimeout(adapter.getItem(STORE_KEY), loadTimeoutMs, "Storage did not respond.");
      } catch {
        // Private mode, blocked storage or a hung database: keep working, in memory only.
        adapter = createMemoryStorage();
        mode = "memory";
        raw = undefined;
      }
      let repair: RepairReport | null = null;
      if (raw !== undefined && raw !== null) {
        const loaded = loadSnapshot(raw, now());
        if (hasRepairs(loaded.report) || loaded.fromFuture) {
          repair = loaded.report;
          try {
            await adapter.setItem(RECOVERY_KEY, raw);
          } catch {
            // Keeping the recovery copy is best-effort.
          }
        }
        applyStored(loaded.data);
        base = loaded.data;
        baseRev = revOf(raw);
      } else {
        base = selectData(useStore.getState());
      }
      status.setState({ hydrated: true, mode, repair });
    })();
    return hydration;
  };

  const reload = (): Promise<void> => {
    if (!status.getState().hydrated) return Promise.resolve();
    // Queued behind any write in progress, so `base` always matches what was read or written last.
    inFlight = inFlight.then(async () => {
      let raw: unknown;
      try {
        raw = await adapter.getItem(STORE_KEY);
      } catch {
        return; // The other tab's state stays unseen until the next successful read.
      }
      const rev = revOf(raw);
      if (rev !== null && rev === baseRev) return; // Nothing new since this tab last read or wrote.
      const current = selectData(useStore.getState());
      const merged = mergeData(base, current, readStored(raw, now()));
      base = merged.stored;
      baseRev = rev;
      if (!sameData(merged.data, current)) applyStored(merged.data);
      // Unsaved changes of this tab were kept: make sure they get written.
      if (merged.keptLocal && !dirty) scheduleWrite();
    });
    return inFlight;
  };

  return { useStore, status, hydrate, flush, reload };
}

/* ------------------------------------------------------------------ */
/* The app's store instance                                            */
/* ------------------------------------------------------------------ */

const SYNC_CHANNEL = "applicable:state-sync";
const isBrowser = typeof window !== "undefined";
const syncChannel = isBrowser && typeof BroadcastChannel !== "undefined" ? new BroadcastChannel(SYNC_CHANNEL) : null;

const appStore = createAppStore({
  storage: isBrowser ? createIndexedDbStorage() : createMemoryStorage(),
  onSaved: () => syncChannel?.postMessage("saved"),
});

if (isBrowser) {
  void appStore.hydrate();
  // Another tab saved: pick up its state so the tabs do not overwrite each other.
  if (syncChannel) syncChannel.onmessage = () => void appStore.reload();
  // Last chance to write before the page goes away (tab closed, app switched on a phone).
  const flushNow = () => void appStore.flush();
  window.addEventListener("pagehide", flushNow);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") flushNow();
  });
}

/** The Zustand hook. `useAppStore((s) => s.applications)`, `useAppStore.getState().addApplication(app)`. */
export const useAppStore = appStore.useStore;

const subscribeStatus = (listener: () => void) => appStore.status.subscribe(listener);
const getStatus = () => appStore.status.getState();
const getServerStatus = () => INITIAL_STATUS;

/** True once the persisted state has loaded. Render a skeleton until then to avoid a flash of "empty". */
export function useHydrated(): boolean {
  return useSyncExternalStore(
    subscribeStatus,
    () => getStatus().hydrated,
    () => false,
  );
}

/** Where data is stored and whether it is saved — for the "memory only" warning and "Saved" indicators. */
export function useStorageStatus(): StorageStatus {
  return useSyncExternalStore(subscribeStatus, getStatus, getServerStatus);
}

export function useApplication(id: string): Application | undefined {
  return useAppStore((state) => state.applications.find((app) => app.id === id));
}

/** Write pending changes immediately, e.g. right before a full-page navigation. */
export function flushAppStore(): Promise<void> {
  return appStore.flush();
}
