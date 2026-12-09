// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { emptyProfile } from "@/lib/resume";
import type { MasterProfile } from "@/lib/types";

let finishImport: (result: { profile: MasterProfile; warnings: string[] }) => void = () => {};
vi.mock("@/lib/api-client", () => ({
  api: {
    status: async () => ({ serverKey: true, accessCodeRequired: false, defaultModel: "claude-opus-5-5" }),
    parseProfile: () => new Promise((resolve) => (finishImport = resolve)),
  },
  isAbort: () => false,
  configureApiClient: () => {},
}));

const { ProfilePage } = await import("./ProfilePage");
const { useAppStore } = await import("@/lib/store");

const imported: MasterProfile = {
  ...emptyProfile(),
  contact: { ...emptyProfile().contact, fullName: "Imported Person" },
  experience: [{ id: "exp_1", title: "Analyst", company: "Northwind", location: "", startDate: "2020", endDate: "", description: "", bullets: [] }],
};

beforeAll(() => {
  window.scrollTo = vi.fn() as unknown as typeof window.scrollTo;
});
afterEach(cleanup);

describe("first CV import", () => {
  it("asks before an import that finishes late replaces a profile started from blank", async () => {
    const user = userEvent.setup();
    render(<ProfilePage />);
    await screen.findByText("Start with the CV you have");

    // A slow import is running…
    await user.click(screen.getByRole("tab", { name: "Paste text" }));
    await user.type(screen.getByLabelText("CV text"), "Imported Person, analyst at Northwind. ".repeat(5));
    await user.click(screen.getByRole("button", { name: "Import this text" }));

    // …while the user starts typing a profile of their own.
    await user.click(screen.getByRole("button", { name: "Start from a blank profile" }));
    await user.type(await screen.findByLabelText("Full name"), "Sam Rivera");
    expect(useAppStore.getState().profile?.contact.fullName).toBe("Sam Rivera");

    await act(async () => finishImport({ profile: imported, warnings: [] }));

    await screen.findByText("Replace your current profile?");
    expect(useAppStore.getState().profile?.contact.fullName).toBe("Sam Rivera");

    await user.click(screen.getByRole("button", { name: "Replace profile" }));
    await waitFor(() => expect(useAppStore.getState().profile?.contact.fullName).toBe("Imported Person"));
  });
});
