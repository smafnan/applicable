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
import { createStore as createIdbStore, del as idbDel, get as idbGet, set as idbSet, type UseStore } from "idb-keyval";
import type { z } from "zod";
import { create, type StoreApi, type UseBoundStore } from "zustand";
import { createStore as createVanillaStore } from "zustand/vanilla";
import { normalizeDesignSpec, type DesignSpec } from "./design/spec";
import { emptyProfile, newId } from "./resume";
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
  /** Replaces all data with a backup. Credentials saved in this browser are kept. */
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

/** Serialises a backup. Credentials (API key, access code) are never written to the file. */
export function serializeBackup(data: AppData, exportedAt: string = new Date().toISOString()): string {
  const backup: BackupFile = {
    app: BACKUP_APP,
    kind: "backup",
    version: STORE_VERSION,
    exportedAt,
    data: { ...selectData(data), settings: { ...data.settings, apiKey: "", accessCode: "" } },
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

/** A deep copy of an application as a fresh draft. */
export function duplicateApplicationRecord(source: Application, id: string, timestamp: string): Application {
  return { ...structuredClone(source), id, createdAt: timestamp, updatedAt: timestamp, status: "draft" };
}

/* ------------------------------------------------------------------ */
/* Storage adapters                                                    */
/* ------------------------------------------------------------------ */

export interface StorageAdapter {
  /** `indexeddb` survives reloads; `memory` does not. */
  readonly kind: "indexeddb" | "memory";
  getItem(key: string): Promise<unknown>;
  setItem(key: string, value: unknown): Promise<void>;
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
  /** Re-reads storage and replaces the state, unless local changes are still unsaved. */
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
      set((state) => ({ applications: [app, ...state.applications.filter((existing) => existing.id !== app.id)] })),

    updateApplication: (id, fn) =>
      set((state) => {
        if (!state.applications.some((app) => app.id === id)) return state;
        return {
          applications: state.applications.map((app) => (app.id === id ? { ...fn(app), id, updatedAt: now() } : app)),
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
      const { apiKey, accessCode } = get().settings;
      set({ ...parsed.data, settings: { ...parsed.data.settings, apiKey, accessCode } });
      return { ok: true };
    },

    clearAll: () => {
      cancelPendingWrite();
      applyingStoredState = true;
      set(defaultData());
      applyingStoredState = false;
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

  const flush = (): Promise<void> => {
    if (timer) clearTimeout(timer);
    timer = null;
    if (!dirty) return inFlight;
    dirty = false;
    const snapshot: PersistedSnapshot = { version: STORE_VERSION, savedAt: now(), data: selectData(useStore.getState()) };
    inFlight = inFlight.then(async () => {
      try {
        await adapter.setItem(STORE_KEY, snapshot);
        status.setState({ lastSavedAt: Date.now(), error: null, saving: dirty });
        options.onSaved?.();
      } catch (error) {
        status.setState({
          error: error instanceof Error && error.message ? error.message : "Could not save to this device.",
          saving: dirty,
        });
      }
    });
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

  const applyStored = (data: AppData) => {
    applyingStoredState = true;
    useStore.setState(data);
    applyingStoredState = false;
  };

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
      }
      status.setState({ hydrated: true, mode, repair });
    })();
    return hydration;
  };

  const reload = async (): Promise<void> => {
    if (!status.getState().hydrated || dirty) return;
    try {
      const raw = await adapter.getItem(STORE_KEY);
      if (dirty) return;
      applyStored(raw === undefined || raw === null ? defaultData() : loadSnapshot(raw, now()).data);
    } catch {
      // The other tab's state stays unseen until the next successful read.
    }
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
