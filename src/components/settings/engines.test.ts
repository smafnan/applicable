import { describe, expect, it } from "vitest";
import type { LocalEnginesStatus } from "@/lib/api-types";
import { chatgptOption, engineOptions, formatModelSize, geminiOption, gptModelOptions, localModelOptions, localOption, planOption, usageLine } from "./engines";

const model = { name: "qwen3.5:9b", sizeBytes: 6_600_000_000, parameters: "9B", vision: true };
const local = (
  over: {
    plan?: Partial<LocalEnginesStatus["claudePlan"]>;
    gpt?: Partial<LocalEnginesStatus["chatgptPlan"]>;
    gemini?: Partial<LocalEnginesStatus["geminiPlan"]>;
    ollama?: Partial<LocalEnginesStatus["ollama"]>;
  } = {},
): LocalEnginesStatus => ({
  claudePlan: { installed: true, signedIn: true, plan: "max", usage: null, ...over.plan },
  chatgptPlan: { installed: true, signedIn: true, models: [{ id: "gpt-6.2-sol", name: "GPT-6.2-Sol" }], ...over.gpt },
  geminiPlan: { installed: true, signedIn: true, ...over.gemini },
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

describe("chatgptOption", () => {
  const gpt = (over: Partial<LocalEnginesStatus["chatgptPlan"]> = {}) => local({ gpt: over }).chatgptPlan;

  it("is ready when Codex is signed in with ChatGPT, and says it counts toward the plan's limits", () => {
    const o = chatgptOption(gpt(), "");
    expect(o).toMatchObject({ value: "chatgpt-plan", ready: true, status: { text: "Ready", tone: "matched" } });
    expect(o.description).toContain("usage limits");
    expect(o.description).not.toMatch(/free|unlimited/i);
  });

  it("points to the sign-in button when signed out, and to the install when missing", () => {
    expect(chatgptOption(gpt({ signedIn: false, models: [] }), "")).toMatchObject({ ready: false, status: { text: "Signed out" }, description: expect.stringContaining("Sign in with ChatGPT") });
    expect(chatgptOption(gpt({ installed: false, signedIn: false, models: [] }), "")).toMatchObject({ ready: false, status: { text: "Not installed" }, description: expect.stringContaining("npm install -g @openai/codex") });
    expect(chatgptOption(gpt(), "gpt-retired")).toMatchObject({ ready: false, status: { text: "Model missing" } });
  });

  it("offers Codex's default first, then the plan's models", () => {
    expect(gptModelOptions(gpt().models).map((o) => o.value)).toEqual(["auto", "gpt-6.2-sol"]);
    expect(gptModelOptions([])[0]).toMatchObject({ value: "auto", label: "Codex default" });
  });
});

describe("geminiOption", () => {
  it("is ready when Gemini is signed in with Google, and says what it cannot do", () => {
    const o = geminiOption(local().geminiPlan);
    expect(o).toMatchObject({ value: "gemini-plan", ready: true, status: { text: "Ready", tone: "matched" } });
    expect(o.description).toContain("text only");
    expect(o.description).not.toMatch(/\bfree\b|unlimited/i);
  });

  it("points to the sign-in button when signed out, and to the install when missing", () => {
    expect(geminiOption({ installed: true, signedIn: false })).toMatchObject({ ready: false, status: { text: "Signed out" }, description: expect.stringContaining("Sign in with Google") });
    expect(geminiOption({ installed: false, signedIn: false })).toMatchObject({ ready: false, status: { text: "Not installed" }, description: expect.stringContaining("npm install -g @google/gemini-cli") });
    // A status from before this engine existed.
    expect(geminiOption(undefined)).toMatchObject({ ready: false, status: { text: "Not installed" } });
  });
});

describe("engineOptions", () => {
  const none = { apiKey: "", serverKey: false, localModel: "" };

  it("lists automatic first, then the engines in the order automatic tries them, and says what it would use", () => {
    const [auto, ...rest] = engineOptions(local(), none);
    expect(rest.map((o) => o.value)).toEqual(["claude-plan", "chatgpt-plan", "gemini-plan", "api", "local"]);
    expect(auto).toMatchObject({ value: "auto", ready: true, status: { text: "Picks: Claude plan" } });
    expect(auto.description).toContain("your Claude plan, then your ChatGPT plan, then your Google account, then an API key, then a model on this computer");
    // A key no longer goes before a plan that is signed in.
    expect(engineOptions(local(), { ...none, apiKey: "sk-ant-x" })[0].status.text).toBe("Picks: Claude plan");
    expect(engineOptions(local({ plan: { signedIn: false } }), none)[0].status.text).toBe("Picks: ChatGPT plan");
    const noPlans = { plan: { signedIn: false }, gpt: { signedIn: false, models: [] } };
    expect(engineOptions(local(noPlans), none)[0].status.text).toBe("Picks: Google account (Gemini)");
    const noAccounts = { ...noPlans, gemini: { signedIn: false } };
    expect(engineOptions(local(noAccounts), { ...none, apiKey: "sk-ant-x" })[0].status.text).toBe("Picks: Claude API key");
    expect(engineOptions(local(noAccounts), none)[0].status.text).toBe("Picks: Model on this computer");
  });

  it("says so when nothing is ready", () => {
    const [auto] = engineOptions(
      local({
        plan: { installed: false, signedIn: false },
        gpt: { installed: false, signedIn: false, models: [] },
        gemini: { installed: false, signedIn: false },
        ollama: { running: false, models: [], defaultModel: null },
      }),
      none,
    );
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
