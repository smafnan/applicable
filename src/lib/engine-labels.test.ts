import { describe, expect, it } from "vitest";
import type { StatusResponse } from "@/lib/api-types";
import { engineLine, engineSubject, waitNote } from "./engine-labels";

const server = (plan: string | null, model: string | null): StatusResponse => ({
  serverKey: false,
  accessCodeRequired: false,
  defaultModel: "claude-opus-5-5",
  local: {
    claudePlan: { installed: true, signedIn: !!plan, plan, usage: null },
    chatgptPlan: { installed: false, signedIn: false, models: [] },
    geminiPlan: { installed: false, signedIn: false },
    ollama: { running: !!model, models: model ? [{ name: model, sizeBytes: 1, parameters: "9B", vision: true }] : [], defaultModel: model },
  },
});

describe("engineSubject", () => {
  it("names the engine that cannot read a file", () => {
    expect(engineSubject("chatgpt-plan")).toBe("The ChatGPT engine");
    expect(engineSubject("gemini-plan")).toBe("The Gemini engine");
    expect(engineSubject("local")).toBe("The local model");
  });
});

describe("engineLine", () => {
  const base = { ready: true, needsAccessCode: false, needsKey: false, server: null } as const;

  it("names the Claude plan, with its tier when the server knows it", () => {
    expect(engineLine({ ...base, engine: "claude-plan", server: server("max", null) })).toBe("Claude Max plan");
    expect(engineLine({ ...base, engine: "claude-plan" })).toBe("Claude plan");
  });

  it("names the local model: the one chosen in Settings, else the server's pick", () => {
    expect(engineLine({ ...base, engine: "local", server: server(null, "qwen3.5:9b") })).toBe("On this computer · qwen3.5:9b");
    expect(engineLine({ ...base, engine: "local", server: server(null, "qwen3.5:9b") }, "gemma4:12b")).toBe("On this computer · gemma4:12b");
    expect(engineLine({ ...base, engine: "local" })).toBe("On this computer");
  });

  it("says what is missing before anything else", () => {
    expect(engineLine({ ...base, ready: false, needsAccessCode: true, engine: "api" })).toBe("Enter access code");
    expect(engineLine({ ...base, ready: false, needsKey: true, engine: null })).toBe("Add an API key");
    expect(engineLine({ ...base, ready: false, engine: null })).toBe("Choose an AI engine");
  });

  it("names the ChatGPT plan, and says how long it usually takes", () => {
    expect(engineLine({ ...base, engine: "chatgpt-plan" })).toBe("ChatGPT plan");
    expect(waitNote("generating", "chatgpt-plan")).toMatch(/^This usually takes two to three minutes./);
    expect(waitNote("analyzing", "chatgpt-plan")).toBe("This usually takes under a minute.");
  });

  it("stays neutral while the status is unknown", () => {
    expect(engineLine({ ...base, ready: null, engine: null })).toBe("AI connected");
    expect(engineLine({ ...base, engine: "api" })).toBe("Claude API key");
  });
});

describe("waitNote", () => {
  it("gives a longer estimate for a model on this computer", () => {
    expect(waitNote("analyzing", "local")).toContain("two to three minutes");
    expect(waitNote("generating", "local")).toContain("several minutes");
    expect(waitNote("analyzing", "claude-plan")).toBe("This usually takes under a minute.");
  });

  it("always says the draft is checked against the profile", () => {
    for (const engine of ["api", "claude-plan", "local", null] as const) {
      expect(waitNote("generating", engine)).toContain("checked against your profile");
    }
    expect(waitNote("generating", "claude-plan")).toContain("three to four minutes");
    expect(waitNote("generating", null)).toContain("one to two minutes");
  });
});
