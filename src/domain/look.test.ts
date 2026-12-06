import { describe, expect, it } from "vitest";
import { CREW_COLORS, CREW_PALETTE, crewLook, parseEmoji, resolveCover } from "./look";

describe("parseEmoji", () => {
  it.each(["🏐", "🦈", "☀️", "👍🏽", "👨‍👩‍👧", "🇺🇸", "1️⃣", "❤️"])("accepts %s", (e) => {
    expect(parseEmoji(e)).toBe(e);
  });

  it("trims", () => {
    expect(parseEmoji("  🏐 ")).toBe("🏐");
  });

  it.each(["", "   ", "a", "ab", "🏐🏐", "🏐 go", "1", "#", "<b>"])("refuses %j", (e) => {
    expect(parseEmoji(e)).toBeNull();
  });
});

describe("resolveCover", () => {
  it("prefers the event, then the series, then the crew", () => {
    expect(resolveCover("☀️", "🦈", "🏐")).toBe("☀️");
    expect(resolveCover(null, "🦈", "🔥")).toBe("🦈");
    expect(resolveCover(null, null, "🔥")).toBe("🔥");
  });

  it("falls back to a volleyball", () => {
    expect(resolveCover(null, undefined, null)).toBe("🏐");
  });
});

describe("crewLook", () => {
  it("fills in defaults", () => {
    expect(crewLook({ emoji: null, color: null })).toEqual({ emoji: "🏐", color: "sand" });
  });

  it("ignores a colour it doesn't know (a newer release's, rolled back)", () => {
    expect(crewLook({ emoji: "🦈", color: "neon" })).toEqual({ emoji: "🦈", color: "sand" });
  });
});

describe("palette", () => {
  // Relative luminance (WCAG 2.x), for the contrast check below.
  const lum = (hex: string) => {
    const [r, g, b] = [1, 3, 5].map((i) => {
      const c = parseInt(hex.slice(i, i + 2), 16) / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    }) as [number, number, number];
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const contrast = (a: string, b: string) => {
    const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x) as [number, number];
    return (hi + 0.05) / (lo + 0.05);
  };

  it.each(CREW_COLORS)("keeps ink and secondary text readable on %s", (c) => {
    const { band, tile } = CREW_PALETTE[c];
    expect(contrast("#15171c", band)).toBeGreaterThanOrEqual(4.5);
    expect(contrast("#15171c", tile)).toBeGreaterThanOrEqual(4.5);
    // --color-ink-2, used for the crew name and times on the band.
    expect(contrast("#4a4f59", band)).toBeGreaterThanOrEqual(4.5);
  });

  it("never reuses a status colour", () => {
    const status = ["#e6edfd", "#ffe4cc", "#fff4ea", "#1d4ed8", "#ea580c"];
    for (const c of CREW_COLORS) {
      expect(status).not.toContain(CREW_PALETTE[c].band);
      expect(status).not.toContain(CREW_PALETTE[c].tile);
    }
  });
});
