import { describe, expect, it } from "vitest";
import type { StatusResponse } from "@/lib/api-types";
import { aiStatusFrom } from "@/lib/hooks/use-ai-status";
import { connectStep } from "./setup";

const open: StatusResponse = { serverKey: true, accessCodeRequired: false, defaultModel: "claude-opus-5-5" };
const step = (apiKey: string, accessCode: string, server: StatusResponse | null) => connectStep(aiStatusFrom({ hydrated: true, apiKey, accessCode, server }));

describe("the dashboard's Connect Claude step", () => {
  it("with the user's own key: done, and says the key stays in this browser", () => {
    expect(step("sk-ant-mine", "", open)).toEqual({ done: true, text: "Connected with your own Claude API key. It stays in this browser.", cta: null });
    expect(step("sk-ant-mine", "", { ...open, serverKey: false })).toMatchObject({ done: true, text: "Connected with your own Claude API key. It stays in this browser." });
  });

  it("with the app's own key: done, and does not ask for a key", () => {
    const s = step("", "", open);
    expect(s).toEqual({ done: true, text: "This app has its own Claude key, so there is nothing to add. You can still use your own key in Settings.", cta: null });
    expect(step("", "letmein", { ...open, accessCodeRequired: true })).toEqual({
      done: true,
      text: "This app has its own Claude key, and your access code is saved in this browser. There is nothing else to add.",
      cta: null,
    });
  });

  it("with the app's key behind an access code that is not entered: asks for the code", () => {
    expect(step("", "", { ...open, accessCodeRequired: true })).toEqual({
      done: false,
      text: "This app has its own Claude key, protected by an access code. Enter the code you were given in Settings.",
      cta: "Enter access code",
    });
    // The code is checked whichever key is used.
    expect(step("sk-ant-mine", "", { ...open, accessCodeRequired: true })).toEqual({
      done: false,
      text: "Your API key is saved, but this app is also protected by an access code. Enter the code you were given in Settings.",
      cta: "Enter access code",
    });
  });

  it("without any key: asks for one", () => {
    expect(step("", "", { ...open, serverKey: false })).toEqual({
      done: false,
      text: "Add your Claude API key so Applicable can read postings and draft for you. It stays in this browser.",
      cta: "Add API key",
    });
    expect(step("", "", { ...open, serverKey: false, accessCodeRequired: true })).toEqual({
      done: false,
      text: "In Settings, add your Claude API key and the access code you were given, so Applicable can read postings and draft for you. Both stay in this browser.",
      cta: "Add key and code",
    });
  });

  it("on the user's own computer: names the Claude plan or the local model, and never asks for a key that is not needed", () => {
    const here = (signedIn: boolean, models: string[]): StatusResponse => ({
      ...open,
      serverKey: false,
      local: {
        claudePlan: { installed: true, signedIn, plan: signedIn ? "max" : null, usage: null },
        chatgptPlan: { installed: false, signedIn: false, models: [] },
        geminiPlan: { installed: false, signedIn: false },
        ollama: { running: true, models: models.map((name) => ({ name, sizeBytes: 1, parameters: "", vision: false })), defaultModel: models[0] ?? null },
      },
    });
    expect(step("", "", here(true, []))).toEqual({ done: true, text: "Connected through your Claude Max plan on this computer. No API key needed.", cta: null });
    expect(step("", "", here(false, ["qwen3.5:9b"]))).toEqual({ done: true, text: "Drafting with a model on this computer. Nothing leaves it, and no account is needed.", cta: null });
    expect(step("", "", here(false, []))).toEqual({
      done: false,
      text: "Choose how Applicable reads postings and drafts for you: your Claude or ChatGPT plan, your Google account, an API key, or a model on this computer.",
      cta: "Choose an engine",
    });
    expect(step("", "", { ...here(true, []), accessCodeRequired: true })).toMatchObject({ done: false, text: "This app is protected by an access code. Enter the code you were given in Settings.", cta: "Enter access code" });
  });

  it("while the status is unknown: not marked as missing, and makes no claim about the key", () => {
    expect(step("", "", null)).toEqual({ done: true, text: "Applicable reads postings and drafts with Claude. You can check the connection in Settings.", cta: null });
    expect(connectStep(aiStatusFrom({ hydrated: true, apiKey: "", accessCode: "", server: undefined }))).toMatchObject({ done: true, cta: null });
  });
});
