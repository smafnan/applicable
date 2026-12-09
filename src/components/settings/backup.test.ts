import { describe, expect, it } from "vitest";
import { emptyProfile, profileToResume } from "@/lib/resume";
import { defaultData, parseBackup, serializeBackup, type AppData } from "@/lib/store";
import { applicationSchema } from "@/lib/types";
import { describeRestore } from "./backup";

const app = (id: string) => applicationSchema.parse({ id, createdAt: "2026-01-01", updatedAt: "2026-01-01", job: {}, analysis: {}, resume: profileToResume(emptyProfile()) });
const profile = (name: string) => ({ ...emptyProfile(), contact: { ...emptyProfile().contact, fullName: name } });

describe("restore confirmation", () => {
  it("says what will be replaced and by what", () => {
    const current: AppData = { ...defaultData(), profile: profile("Sam Rivera"), applications: [app("a"), app("b"), app("c")] };
    const file = serializeBackup({ ...defaultData(), profile: profile("Maya Okonkwo"), applications: [app("x")] }, "2026-11-02T10:00:00.000Z");
    const parsed = parseBackup(file);
    if (!parsed.ok) throw new Error(parsed.error);
    const { description, problems } = describeRestore(parsed, current);
    expect(description).toBe(
      "This replaces your profile and 3 applications in this browser with the backup from 2 Nov 2026: the profile of Maya Okonkwo and 1 application. " +
        "Anything added or changed since the backup was made will be lost. Your API key and access code are kept.",
    );
    expect(problems).toEqual([]);
  });

  it("does not list a profile this browser does not have", () => {
    const current: AppData = { ...defaultData(), applications: [app("a"), app("b")] };
    const parsed = parseBackup(serializeBackup({ ...defaultData(), profile: profile("Maya Okonkwo") }, "2026-11-02T10:00:00.000Z"));
    if (!parsed.ok) throw new Error(parsed.error);
    expect(describeRestore(parsed, current).description).toBe(
      "This replaces 2 applications in this browser with the backup from 2 Nov 2026: the profile of Maya Okonkwo and 0 applications. " +
        "Anything added or changed since the backup was made will be lost. Your API key and access code are kept.",
    );
  });

  it("lists the parts of the file that could not be read", () => {
    const raw = JSON.parse(serializeBackup({ ...defaultData(), applications: [app("x")] }));
    raw.data.applications.push({ nope: true }, "broken");
    raw.data.profile = "not a profile";
    delete raw.exportedAt;
    const parsed = parseBackup(JSON.stringify(raw));
    if (!parsed.ok) throw new Error(parsed.error);
    const { description, problems } = describeRestore(parsed, defaultData());
    expect(description).toBe("This restores the backup: no profile and 1 application. Your API key and access code are kept.");
    expect(problems).toEqual([
      "The profile in the file couldn’t be read, so there will be no profile.",
      "2 applications in the file couldn’t be read and will be left out.",
    ]);
  });
});
