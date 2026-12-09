// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { cleanup, render } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { PRESET_DESIGNS } from "@/lib/design/presets";
import { SAMPLE_RESUME } from "@/lib/design/sample";
import { DEFAULT_SIDEBAR_BLOCKS, type DesignSpec } from "@/lib/design/spec";
import { specToCssVars } from "@/lib/design/vars";
import { ContactList, contactFit, contactItems } from "./parts";
import { ResumeDocument } from "./ResumeDocument";

const preset = (id: string) => PRESET_DESIGNS.find((d) => d.id === id)!;

/*
 * jsdom does not resolve var() in computed styles, so the tests work out
 * which screen rule sets a property on an element: matching selectors,
 * highest specificity, later rule on a tie. Enough for document.css.
 */
let rules: Array<{ selectors: string[]; style: CSSStyleDeclaration; order: number }> = [];
beforeAll(() => {
  const el = document.createElement("style");
  el.textContent = readFileSync(resolve(process.cwd(), "src/components/document/document.css"), "utf8");
  document.head.appendChild(el);
  rules = [...el.sheet!.cssRules]
    .filter((r): r is CSSStyleRule => "selectorText" in r)
    .map((r, order) => ({ selectors: r.selectorText.split(",").map((s) => s.trim()), style: r.style, order }));
});
afterEach(cleanup);

function specificity(selector: string): number {
  const s = selector.replace(/::[\w-]+/g, " x");
  const ids = (s.match(/#[\w-]+/g) ?? []).length;
  const classes = (s.match(/\.[\w-]+|\[[^\]]*\]|:(?!not\()[\w-]+/g) ?? []).length;
  const types = (s.replace(/\[[^\]]*\]|\.[\w-]+|:[\w-]+(\([^)]*\))?/g, " ").match(/(^|[\s>+~])[a-z][\w-]*/gi) ?? []).length;
  return ids * 10000 + classes * 100 + types;
}

function winning(el: Element, property: string): string | undefined {
  let best: { spec: number; order: number; value: string } | undefined;
  for (const rule of rules) {
    const value = rule.style.getPropertyValue(property);
    if (!value) continue;
    for (const sel of rule.selectors) {
      if (!el.matches(sel)) continue;
      const spec = specificity(sel);
      if (!best || spec > best.spec || (spec === best.spec && rule.order >= best.order)) best = { spec, order: rule.order, value };
    }
  }
  return best?.value.trim();
}

describe("sidebar text colours", () => {
  it("accent company and institution names in the sidebar use the sidebar-safe accent", () => {
    // Technical: companyStyle "accent". Moved to a sidebar whose colour is the accent itself.
    const base = preset("technical");
    const design: DesignSpec = {
      ...base,
      layout: { ...base.layout, type: "sidebar-left", sidebarBlocks: ["contact", "skills", "certifications"] },
      colors: { ...base.colors, accent: "#334155", sidebarBg: "#334155", sidebarText: "#ffffff" },
    };
    const view = render(<ResumeDocument resume={SAMPLE_RESUME} design={design} />);
    const inSide = view.container.querySelector(".cv-side .cv-entry-secondary");
    const inMain = view.container.querySelector(".cv-main .cv-entry-secondary");
    expect(inSide?.textContent).toBe(SAMPLE_RESUME.certifications[0].issuer);
    expect(winning(inSide!, "color")).toBe("var(--cv-side-accent)");
    expect(winning(inMain!, "color")).toBe("var(--cv-accent)");
    // …which is readable on that sidebar.
    expect((specToCssVars(design) as Record<string, string>)["--cv-side-accent"]).toBe("#ffffff");
  });
});

describe("sidebar contents", () => {
  it("fills a sidebar that has no blocks set (a one-column sample switched to a sidebar) with the usual blocks", () => {
    const base = preset("classic");
    const design: DesignSpec = { ...base, source: "sample", layout: { ...base.layout, type: "sidebar-right", sidebarBlocks: [] } };
    const view = render(<ResumeDocument resume={SAMPLE_RESUME} design={design} />);
    const side = view.container.querySelector(".cv-side");
    expect(side).not.toBeNull();
    expect(side!.querySelector(".cv-sec-contact")).not.toBeNull();
    expect(side!.querySelector(".cv-sec-skills")).not.toBeNull();
    // Contact moved out of the header, as for any sidebar design.
    expect(view.container.querySelector(".cv-header .cv-contact")).toBeNull();
    expect([...DEFAULT_SIDEBAR_BLOCKS]).toEqual(["contact", "skills", "languages", "certifications"]);
  });

  it("keeps a design's own sidebar blocks", () => {
    const view = render(<ResumeDocument resume={SAMPLE_RESUME} design={preset("sage")} />);
    expect(view.container.querySelector(".cv-side .cv-sec-education")).not.toBeNull();
    expect(view.container.querySelector(".cv-main .cv-sec-education")).toBeNull();
  });
});

describe("contact items in a narrow sidebar", () => {
  it("sets a slightly long item a little smaller on one line", () => {
    expect(contactFit("maya.okonkwo@example.com", 20)).toEqual({ fontSize: "0.833em", whiteSpace: "nowrap" });
  });

  it("lets an item too long even at the smallest size wrap inside the sidebar instead of running off it", () => {
    const fit = contactFit("linkedin.com/in/alexandra-konstantinopoulou-4b2a1b123", 23);
    expect(fit).toEqual({ fontSize: "0.72em" });
    const contact = { ...SAMPLE_RESUME.contact, links: [{ label: "LinkedIn", url: "linkedin.com/in/alexandra-konstantinopoulou-4b2a1b123" }] };
    const view = render(<ContactList contact={contact} icons fitChars={23} />);
    const item = [...view.container.querySelectorAll<HTMLElement>(".cv-contact-item")].find((li) => li.textContent?.includes("konstantinopoulou"))!;
    expect(item.style.whiteSpace).toBe("");
    expect(item.style.fontSize).toBe("0.72em");
  });

  it("leaves short items and items with spaces alone", () => {
    expect(contactFit("London, UK", 20)).toBeUndefined();
    expect(contactFit("Flat 4, 12 Long Street Name, London", 20)).toBeUndefined();
    expect(contactFit("maya.okonkwo@example.com", undefined)).toBeUndefined();
  });
});

describe("contact links", () => {
  it("links web addresses and email, and leaves anything else as plain text", () => {
    const items = contactItems({
      ...SAMPLE_RESUME.contact,
      email: "maya@example.com",
      links: [
        { label: "LinkedIn", url: "linkedin.com/in/maya" },
        { label: "Site", url: "https://maya.dev/work" },
        { label: "Portfolio", url: "Jane Doe Portfolio" },
        { label: "Bad", url: "javascript:alert(1)" },
        { label: "Spaces", url: "https://my portfolio site" },
      ],
    });
    const href = (text: string) => items.find((i) => i.text === text)?.href;
    expect(href("maya@example.com")).toBe("mailto:maya@example.com");
    expect(href("linkedin.com/in/maya")).toBe("https://linkedin.com/in/maya");
    expect(href("maya.dev/work")).toBe("https://maya.dev/work");
    expect(href("Jane Doe Portfolio")).toBeUndefined();
    expect(href("javascript:alert(1)")).toBeUndefined();
    expect(href("my portfolio site")).toBeUndefined();
  });
});
