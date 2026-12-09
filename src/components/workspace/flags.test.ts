import { describe, expect, it } from "vitest";
import { integrityFlagSchema, type IntegrityFlag } from "@/lib/types";
import { dismissFlag, uniqueFlags, withoutDismissed } from "./flags";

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
