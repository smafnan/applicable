// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PRESET_DESIGNS } from "@/lib/design/presets";
import { DEFAULT_SIDEBAR_BLOCKS, type DesignSpec } from "@/lib/design/spec";
import { DesignCustomizer } from "./DesignCustomizer";

afterEach(cleanup);

const classic = PRESET_DESIGNS.find((d) => d.id === "classic")!;
const sage = PRESET_DESIGNS.find((d) => d.id === "sage")!;

describe("DesignCustomizer layout", () => {
  it("gives a design with no sidebar blocks the usual ones when it is switched to a sidebar", async () => {
    const fromSample: DesignSpec = { ...classic, source: "sample", layout: { ...classic.layout, type: "single", sidebarBlocks: [] } };
    const onChange = vi.fn();
    render(<DesignCustomizer design={fromSample} onChange={onChange} />);
    await userEvent.click(screen.getByRole("radio", { name: "Sidebar left" }));
    const next: DesignSpec = onChange.mock.lastCall![0];
    expect(next.layout.type).toBe("sidebar-left");
    expect(next.layout.sidebarBlocks).toEqual([...DEFAULT_SIDEBAR_BLOCKS]);
  });

  it("keeps a design's own sidebar blocks when the side changes", async () => {
    const onChange = vi.fn();
    render(<DesignCustomizer design={sage} onChange={onChange} />);
    await userEvent.click(screen.getByRole("radio", { name: "Sidebar left" }));
    const next: DesignSpec = onChange.mock.lastCall![0];
    expect(next.layout).toEqual({ ...sage.layout, type: "sidebar-left" });
  });
});
