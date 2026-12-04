import { describe, expect, it } from "vitest";
import { BASE_TITLE, badgeLabel, faviconHref, faviconSvg, tabTitle } from "../src/lib/tabBadge";

describe("tab badge", () => {
  it("prefixes the title only when something is ready", () => {
    expect(tabTitle(0)).toBe(BASE_TITLE);
    expect(tabTitle(3)).toBe(`(3 ready) ${BASE_TITLE}`);
  });

  it("caps the favicon label at 9+", () => {
    expect(badgeLabel(1)).toBe("1");
    expect(badgeLabel(9)).toBe("9");
    expect(badgeLabel(12)).toBe("9+");
  });

  it("draws a badge only when the count is positive", () => {
    expect(faviconSvg(0)).not.toContain("<text");
    expect(faviconSvg(2)).toContain(">2</text>");
    expect(faviconHref(2).startsWith("data:image/svg+xml,")).toBe(true);
  });
});
