import { describe, expect, it, vi } from "vitest";
import type { StatusResponse } from "@/lib/api-types";

const status = vi.fn<() => Promise<StatusResponse>>();
vi.mock("@/lib/api-client", () => ({ api: { status: () => status() } }));

const { aiStatusFrom, loadStatus } = await import("./use-ai-status");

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
});
