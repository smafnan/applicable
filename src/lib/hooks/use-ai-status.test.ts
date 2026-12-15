import { describe, expect, it, vi } from "vitest";
import type { StatusResponse } from "@/lib/api-types";

const status = vi.fn<() => Promise<StatusResponse>>();
vi.mock("@/lib/api-client", () => ({ api: { status: () => status() } }));

const { aiStatusFrom, loadStatus, missingSetup } = await import("./use-ai-status");

const serverWithKey: StatusResponse = { serverKey: true, accessCodeRequired: false, defaultModel: "claude-opus-5-5" };

describe("AI status", () => {
  it("asks the server again after a failed status request", async () => {
    status.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    expect(await loadStatus()).toBeNull();
    status.mockResolvedValueOnce(serverWithKey);
    expect(await loadStatus()).toEqual(serverWithKey);
    // A successful answer is kept for the page load.
    expect(await loadStatus()).toEqual(serverWithKey);
    expect(status).toHaveBeenCalledTimes(2);
  });

  it("treats an unknown server status as unknown, not as 'no key'", () => {
    const unknown = aiStatusFrom({ hydrated: true, apiKey: "", accessCode: "", server: null });
    expect(unknown.ready).toBeNull();
    expect(unknown.needsKey).toBe(false);
  });

  it("still reports a missing key or access code once the server has answered", () => {
    const noKey = aiStatusFrom({ hydrated: true, apiKey: "", accessCode: "", server: { ...serverWithKey, serverKey: false } });
    expect(noKey).toMatchObject({ ready: false, needsKey: true });
    const code = aiStatusFrom({ hydrated: true, apiKey: "", accessCode: "", server: { ...serverWithKey, accessCodeRequired: true } });
    expect(code).toMatchObject({ ready: false, needsAccessCode: true });
    expect(aiStatusFrom({ hydrated: true, apiKey: "sk-ant-x", accessCode: "", server: null }).ready).toBe(true);
    expect(aiStatusFrom({ hydrated: true, apiKey: "", accessCode: "", server: serverWithKey }).ready).toBe(true);
  });

  it("says whose key drafting uses", () => {
    expect(aiStatusFrom({ hydrated: true, apiKey: "sk-ant-x", accessCode: "", server: serverWithKey }).keySource).toBe("user");
    expect(aiStatusFrom({ hydrated: true, apiKey: "sk-ant-x", accessCode: "", server: null }).keySource).toBe("user");
    expect(aiStatusFrom({ hydrated: true, apiKey: "", accessCode: "", server: serverWithKey }).keySource).toBe("server");
    expect(aiStatusFrom({ hydrated: true, apiKey: "", accessCode: "", server: { ...serverWithKey, serverKey: false } }).keySource).toBeNull();
    expect(aiStatusFrom({ hydrated: true, apiKey: "", accessCode: "", server: null }).keySource).toBeNull();
    expect(aiStatusFrom({ hydrated: false, apiKey: "sk-ant-x", accessCode: "", server: serverWithKey }).keySource).toBeNull();
  });

  it("asks for the access code even with the user's own key, as the server does", () => {
    // The server checks the access code on every request, whoever's key it then uses.
    const locked: StatusResponse = { ...serverWithKey, accessCodeRequired: true };
    expect(aiStatusFrom({ hydrated: true, apiKey: "sk-ant-x", accessCode: "", server: locked })).toMatchObject({ ready: false, needsAccessCode: true, needsKey: false, keySource: "user" });
    expect(aiStatusFrom({ hydrated: true, apiKey: "sk-ant-x", accessCode: "letmein", server: locked })).toMatchObject({ ready: true, needsAccessCode: false, keySource: "user" });
    // No server key and a code: both are needed.
    expect(aiStatusFrom({ hydrated: true, apiKey: "", accessCode: "", server: { ...locked, serverKey: false } })).toMatchObject({ ready: false, needsAccessCode: true, needsKey: true });
    expect(aiStatusFrom({ hydrated: true, apiKey: "", accessCode: "letmein", server: { ...locked, serverKey: false } })).toMatchObject({ ready: false, needsAccessCode: false, needsKey: true });
  });

  describe("on the user's own computer, where the Claude plan and a local model can be used", () => {
    const noKey: StatusResponse = { ...serverWithKey, serverKey: false };
    const here = (claude: boolean, models: string[] | null, gpt = false, gemini = false): StatusResponse => ({
      ...noKey,
      local: {
        claudePlan: { installed: true, signedIn: claude, plan: claude ? "max" : null, usage: null },
        chatgptPlan: { installed: true, signedIn: gpt, models: gpt ? [{ id: "gpt-6.2-sol", name: "GPT-6.2-Sol" }] : [] },
        geminiPlan: { installed: true, signedIn: gemini },
        ollama: { running: models !== null, models: (models ?? []).map((name) => ({ name, sizeBytes: 1, parameters: "", vision: false })), defaultModel: models?.[0] ?? null },
      },
    });
    const status = (server: StatusResponse, extra: Partial<Parameters<typeof aiStatusFrom>[0]> = {}) => aiStatusFrom({ hydrated: true, apiKey: "", accessCode: "", server, ...extra });

    it("automatic: the Claude plan first, even with a key; then a key before a local model", () => {
      expect(status(here(true, ["qwen3.5:9b"]), { apiKey: "sk-ant-x" })).toMatchObject({ ready: true, engine: "claude-plan", keySource: null });
      expect(status(here(false, ["qwen3.5:9b"]), { apiKey: "sk-ant-x" })).toMatchObject({ ready: true, engine: "api", keySource: "user" });
      expect(status(here(true, ["qwen3.5:9b"]))).toMatchObject({ ready: true, engine: "claude-plan", keySource: null, needsKey: false });
      expect(status(here(false, ["qwen3.5:9b"]))).toMatchObject({ ready: true, engine: "local" });
      // Nothing is ready: on this computer that is not a call for an API key.
      const none = status(here(false, null));
      expect(none).toMatchObject({ ready: false, engine: null, needsKey: false, needsEngine: true });
      expect(missingSetup(none)).toBe("engine");
    });

    it("a named engine is ready only when that engine is", () => {
      expect(status(here(false, ["qwen3.5:9b"]), { engine: "claude-plan" })).toMatchObject({ ready: false, needsEngine: true, engine: null });
      expect(status(here(true, null), { engine: "claude-plan", apiKey: "sk-ant-x" })).toMatchObject({ ready: true, engine: "claude-plan", keySource: null });
      expect(status(here(true, []), { engine: "local" })).toMatchObject({ ready: false, needsEngine: true });
      expect(status(here(true, ["qwen3.5:9b"]), { engine: "local", localModel: "gone:1b" })).toMatchObject({ ready: false, needsEngine: true });
      expect(status(here(true, ["qwen3.5:9b"]), { engine: "local", localModel: "qwen3.5:9b" })).toMatchObject({ ready: true, engine: "local" });
      const wantsKey = status(here(true, ["qwen3.5:9b"]), { engine: "api" });
      expect(wantsKey).toMatchObject({ ready: false, needsKey: true, needsEngine: false });
      expect(missingSetup(wantsKey)).toBe("key");
    });

    it("the ChatGPT plan comes after the Claude plan and before a local model, with a model from its own list", () => {
      expect(status(here(true, ["qwen3.5:9b"], true))).toMatchObject({ ready: true, engine: "claude-plan" });
      expect(status(here(false, ["qwen3.5:9b"], true))).toMatchObject({ ready: true, engine: "chatgpt-plan", keySource: null });
      expect(status(here(false, ["qwen3.5:9b"], false))).toMatchObject({ ready: true, engine: "local" });
      expect(status(here(true, null, true), { engine: "chatgpt-plan" })).toMatchObject({ ready: true, engine: "chatgpt-plan" });
      expect(status(here(true, null, false), { engine: "chatgpt-plan" })).toMatchObject({ ready: false, needsEngine: true });
      expect(status(here(true, null, true), { engine: "chatgpt-plan", gptModel: "gpt-retired" })).toMatchObject({ ready: false, needsEngine: true });
      expect(status(here(true, null, true), { engine: "chatgpt-plan", gptModel: "gpt-6.2-sol" })).toMatchObject({ ready: true });
    });

    it("Gemini comes after the ChatGPT plan and before a key and a local model", () => {
      expect(status(here(true, ["qwen3.5:9b"], true, true))).toMatchObject({ ready: true, engine: "claude-plan" });
      expect(status(here(false, ["qwen3.5:9b"], true, true))).toMatchObject({ ready: true, engine: "chatgpt-plan" });
      expect(status(here(false, ["qwen3.5:9b"], false, true), { apiKey: "sk-ant-x" })).toMatchObject({ ready: true, engine: "gemini-plan", keySource: null });
      expect(status(here(true, null, true, true), { engine: "gemini-plan" })).toMatchObject({ ready: true, engine: "gemini-plan" });
      expect(status(here(true, null, true, false), { engine: "gemini-plan" })).toMatchObject({ ready: false, needsEngine: true });
    });

    it("elsewhere, a choice made for another computer counts as automatic", () => {
      expect(status(serverWithKey, { engine: "claude-plan" })).toMatchObject({ ready: true, engine: "api", keySource: "server" });
      expect(status(noKey, { engine: "local" })).toMatchObject({ ready: false, needsKey: true, needsEngine: false });
    });

    it("an unknown server is not taken to have the Claude plan", () => {
      expect(aiStatusFrom({ hydrated: true, apiKey: "sk-ant-x", accessCode: "", server: null, engine: "claude-plan" })).toMatchObject({ ready: null, engine: null });
      expect(aiStatusFrom({ hydrated: true, apiKey: "sk-ant-x", accessCode: "", server: null, engine: "auto" })).toMatchObject({ ready: true, engine: "api" });
    });
  });

  it("says what is missing for the pages' connect callouts", () => {
    const locked: StatusResponse = { ...serverWithKey, accessCodeRequired: true };
    const missing = (apiKey: string, accessCode: string, server: StatusResponse | null) => missingSetup(aiStatusFrom({ hydrated: true, apiKey, accessCode, server }));
    // Only the code: the app's own key or the user's is there, so asking for a key would mislead.
    expect(missing("", "", locked)).toBe("code");
    expect(missing("sk-ant-x", "", locked)).toBe("code");
    expect(missing("sk-ant-x", "", { ...locked, serverKey: false })).toBe("code");
    expect(missing("", "", { ...locked, serverKey: false })).toBe("key-and-code");
    expect(missing("", "letmein", { ...locked, serverKey: false })).toBe("key");
    expect(missing("", "", { ...serverWithKey, serverKey: false })).toBe("key");
    // Nothing missing, or not known yet.
    expect(missing("", "", serverWithKey)).toBeNull();
    expect(missing("", "letmein", locked)).toBeNull();
    expect(missing("", "", null)).toBeNull();
    expect(missingSetup(aiStatusFrom({ hydrated: false, apiKey: "", accessCode: "", server: locked }))).toBeNull();
  });
});
