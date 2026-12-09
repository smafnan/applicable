import { describe, expect, it } from "vitest";
import type { ApplicationStatus } from "@/lib/types";
import { activeFilter } from "./filter";

const counts = (entries: Array<[ApplicationStatus, number]>) => new Map(entries);

describe("dashboard status filter", () => {
  it("falls back to all applications when no application has the chosen status any more", () => {
    // Two applications, "Applied" chosen, then the applied one is deleted: one draft is left.
    expect(activeFilter("applied", counts([["draft", 1]]))).toBe("all");
  });

  it("keeps the chosen status while applications have it", () => {
    expect(activeFilter("applied", counts([["draft", 1], ["applied", 2]]))).toBe("applied");
    expect(activeFilter("all", counts([["draft", 1]]))).toBe("all");
  });
});
