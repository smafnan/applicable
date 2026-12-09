// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { ApplicationStatus } from "@/lib/types";
import { activeFilter, useStatusFilter } from "./filter";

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

describe("useStatusFilter", () => {
  const render = (initial: Map<ApplicationStatus, number>) =>
    renderHook(({ c }: { c: Map<ApplicationStatus, number> }) => useStatusFilter(c), { initialProps: { c: initial } });

  it("forgets the chosen status once no application has it, so it does not come back by itself later", () => {
    const view = render(counts([["draft", 1], ["applied", 1]]));
    act(() => view.result.current[1]("applied"));
    expect(view.result.current[0]).toBe("applied");
    // The applied one is marked Interview: nothing is Applied any more, so all are shown.
    view.rerender({ c: counts([["draft", 1], ["interview", 1]]) });
    expect(view.result.current[0]).toBe("all");
    // Later the draft is marked Applied in the workspace. The list must not narrow to it by surprise.
    view.rerender({ c: counts([["applied", 1], ["interview", 1]]) });
    expect(view.result.current[0]).toBe("all");
  });

  it("keeps the chosen status while applications have it, and can be changed", () => {
    const view = render(counts([["draft", 2], ["applied", 1]]));
    expect(view.result.current[0]).toBe("all");
    act(() => view.result.current[1]("draft"));
    view.rerender({ c: counts([["draft", 1], ["applied", 2]]) });
    expect(view.result.current[0]).toBe("draft");
    act(() => view.result.current[1]("applied"));
    expect(view.result.current[0]).toBe("applied");
    act(() => view.result.current[1]("all"));
    expect(view.result.current[0]).toBe("all");
  });
});
