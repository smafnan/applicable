import { describe, expect, it } from "vitest";
import { cn } from "./utils";

describe("cn", () => {
  it("keeps the app's own type utilities when a text colour or size follows", () => {
    expect(cn("text-display text-xl text-ink")).toBe("text-display text-xl text-ink");
    expect(cn("text-data", "text-xs text-ink-soft")).toBe("text-data text-xs text-ink-soft");
    expect(cn("text-eyebrow mb-2 text-ink-faint")).toBe("text-eyebrow mb-2 text-ink-faint");
  });

  it("still lets a later utility of the same kind win", () => {
    expect(cn("text-ink", "text-white")).toBe("text-white");
    expect(cn("text-display", "text-numeral")).toBe("text-numeral");
    expect(cn("px-3", "px-5")).toBe("px-5");
  });
});
