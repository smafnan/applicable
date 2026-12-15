import { describe, expect, it } from "vitest";
import { emptyProfile, profileToResume } from "@/lib/resume";
import { defaultData, parseBackup, serializeBackup, useAppStore, type AppData } from "@/lib/store";
import { applicationSchema, generationOptionsSchema, settingsSchema } from "@/lib/types";
import { describeRestore } from "./backup";

const app = (id: string) => applicationSchema.parse({ id, createdAt: "2026-01-01", updatedAt: "2026-01-01", job: {}, analysis: {}, resume: profileToResume(emptyProfile()) });
const profile = (name: string) => ({ ...emptyProfile(), contact: { ...emptyProfile().contact, fullName: name } });

describe("restore confirmation", () => {
  it("says what will be replaced and by what", () => {
    const current: AppData = { ...defaultData(), profile: profile("Sam Rivera"), applications: [app("a"), app("b"), app("c")] };
    const theirs = { ...defaultData().settings, pageSize: "Letter" as const };
    const file = serializeBackup({ ...defaultData(), profile: profile("Maya Okonkwo"), applications: [app("x")], settings: theirs }, "2026-11-02T10:00:00.000Z");
    const parsed = parseBackup(file);
    if (!parsed.ok) throw new Error(parsed.error);
    const { description, problems } = describeRestore(parsed, current);
    expect(description).toBe(
      "This replaces your profile and 3 applications in this browser with the backup from 2 Nov 2026: the profile of Maya Okonkwo and 1 application. " +
        "The model and drafting defaults in Settings are replaced with the backup’s. " +
        "Anything added or changed since the backup was made will be lost. Your API key, access code and choice of AI engine are kept.",
    );
    expect(problems).toEqual([]);
  });

  it("does not list a profile this browser does not have", () => {
    const current: AppData = { ...defaultData(), applications: [app("a"), app("b")] };
    const parsed = parseBackup(serializeBackup({ ...defaultData(), profile: profile("Maya Okonkwo") }, "2026-11-02T10:00:00.000Z"));
    if (!parsed.ok) throw new Error(parsed.error);
    expect(describeRestore(parsed, current).description).toBe(
      "This replaces 2 applications in this browser with the backup from 2 Nov 2026: the profile of Maya Okonkwo and 0 applications. " +
        "The model and drafting defaults in Settings stay as they are. " +
        "Anything added or changed since the backup was made will be lost. Your API key, access code and choice of AI engine are kept.",
    );
  });

  it("lists the parts of the file that could not be read", () => {
    const raw = JSON.parse(serializeBackup({ ...defaultData(), applications: [app("x")] }));
    raw.data.applications.push({ nope: true }, "broken");
    raw.data.profile = "not a profile";
    delete raw.exportedAt;
    const parsed = parseBackup(JSON.stringify(raw));
    if (!parsed.ok) throw new Error(parsed.error);
    const { description, problems } = describeRestore(parsed, defaultData());
    expect(description).toBe(
      "This restores the backup: no profile and 1 application. " +
        "The model and drafting defaults in Settings stay as they are. Your API key, access code and choice of AI engine are kept.",
    );
    expect(problems).toEqual([
      "The profile in the file couldn’t be read, so there will be no profile.",
      "2 applications in the file couldn’t be read and will be left out.",
    ]);
  });

  it("says exactly what happens to the settings, and is true to it", () => {
    const store = useAppStore.getState();
    const mine = { model: "claude-haiku-5-5", pageSize: "Letter" as const, defaultDesignId: "mine", defaultOptions: generationOptionsSchema.parse({ tone: "direct" }) };
    const setMine = () => {
      store.clearAll();
      store.updateSettings({ apiKey: "sk-ant-mine", accessCode: "code-mine", ...mine });
    };
    const settingsLine = (text: string) => {
      const parsed = parseBackup(text);
      if (!parsed.ok) throw new Error(parsed.error);
      const sentence = describeRestore(parsed, useAppStore.getState()).description.match(/[^.]*\bSettings\b[^.]*\./)?.[0].trim();
      expect(useAppStore.getState().importData(text)).toEqual({ ok: true });
      return sentence;
    };
    const credentials = { apiKey: "sk-ant-mine", accessCode: "code-mine" };

    // A backup with settings of its own.
    setMine();
    const theirs = { ...defaultData().settings, model: "claude-sonnet-5-5", defaultOptions: generationOptionsSchema.parse({ tone: "warm" }) };
    expect(settingsLine(serializeBackup({ ...defaultData(), settings: theirs }))).toBe("The model and drafting defaults in Settings are replaced with the backup’s.");
    expect(useAppStore.getState().settings).toEqual({ ...theirs, ...credentials });

    // A hand-made backup with no settings at all: a restore sets them back to the defaults.
    setMine();
    const handMade = JSON.stringify({ profile: profile("Maya Okonkwo"), applications: [] });
    expect(settingsLine(handMade)).toBe("The model and drafting defaults in Settings are reset to the standard ones.");
    expect(useAppStore.getState().settings).toEqual({ ...defaultData().settings, ...credentials });

    // The same settings as now (even in another key order): nothing changes.
    setMine();
    const sameSettings = { ...mine, defaultOptions: Object.fromEntries(Object.entries(mine.defaultOptions).reverse()) };
    const same = JSON.stringify({ profile: null, applications: [], settings: sameSettings });
    expect(settingsLine(same)).toBe("The model and drafting defaults in Settings stay as they are.");
    expect(useAppStore.getState().settings).toEqual({ ...defaultData().settings, ...mine, ...credentials });
    useAppStore.getState().clearAll();
  });

  it("does not say a backup made with the standard settings has none", () => {
    // Exported by the app from a browser whose settings were never changed: the file has settings, and they are the standard ones.
    const file = serializeBackup({ ...defaultData(), profile: profile("Maya Okonkwo") }, "2026-11-02T10:00:00.000Z");
    expect(JSON.parse(file).data.settings).toBeTruthy();
    const parsed = parseBackup(file);
    if (!parsed.ok) throw new Error(parsed.error);
    const current: AppData = { ...defaultData(), settings: { ...defaultData().settings, pageSize: "Letter" } };
    const { description } = describeRestore(parsed, current);
    expect(description).not.toContain("no settings of its own");
    expect(description).toContain("The model and drafting defaults in Settings are reset to the standard ones.");
  });

  it("is true to what a restore does with the settings", () => {
    // The text names every setting except the credentials. A new setting needs a word there too.
    expect(Object.keys(settingsSchema.shape).sort()).toEqual(["accessCode", "apiKey", "defaultDesignId", "defaultOptions", "engine", "gptModel", "localModel", "model", "pageSize"]);
    const store = useAppStore.getState();
    store.updateSettings({ apiKey: "sk-ant-mine", accessCode: "code-mine", model: "claude-haiku-5-5", pageSize: "A4", defaultDesignId: "mine", engine: "claude-plan", localModel: "qwen3.5:9b", gptModel: "gpt-6.2-sol" });
    const backup = {
      ...defaultData(),
      settings: { ...defaultData().settings, model: "claude-sonnet-5-5", pageSize: "Letter" as const, defaultDesignId: "theirs", defaultOptions: generationOptionsSchema.parse({ tone: "warm" }), engine: "local" as const, localModel: "theirs:1b", gptModel: "gpt-theirs" },
    };
    // The engine depends on the computer, so it is neither written to the file nor taken from one.
    expect(JSON.parse(serializeBackup(backup)).data.settings).toMatchObject({ engine: "auto", localModel: "", gptModel: "", apiKey: "", accessCode: "" });
    expect(store.importData(serializeBackup(backup))).toEqual({ ok: true });
    expect(store.importData(JSON.stringify({ ...JSON.parse(serializeBackup(backup)), data: backup }))).toEqual({ ok: true });
    const { settings } = useAppStore.getState();
    expect(settings).toMatchObject({ apiKey: "sk-ant-mine", accessCode: "code-mine", model: "claude-sonnet-5-5", pageSize: "Letter", defaultDesignId: "theirs", engine: "claude-plan", localModel: "qwen3.5:9b", gptModel: "gpt-6.2-sol" });
    expect(settings.defaultOptions.tone).toBe("warm");
    useAppStore.getState().clearAll();
  });
});
