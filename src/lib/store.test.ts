import { describe, expect, it } from "vitest";
import { emptyProfile, profileToResume } from "./resume";
import { createAppStore, createMemoryStorage, defaultData, mergeData, STORE_KEY, STORE_VERSION, type AppData, type AppStore, type PersistedSnapshot, type StorageAdapter } from "./store";
import { applicationSchema, type Application, type MasterProfile } from "./types";

const T0 = "2026-01-01T00:00:00.000Z";

function profile(name: string): MasterProfile {
  const p = emptyProfile();
  return { ...p, contact: { ...p.contact, fullName: name }, updatedAt: T0 };
}

function application(id: string, title = "Analyst"): Application {
  return applicationSchema.parse({ id, createdAt: T0, updatedAt: T0, job: {}, analysis: { title }, resume: profileToResume(profile("Sam Rivera")) });
}

/**
 * Two tabs on one storage. A tab's "saved" broadcast is queued, not delivered,
 * so each test decides when the other tab hears about it (as BroadcastChannel
 * does, some time later).
 */
async function twoTabs(initial?: Partial<AppData>, storage: StorageAdapter = createMemoryStorage()) {
  if (initial) {
    const snapshot: PersistedSnapshot = { version: STORE_VERSION, savedAt: T0, data: { ...defaultData(), ...initial } };
    await storage.setItem(STORE_KEY, snapshot);
  }
  const inbox = { a: 0, b: 0 };
  const opts = { storage, debounceMs: 60_000, maxWaitMs: 60_000, now: () => T0 };
  const a = createAppStore({ ...opts, onSaved: () => void (inbox.b += 1) });
  const b = createAppStore({ ...opts, onSaved: () => void (inbox.a += 1) });
  await a.hydrate();
  await b.hydrate();
  /** Delivers the queued "saved" messages to `tab`. */
  const deliver = async (tab: "a" | "b") => {
    const target = tab === "a" ? a : b;
    while (inbox[tab] > 0) {
      inbox[tab] -= 1;
      await target.reload();
    }
  };
  return { storage, a, b, deliver };
}

const stateOf = (tab: AppStore) => tab.useStore.getState();
const titles = (tab: AppStore) => stateOf(tab).applications.map((x) => `${x.id}:${x.analysis.title}`);
async function stored(storage: StorageAdapter): Promise<AppData> {
  return ((await storage.getItem(STORE_KEY)) as PersistedSnapshot).data;
}
const rename = (title: string) => (x: Application) => ({ ...x, analysis: { ...x.analysis, title } });

