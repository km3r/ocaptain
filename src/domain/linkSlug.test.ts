import { describe, expect, it } from "vitest";
import { crewLinkSlug, eventLinkSlug, looksLikeSlug, MAX_SLUG, seriesLinkSlug, slugify } from "./linkSlug";

const TZ = "America/Chicago";

describe("slugify", () => {
  it("makes lowercase words joined by hyphens", () => {
    expect(slugify("Thursday Crew")).toBe("thursday-crew");
    expect(slugify("Coed 6s · Winter")).toBe("coed-6s-winter");
    expect(slugify("Week 4 vs Net Results!")).toBe("week-4-vs-net-results");
  });

  it("drops accents, apostrophes and emoji", () => {
    expect(slugify("Café Señoritas' Pickup 🏐")).toBe("cafe-senoritas-pickup");
    expect(slugify("Bump & Set")).toBe("bump-and-set");
  });

  it("falls back when nothing is left", () => {
    expect(slugify("🏐🦈")).toBe("rsvp");
    expect(slugify("")).toBe("rsvp");
  });

  it("stays short, cutting at a word", () => {
    const s = slugify("The very long name of a league that goes on and on and on forever");
    expect(s.length).toBeLessThanOrEqual(MAX_SLUG);
    expect(s.endsWith("-")).toBe(false);
    expect(slugify("x".repeat(80))).toHaveLength(MAX_SLUG);
  });
});

describe("link slugs", () => {
  it("names an event with its local date", () => {
    // 7 pm in Chicago on Dec 10 is Dec 11 in UTC.
    expect(eventLinkSlug("Week 4 vs Net Results", new Date("2026-12-11T01:00:00Z"), TZ)).toBe(
      "week-4-vs-net-results-dec-10",
    );
    expect(eventLinkSlug("🏐", new Date("2026-12-11T01:00:00Z"), TZ)).toBe("game-dec-10");
  });

  it("keeps the date on a long title", () => {
    const s = eventLinkSlug("A tournament with a name far too long to fit in any link at all", new Date(), TZ);
    expect(s.length).toBeLessThanOrEqual(MAX_SLUG);
    expect(s).toMatch(/-[a-z]{3}-\d{1,2}$/);
  });

  it("tells a series apart from a crew with the same name", () => {
    expect(seriesLinkSlug("Coed 6s Winter", "Thursday Crew")).toBe("coed-6s-winter");
    expect(seriesLinkSlug("Thursday crew", "Thursday Crew")).toBe("thursday-crew-series");
    expect(crewLinkSlug("Thursday Crew")).toBe("thursday-crew");
  });

  it("never looks like a token", () => {
    expect(looksLikeSlug("thursday-crew")).toBe(true);
    expect(looksLikeSlug("AxFM89kKLEe0i3akluQbhQ.5LMccFInA6h5xvJChFpHNA")).toBe(false);
  });
});
