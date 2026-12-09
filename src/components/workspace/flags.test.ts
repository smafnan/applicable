import { describe, expect, it } from "vitest";
import { checkIntegrity } from "@/lib/ats";
import { emptyProfile, profileToResume } from "@/lib/resume";
import { integrityFlagSchema, type IntegrityFlag, type MasterProfile, type ResumeDoc } from "@/lib/types";
import { dismissFlag, flagKey, uniqueFlags, withoutDismissed } from "./flags";

const flag = (p: Partial<IntegrityFlag>): IntegrityFlag => integrityFlagSchema.parse({ id: `flag_${p.location}_${p.text}`, severity: "medium", type: "changed_fact", ...p });

describe("accuracy flags", () => {
  it("dismissing a flag does not hide a different flag with the same text elsewhere", () => {
    const phone = flag({ location: "Contact › phone", text: "(empty)" });
    const employer = flag({ location: "Work Experience › Acme › employer", text: "(empty)" });
    const integrity = dismissFlag([], phone);
    expect(withoutDismissed([phone, employer], integrity)).toEqual([employer]);
  });

  it("shows one card per place, not one per quoted text", () => {
    const summary = flag({ type: "unverified_metric", location: "Summary", text: "40%" });
    const bullet = flag({ type: "unverified_metric", location: "Work Experience › Acme › bullet 2", text: "40%" });
    expect(uniqueFlags([summary, bullet])).toEqual([summary, bullet]);
    // The same flag reported twice (rules and AI audit) is still shown once.
    expect(uniqueFlags([summary, { ...summary, id: "flag_ai", source: "ai" }])).toEqual([summary]);
  });

  it("keeps a dismissal for the flag the user saw", () => {
    const summary = flag({ type: "unsupported_skill", location: "Summary", text: "Kubernetes" });
    const integrity = dismissFlag([summary], summary);
    expect(integrity).toEqual([{ ...summary, dismissed: true }]);
    expect(withoutDismissed([{ ...summary, text: " kubernetes " }], integrity)).toEqual([]);
  });
});

