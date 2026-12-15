import { describe, expect, it } from "vitest";
import type { LocalEnginesStatus } from "@/lib/api-types";
import { engineOptions, formatModelSize, localModelOptions, localOption, planOption, usageLine } from "./engines";

const model = { name: "qwen3.5:9b", sizeBytes: 6_600_000_000, parameters: "9B", vision: true };
const local = (over: { plan?: Partial<LocalEnginesStatus["claudePlan"]>; ollama?: Partial<LocalEnginesStatus["ollama"]> } = {}): LocalEnginesStatus => ({
  claudePlan: { installed: true, signedIn: true, plan: "max", usage: null, ...over.plan },
  ollama: { running: true, models: [model], defaultModel: model.name, ...over.ollama },
});

describe("planOption", () => {
  it("is ready when Claude Code is signed in, and never calls the plan free or unlimited", () => {
    const option = planOption(local().claudePlan);
    expect(option.ready).toBe(true);
    expect(option.description).toContain("Max plan");
    expect(option.description).toContain("usage limits");
    expect(option.description).not.toMatch(/\bfree\b|unlimited/i);
  });

  it("reports the usage Claude Code last gave", () => {
    const option = planOption(local({ plan: { usage: { session: 0.2, week: 0.43, sessionResetsAt: null } } }).claudePlan);
    expect(option.description).toContain("Used so far: 20% of the current 5-hour limit and 43% of this week’s limit.");
  });

  it("says what to do when Claude Code is missing or signed out", () => {
    expect(planOption(local({ plan: { installed: false, signedIn: false } }).claudePlan)).toMatchObject({ ready: false, status: { text: "Not installed" } });
    expect(planOption(local({ plan: { signedIn: false } }).claudePlan)).toMatchObject({ ready: false, status: { text: "Signed out", tone: "attention" } });
  });
});

describe("localOption", () => {
  it("is ready with a model installed", () => {
    expect(localOption(local().ollama, "")).toMatchObject({ ready: true, status: { text: "Ready" } });
  });

  it("tells the two unready states apart", () => {
    expect(localOption(local({ ollama: { running: false, models: [], defaultModel: null } }).ollama, "")).toMatchObject({ ready: false, status: { text: "Not running" } });
    const empty = localOption(local({ ollama: { models: [], defaultModel: null } }).ollama, "");
    expect(empty).toMatchObject({ ready: false, status: { text: "No model yet" } });
    expect(empty.description).toContain("ollama pull qwen3.5:9b");
  });

  it("notices when the chosen model was removed", () => {
    expect(localOption(local().ollama, "gemma4:12b")).toMatchObject({ ready: false, status: { text: "Model missing" } });
  });
});

describe("engineOptions", () => {
  it("lists automatic first and says what it would use, in the server's order", () => {
    const [auto, ...rest] = engineOptions(local(), { apiKey: "", serverKey: false, localModel: "" });
    expect(rest.map((o) => o.value)).toEqual(["claude-plan", "local", "api"]);
    expect(auto).toMatchObject({ value: "auto", ready: true, status: { text: "Picks: Claude plan" } });
    expect(engineOptions(local(), { apiKey: "sk-ant-x", serverKey: false, localModel: "" })[0].status.text).toBe("Picks: Claude API key");
    expect(engineOptions(local({ plan: { signedIn: false } }), { apiKey: "", serverKey: false, localModel: "" })[0].status.text).toBe("Picks: Model on this computer");
  });

  it("says so when nothing is ready", () => {
    const [auto] = engineOptions(local({ plan: { installed: false, signedIn: false }, ollama: { running: false, models: [], defaultModel: null } }), { apiKey: "", serverKey: false, localModel: "" });
    expect(auto).toMatchObject({ ready: false, status: { text: "Nothing ready yet", tone: "attention" } });
  });
});

describe("local model list", () => {
  it("describes each model and offers the automatic pick first", () => {
    expect(localModelOptions([model], model.name)).toEqual([
      { value: "auto", label: "Automatic (qwen3.5:9b)", description: "The most capable model installed" },
      { value: "qwen3.5:9b", label: "qwen3.5:9b", description: "6.6 GB · 9B parameters · reads images" },
    ]);
    expect(formatModelSize(450_000_000)).toBe("450 MB");
  });
});

describe("usageLine", () => {
  it("is silent until Claude Code reports usage", () => {
    expect(usageLine(null)).toBeNull();
    expect(usageLine({ session: null, week: null, sessionResetsAt: null })).toBeNull();
    expect(usageLine({ session: 0.5, week: null, sessionResetsAt: null })).toBe("Used so far: 50% of the current 5-hour limit.");
  });
});
