import { describe, expect, it } from "vitest";
import { buildIcs, foldLine, icsText } from "./ics";

const now = new Date("2026-12-02T18:00:00Z");
const game = {
  uid: "ev1@ocaptain",
  start: new Date("2026-12-05T16:00:00Z"),
  end: null,
  title: "Saturday 4s",
  location: "Westside Sand Dome, 2200 W Lake St",
  description: "In; bring knee pads",
  url: "https://chat.whatsapp.com/example",
  cancelled: false,
};

describe("buildIcs", () => {
  it("writes one VEVENT per game, in UTC, with CRLF line ends", () => {
    const ics = buildIcs("Thursday Crew", [game], now);
    expect(ics.startsWith("BEGIN:VCALENDAR\r\n")).toBe(true);
    expect(ics.endsWith("END:VCALENDAR\r\n")).toBe(true);
    expect(ics).toContain("DTSTART:20261205T160000Z");
    expect(ics).toContain("DTEND:20261205T180000Z");
    expect(ics).toContain("LOCATION:Westside Sand Dome\\, 2200 W Lake St");
    expect(ics).toContain("DESCRIPTION:In\\; bring knee pads");
    expect(ics).toContain("STATUS:CONFIRMED");
    expect(ics.split("\r\n").filter((l) => l === "BEGIN:VEVENT")).toHaveLength(1);
  });

  it("marks cancelled games", () => {
    expect(buildIcs("c", [{ ...game, cancelled: true }], now)).toContain("STATUS:CANCELLED");
  });
});

describe("icsText", () => {
  it("escapes the characters iCalendar reserves", () => {
    expect(icsText("a\\b;c,d\ne")).toBe("a\\\\b\\;c\\,d\\ne");
    // A lone CR (old Mac line ending) would end the line for some parsers.
    expect(icsText("a\r\nb\rc")).toBe("a\\nb\\nc");
  });
});

describe("foldLine", () => {
  it("leaves short lines alone and folds long ones at 75 octets", () => {
    expect(foldLine("SUMMARY:short")).toBe("SUMMARY:short");
    const long = `DESCRIPTION:${"é".repeat(60)}`;
    const parts = foldLine(long).split("\r\n");
    expect(parts.length).toBeGreaterThan(1);
    for (const p of parts) expect(new TextEncoder().encode(p).length).toBeLessThanOrEqual(75);
    expect(parts.map((p, i) => (i ? p.slice(1) : p)).join("")).toBe(long);
  });
});