describe("cross-tab sync", () => {
  it("keeps the other tab's save when this tab has unsaved edits (reported scenario)", async () => {
    const { storage, a, b, deliver } = await twoTabs();
    stateOf(a).updateSettings({ pageSize: "Letter" }); // A has an unsaved edit
    stateOf(b).setProfile(profile("Maya Okonkwo"));
    await b.flush();
    await deliver("a"); // used to be skipped because A was dirty
    expect(stateOf(a).profile?.contact.fullName).toBe("Maya Okonkwo");
    expect(stateOf(a).settings.pageSize).toBe("Letter");

    await a.flush();
    await deliver("b");
    expect(stateOf(b).profile?.contact.fullName).toBe("Maya Okonkwo");
    expect(stateOf(b).settings.pageSize).toBe("Letter");
    const data = await stored(storage);
    expect(data.profile?.contact.fullName).toBe("Maya Okonkwo");
    expect(data.settings.pageSize).toBe("Letter");
  });

  it("keeps an application created in another tab while this tab edits a CV", async () => {
    const { storage, a, b, deliver } = await twoTabs({ applications: [application("app_old", "Old role")] });
    stateOf(a).updateApplication("app_old", rename("Old role, edited"));
    stateOf(b).addApplication(application("app_new", "New role"));
    await b.flush();
    await deliver("a");
    await a.flush();
    await deliver("b");
    for (const tab of [a, b]) expect(titles(tab)).toEqual(["app_new:New role", "app_old:Old role, edited"]);
    expect((await stored(storage)).applications.map((x) => x.id)).toEqual(["app_new", "app_old"]);
  });

  it("does not let a write overwrite a save it has not heard about yet", async () => {
    const { storage, a, b, deliver } = await twoTabs();
    stateOf(a).addApplication(application("app_a", "From A"));
    stateOf(b).addApplication(application("app_b", "From B"));
    await b.flush();
    await a.flush(); // B's message has not arrived yet
    expect((await stored(storage)).applications.map((x) => x.id).sort()).toEqual(["app_a", "app_b"]);
    expect(titles(a).sort()).toEqual(["app_a:From A", "app_b:From B"]);
    await deliver("b");
    expect(titles(b).sort()).toEqual(["app_a:From A", "app_b:From B"]);
  });

  it("keeps deletions from either tab", async () => {
    const { storage, a, b, deliver } = await twoTabs({ applications: [application("x", "X"), application("y", "Y")] });
    stateOf(a).removeApplication("x");
    stateOf(b).updateApplication("y", rename("Y, edited"));
    await b.flush();
    await deliver("a");
    expect(titles(a)).toEqual(["y:Y, edited"]);
    await a.flush();
    await deliver("b");
    expect(titles(b)).toEqual(["y:Y, edited"]);
    expect((await stored(storage)).applications.map((x) => x.id)).toEqual(["y"]);
  });

  it("merges settings field by field", async () => {
    const { storage, a, b, deliver } = await twoTabs();
    stateOf(a).updateSettings({ pageSize: "Letter" });
    stateOf(b).updateSettings({ apiKey: "sk-ant-from-b" });
    await b.flush();
    await a.flush();
    await deliver("b");
    await deliver("a");
    for (const settings of [stateOf(a).settings, stateOf(b).settings, (await stored(storage)).settings]) {
      expect(settings.pageSize).toBe("Letter");
      expect(settings.apiKey).toBe("sk-ant-from-b");
    }
  });

  it("settles on one version when both tabs changed the same application", async () => {
    const { a, b, deliver } = await twoTabs({ applications: [application("x", "X")] });
    stateOf(a).updateApplication("x", rename("From A"));
    stateOf(b).updateApplication("x", rename("From B"));
    await b.flush();
    await deliver("a");
    expect(titles(a)).toEqual(["x:From A"]); // the merging tab keeps its own edit…
    await a.flush();
    await deliver("b");
    expect(titles(b)).toEqual(["x:From A"]); // …and the other tab picks it up
  });

  it("does not replace records nobody changed, and ignores a reload with nothing new", async () => {
    const { a, b, deliver } = await twoTabs({ applications: [application("x", "X"), application("y", "Y")] });
    const before = stateOf(a);
    await a.reload(); // nothing stored since A loaded
    expect(stateOf(a)).toBe(before);

    stateOf(b).updateApplication("y", rename("Y, edited"));
    await b.flush();
    await deliver("a");
    expect(stateOf(a).applications[0]).toBe(before.applications[0]); // x: same object, no re-render
    expect(stateOf(a).profile).toBe(before.profile);
    expect(stateOf(a).settings).toBe(before.settings);
    expect(titles(a)).toEqual(["x:X", "y:Y, edited"]);
  });

  it("keeps edits made while a write is in progress", async () => {
    let release = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    const memory = createMemoryStorage();
    const slow: StorageAdapter = { ...memory, kind: "memory", update: async (key, fn) => { await gate; await memory.update(key, fn); } };
    const { a, b } = await twoTabs({ applications: [application("x", "X"), application("y", "Y")] }, slow);
    // B saves first (its write waits on the same gate, so let it through on its own storage path).
    stateOf(b).updateApplication("y", rename("Y from B"));
    const bWrite = b.flush();
    stateOf(a).updateApplication("x", rename("X from A"));
    const aWrite = a.flush();
    stateOf(a).addApplication(application("z", "Typed during the write"));
    release();
    await bWrite;
    await aWrite;
    expect(titles(a)).toEqual(["z:Typed during the write", "x:X from A", "y:Y from B"]);
    // The edit typed during the write is still waiting to be saved.
    await a.flush();
    expect((await memory.getItem(STORE_KEY) as PersistedSnapshot).data.applications.map((x) => x.id)).toEqual(["z", "x", "y"]);
  });
});

describe("mergeData", () => {
  it("places an application added in the other tab where that tab put it", () => {
    const x = application("x");
    const y = application("y");
    const base: AppData = { ...defaultData(), applications: [x, y] };
    const local: AppData = { ...base, applications: [application("w"), x, y] };
    const remote: AppData = { ...base, applications: [application("z"), x, y] };
    const merged = mergeData(base, local, remote);
    expect(merged.data.applications.map((item) => item.id)).toEqual(["z", "w", "x", "y"]);
    expect(merged.keptLocal).toBe(true);
  });

  it("returns this tab's objects untouched when storage has nothing new", () => {
    const base: AppData = { ...defaultData(), profile: profile("Sam"), applications: [application("x")] };
    const remote = structuredClone(base);
    const merged = mergeData(base, base, remote);
    expect(merged.data.profile).toBe(base.profile);
    expect(merged.data.applications).toBe(base.applications);
    expect(merged.data.settings).toBe(base.settings);
    expect(merged.keptLocal).toBe(false);
  });
});
