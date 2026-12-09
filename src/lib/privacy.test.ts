import { describe, expect, it } from "vitest";
import { redactContacts } from "./privacy";

describe("redactContacts", () => {
  it("removes emails and phone numbers in common formats", () => {
    const cv = [
      "Sam Rivera",
      "sam.rivera+jobs@example.co.uk | +1 (555) 010-2030 | Austin, TX",
      "Tel: 0049 30 1234 5678",
      "Mobile 07700 900123",
      "+44 20 7946 0958",
    ].join("\n");
    const r = redactContacts(cv);
    expect(r.emails).toEqual(["sam.rivera+jobs@example.co.uk"]);
    expect(r.phones).toHaveLength(4);
    expect(r.text).not.toMatch(/example\.co\.uk|555|1234 5678|900123|7946/);
    expect(r.text).toContain("Sam Rivera");
    expect(r.text).toContain("Austin, TX");
  });

  it("keeps dates, year ranges, amounts and metrics", () => {
    const text = [
      "Mar 2019 – Present",
      "2014 - 2018",
      "2014 2018 2020",
      "01/2019 - 03/2023",
      "2019-03-01",
      "01.03.2019",
      "Grew revenue from $1,200,000 to $4.5M",
      "Cut latency by 800ms for 20 000 users",
      "Managed 14 analysts across 3 regions",
      "Version 10.4.2.1 rollout",
    ].join("\n");
    const r = redactContacts(text);
    expect(r.phones).toEqual([]);
    expect(r.emails).toEqual([]);
    expect(r.text).toBe(text);
  });

  it("leaves URLs and handles alone", () => {
    const text = "linkedin.com/in/sam-rivera-123456789012 github.com/samr @samr";
    expect(redactContacts(text).text).toBe(text);
  });
});
