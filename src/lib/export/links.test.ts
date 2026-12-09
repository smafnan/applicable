import { describe, expect, it } from "vitest";
import { linkHref } from "./links";

describe("linkHref", () => {
  it("keeps real web and email addresses", () => {
    expect(linkHref("https://maya.dev/work?x=1#top")).toBe("https://maya.dev/work?x=1#top");
    expect(linkHref("  http://example.com  ")).toBe("http://example.com");
    expect(linkHref("mailto:maya.okonkwo@example.com")).toBe("mailto:maya.okonkwo@example.com");
  });

  it("adds https:// to an address written without it", () => {
    expect(linkHref("linkedin.com/in/maya-okonkwo")).toBe("https://linkedin.com/in/maya-okonkwo");
    expect(linkHref("www.github.com/maya")).toBe("https://www.github.com/maya");
    expect(linkHref("maya.co.uk")).toBe("https://maya.co.uk");
  });

  it("returns nothing for text that is not an address", () => {
    for (const text of [
      "",
      "Jane Doe Portfolio",
      "Internal tool (not public)",
      "https://Jane Doe Portfolio",
      "https://",
      "https://localhost",
      "portfolio",
      "maya@example.com",
      "mailto:Maya Okonkwo",
      "mailto:",
      "javascript:alert(1)",
      "data:text/html,hi",
      "tel:+44 20 7946 0321",
      "ftp://example.com/file",
      "localhost:3000",
    ]) {
      expect(linkHref(text), text).toBeUndefined();
    }
  });
});