describe("fact flags in the workspace (follow-up 1)", () => {
  function profile(): MasterProfile {
    const p = emptyProfile();
    p.contact = { ...p.contact, fullName: "Sam Rivera", email: "sam@example.com", phone: "+1 555 010 2030" };
    p.experience = [{ id: "exp_1", title: "Analyst", company: "Acme Corp", location: "", startDate: "Mar 2019", endDate: "2021", description: "", bullets: [] }];
    p.languages = [{ id: "lang_1", language: "German", proficiency: "Native" }];
    return p;
  }
  const facts = (edit: (r: ResumeDoc) => void) => {
    const p = profile();
    const r = profileToResume(p);
    edit(r);
    return uniqueFlags(checkIntegrity(r, p, { currentYear: 2026 }).filter((f) => f.type === "changed_fact"));
  };

  it("shows a blanked phone and a blanked email as two flags, and dismissing one leaves the other", () => {
    const flags = facts((r) => { r.contact.phone = ""; r.contact.email = ""; });
    expect(flags).toHaveLength(2);
    const [email, phone] = flags;
    expect(email.location).toBe("Contact › Email");
    expect(phone.location).toBe("Contact › Phone");
    expect(email.id).not.toBe(phone.id);
    expect(flagKey(email)).not.toBe(flagKey(phone));
    const integrity = dismissFlag([], phone);
    expect(withoutDismissed(flags, integrity)).toEqual([email]);
    expect(withoutDismissed(flags, dismissFlag(integrity, email))).toEqual([]);
  });

  it("keeps the start and end date of a role apart when they say the same thing", () => {
    const flags = facts((r) => { r.experience[0].startDate = "2020"; r.experience[0].endDate = "2020"; });
    expect(flags.map((f) => f.location)).toEqual(["Work Experience › Acme Corp › Start date", "Work Experience › Acme Corp › End date"]);
    expect(withoutDismissed(flags, dismissFlag([], flags[0]))).toEqual([flags[1]]);
  });

  /* Dismissals stored before each field had its own location: the card the user dismissed named its field in the reason. */
  const legacy = (location: string, text: string, reason: string): IntegrityFlag =>
    flag({ location, text, reason, severity: "high", type: "changed_fact", dismissed: true, id: `flag_old_${location}_${text}` });

  it("keeps an old “Contact” dismissal for the field the user dismissed, and no other", () => {
    const flags = facts((r) => { r.contact.phone = ""; r.contact.email = ""; });
    const [email, phone] = flags;
    const old = [legacy("Contact", "(empty)", "Phone differs from your profile (“+1 555 010 2030”).")];
    expect(withoutDismissed(flags, old)).toEqual([email]);
    const oldEmail = [legacy("Contact", "(empty)", "Email differs from your profile (“sam@example.com”).")];
    expect(withoutDismissed(flags, oldEmail)).toEqual([phone]);
  });

  it("maps old role, language and certification dismissals to the field they named", () => {
    const flags = facts((r) => {
      r.experience[0].startDate = "2020";
      r.experience[0].endDate = "2020";
      r.languages[0].proficiency = "Fluent";
    });
    const old = [
      legacy("Work Experience › Acme Corp", "2020", "End date differs from your profile (“2021”)."),
      legacy("Languages", "Fluent", "German level differs from your profile (“Native”)."),
    ];
    expect(withoutDismissed(flags, old).map((f) => f.location)).toEqual(["Work Experience › Acme Corp › Start date"]);
    expect(flagKey(legacy("Certifications › AWS", "2020", "Date differs from your profile (“2019”).")))
      .toBe(flagKey(flag({ type: "changed_fact", location: "Certifications › AWS › Date", text: "2020" })));
    expect(flagKey(legacy("Certifications › AWS", "", "Certification name differs from your profile (“AWS”).")))
      .toBe(flagKey(flag({ type: "changed_fact", location: "Certifications › AWS › Name", text: "" })));
  });

  it("shows a renamed language, and no old language dismissal hides it (follow-up 13)", () => {
    const flags = facts((r) => { r.languages[0] = { ...r.languages[0], language: "Japanese", proficiency: "Fluent" }; });
    expect(flags.map((f) => [f.location, f.text])).toEqual([
      ["Languages › Japanese › Language", "Japanese"],
      ["Languages › Japanese › Level", "Fluent"],
    ]);
    const [renamed, level] = flags;
    // Its location is its own: the legacy upgrade leaves it as it is.
    expect(flagKey(renamed)).toBe("changed_fact|languages › japanese › language|japanese");
    // Dismissals stored before: the old level card, and the card for a language missing from the profile.
    const old = [
      legacy("Languages", "Fluent", "German level differs from your profile (“Native”)."),
      legacy("Languages", "Fluent", "Japanese level differs from your profile (“Native”)."),
      legacy("Languages", "Japanese", "This language is not in your profile."),
      legacy("Languages", "Japanese", "Japanese level differs from your profile (“German”)."),
    ];
    expect(withoutDismissed(flags, old)).toEqual([renamed]);
    // Dismissing it hides it alone.
    expect(withoutDismissed(flags, dismissFlag([], renamed))).toEqual([level]);
  });

  it("replaces an old dismissal when the same flag is dismissed again", () => {
    const [, phone] = facts((r) => { r.contact.phone = ""; r.contact.email = ""; });
    const old = legacy("Contact", "(empty)", "Phone differs from your profile (“+1 555 010 2030”).");
    expect(dismissFlag([old], phone)).toEqual([{ ...phone, dismissed: true }]);
  });

  it("leaves other flags' locations alone", () => {
    const role = flag({ type: "changed_fact", location: "Work Experience › Acme Corp", text: "Analyst, Acme Corp", reason: "This role is not in your profile." });
    expect(flagKey(role)).toBe("changed_fact|work experience › acme corp|analyst, acme corp");
    const metric = flag({ type: "unverified_metric", location: "Contact", text: "40%", reason: "Phone differs from your profile." });
    expect(flagKey(metric)).toBe("unverified_metric|contact|40%");
  });
});
