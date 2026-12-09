import { afterEach, describe, expect, it, vi } from "vitest";
import { checkAccess, checkOrigin } from "./access";

function req(headers: Record<string, string>, url = "http://localhost:3000/api/job/analyze"): Request {
  return new Request(url, { method: "POST", headers });
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("checkOrigin", () => {
  it("lets the app's own pages through", () => {
    expect(checkOrigin(req({ "sec-fetch-site": "same-origin", origin: "http://localhost:3000", host: "localhost:3000" }))).toBeNull();
  });

  it("refuses requests another website made the browser send", () => {
    for (const site of ["cross-site", "same-site"]) {
      expect(checkOrigin(req({ "sec-fetch-site": site, origin: "https://evil.example" }))?.code).toBe("access_denied");
    }
  });

  it("trusts Sec-Fetch-Site over a Host rewritten by a proxy", () => {
    const headers = { "sec-fetch-site": "same-origin", origin: "https://cv.example.com", host: "127.0.0.1:3000" };
    expect(checkOrigin(req(headers, "http://127.0.0.1:3000/api/tailor"))).toBeNull();
  });

  it("falls back to comparing Origin with the host for browsers without Sec-Fetch-Site", () => {
    expect(checkOrigin(req({ origin: "http://localhost:3000", host: "localhost:3000" }))).toBeNull();
    expect(checkOrigin(req({ origin: "https://cv.example.com", host: "127.0.0.1:3000", "x-forwarded-host": "cv.example.com" }))).toBeNull();
    expect(checkOrigin(req({ origin: "https://evil.example", host: "localhost:3000" }))?.code).toBe("access_denied");
    expect(checkOrigin(req({ origin: "null", host: "localhost:3000" }))?.code).toBe("access_denied");
  });

  it("lets requests without browser headers through (curl, another server)", () => {
    expect(checkOrigin(req({}))).toBeNull();
    expect(checkOrigin(req({ "sec-fetch-site": "none" }))).toBeNull();
  });
});

describe("checkAccess", () => {
  it("refuses cross-site requests even when no access code is set", () => {
    expect(checkAccess(req({ "sec-fetch-site": "cross-site" }))?.code).toBe("access_denied");
    expect(checkAccess(req({}))).toBeNull();
  });

  it("requires the access code from server-to-server callers when one is set", () => {
    vi.stubEnv("APP_ACCESS_CODE", "open-sesame");
    expect(checkAccess(req({}))?.message).toMatch(/Enter the access code/);
    expect(checkAccess(req({ "x-access-code": "open-sesame" }))).toBeNull();
    expect(checkAccess(req({ "x-access-code": "open-sesame", "sec-fetch-site": "cross-site" }))?.code).toBe("access_denied");
  });
});
