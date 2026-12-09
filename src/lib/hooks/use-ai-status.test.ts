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
