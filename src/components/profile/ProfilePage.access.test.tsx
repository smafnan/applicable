// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

// This app has its own Claude key, behind an access code the user has not entered yet.
vi.mock("@/lib/api-client", () => ({
  api: {
    status: async () => ({ serverKey: true, accessCodeRequired: true, defaultModel: "claude-opus-5-5" }),
    parseProfile: vi.fn(),
  },
  isAbort: () => false,
  configureApiClient: () => {},
}));

const { ProfilePage } = await import("./ProfilePage");

beforeAll(() => {
  window.scrollTo = vi.fn() as unknown as typeof window.scrollTo;
});
afterEach(cleanup);

describe("CV import when only the access code is missing", () => {
  it("asks for the access code, not for an API key the app does not need", async () => {
    render(<ProfilePage />);
    expect(await screen.findByText("Enter your access code to import a CV")).toBeTruthy();
    expect(screen.getByText(/Enter the code you were given in Settings/)).toBeTruthy();
    expect(screen.queryByText(/Add your API key/)).toBeNull();
  });
});
