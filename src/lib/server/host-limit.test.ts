import { afterEach, describe, expect, it, vi } from "vitest";
import { hostLimitedSeconds, ndjsonStream } from "./ai";

/** Runs ndjsonStream and returns the time its task was given, in ms. */
async function plannedMs(routeSeconds: number): Promise<number> {
  const req = new Request("http://localhost:3000/api/x", { method: "POST" });
  const res = ndjsonStream(req, async (s) => (s.deadline ?? NaN) - Date.now(), routeSeconds);
  const lines = (await res.text()).trim().split("\n").map((l) => JSON.parse(l) as { type: string; data?: number });
  const result = lines.find((l) => l.type === "result");
  return result?.data ?? NaN;
}

describe("the host's request limit", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("keeps the route's own time when the host sets no limit", () => {
    expect(hostLimitedSeconds(300, {})).toBe(300);
    expect(hostLimitedSeconds(300, { APP_MAX_DURATION_SECONDS: "" })).toBe(300);
    expect(hostLimitedSeconds(300, { APP_MAX_DURATION_SECONDS: "soon" })).toBe(300);
    expect(hostLimitedSeconds(300, { APP_MAX_DURATION_SECONDS: "0" })).toBe(300);
  });

  it("caps the route's time at the host's limit, never raising it", () => {
    expect(hostLimitedSeconds(300, { APP_MAX_DURATION_SECONDS: "60" })).toBe(60);
    expect(hostLimitedSeconds(30, { APP_MAX_DURATION_SECONDS: "60" })).toBe(30);
  });

  it("plans a streamed task to finish inside the host's limit", async () => {
    expect(await plannedMs(300)).toBeGreaterThan(270_000);
    vi.stubEnv("APP_MAX_DURATION_SECONDS", "60");
    const ms = await plannedMs(300);
    expect(ms).toBeLessThanOrEqual(54_000);
    expect(ms).toBeGreaterThan(50_000);
  });
});
