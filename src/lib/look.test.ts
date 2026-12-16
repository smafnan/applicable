import { describe, expect, it } from "vitest";
import { DEFAULT_LOOK, LOOK_IDS, LOOK_SCRIPT, LOOK_STORAGE_KEY, OLD_LOOK_STORAGE_KEY, isLookId, resolveLook } from "./look";

/** Runs the head script against a fake page and returns the look it set and what it saved. */
function runScript(hash: string, stored: Record<string, string>, blocked = false) {
  const attrs: Record<string, string> = {};
  const saved = { ...stored };
  const storage = {
    getItem: (key: string) => {
      if (blocked) throw new Error("blocked");
      return saved[key] ?? null;
    },
    setItem: (key: string, value: string) => {
      if (blocked) throw new Error("blocked");
      saved[key] = value;
    },
  };
  const document = { documentElement: { setAttribute: (name: string, value: string) => void (attrs[name] = value) } };
  new Function("document", "location", "localStorage", LOOK_SCRIPT)(document, { hash }, storage);
  return { look: attrs["data-look"], saved };
}

const CASES: { name: string; hash: string; saved?: string; old?: string; expected: string }[] = [
  { name: "nothing saved", hash: "", expected: DEFAULT_LOOK },
  { name: "a saved look", hash: "", saved: "readout", expected: "readout" },
  { name: "only the tracker's old key", hash: "", old: "dispatch", expected: "dispatch" },
  { name: "the new key over the old one", hash: "", saved: "plain", old: "dispatch", expected: "plain" },
  { name: "a look in the address", hash: "#nightline", saved: "plain", expected: "nightline" },
  { name: "an address hash that is not a look", hash: "#keywords", saved: "dispatch", expected: "dispatch" },
  { name: "a saved value that is not a look", hash: "", saved: "neon", expected: DEFAULT_LOOK },
];

describe("resolveLook", () => {
  it.each(CASES)("$name", ({ hash, saved, old, expected }) => {
    expect(resolveLook(hash, saved, old)).toBe(expected);
  });

  it("knows the five looks and nothing else", () => {
    expect(LOOK_IDS).toEqual(["orbit", "dispatch", "nightline", "readout", "plain"]);
    expect(isLookId("orbit")).toBe(true);
    expect(isLookId("Orbit")).toBe(false);
    expect(isLookId(undefined)).toBe(false);
  });
});

describe("the head script", () => {
  it.each(CASES)("agrees with resolveLook: $name", ({ hash, saved, old, expected }) => {
    const stored: Record<string, string> = {};
    if (saved) stored[LOOK_STORAGE_KEY] = saved;
    if (old) stored[OLD_LOOK_STORAGE_KEY] = old;
    expect(runScript(hash, stored).look).toBe(expected);
  });

  it("saves a look named in the address so the next page keeps it", () => {
    expect(runScript("#readout", {}).saved[LOOK_STORAGE_KEY]).toBe("readout");
    expect(runScript("#keywords", {}).saved[LOOK_STORAGE_KEY]).toBeUndefined();
  });

  it("still sets a look when storage is blocked", () => {
    expect(runScript("", {}, true).look).toBe(DEFAULT_LOOK);
    expect(runScript("#plain", {}, true).look).toBe("plain");
  });
});
