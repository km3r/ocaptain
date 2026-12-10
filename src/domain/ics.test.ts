import { describe, expect, it } from "vitest";
import { buildIcs, foldLine, googleCalendarSubscribeUrl, googleCalendarUrl, icsText, webcalUrl } from "./ics";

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

describe("alarms (Q5)", () => {
  it("reminds an hour before by default", () => {
    const ics = buildIcs("c", [game], now);
    expect(ics).toContain("BEGIN:VALARM\r\nACTION:DISPLAY\r\nDESCRIPTION:Saturday 4s\r\nTRIGGER:-PT60M\r\nEND:VALARM");
    // The alarm sits inside its event.
    expect(ics.indexOf("END:VALARM")).toBeLessThan(ics.indexOf("END:VEVENT"));
  });

  it("can leave alarms out, and never alarms for a cancelled game", () => {
    expect(buildIcs("c", [game], now, { alarmMinutes: null })).not.toContain("VALARM");
    expect(buildIcs("c", [{ ...game, cancelled: true }], now)).not.toContain("VALARM");
    expect(buildIcs("c", [game], now, { alarmMinutes: 30 })).toContain("TRIGGER:-PT30M");
  });
});

describe("googleCalendarUrl", () => {
  it("fills Google's add-event form with title, UTC times and place only", () => {
    const u = new URL(googleCalendarUrl(game));
    expect(u.origin + u.pathname).toBe("https://calendar.google.com/calendar/render");
    expect(u.searchParams.get("action")).toBe("TEMPLATE");
    expect(u.searchParams.get("text")).toBe("Saturday 4s");
    expect(u.searchParams.get("dates")).toBe("20261205T160000Z/20261205T180000Z");
    expect(u.searchParams.get("location")).toBe("Westside Sand Dome, 2200 W Lake St");
    expect(u.searchParams.has("details")).toBe(false);
  });
});

describe("googleCalendarSubscribeUrl", () => {
  it("asks Google Calendar to subscribe to the feed, as webcal://", () => {
    const feed = "https://ocaptain.example/cal/abc/games.ics";
    expect(webcalUrl(feed)).toBe("webcal://ocaptain.example/cal/abc/games.ics");
    const u = new URL(googleCalendarSubscribeUrl(feed));
    expect(u.origin + u.pathname).toBe("https://calendar.google.com/calendar/render");
    expect(u.searchParams.get("cid")).toBe("webcal://ocaptain.example/cal/abc/games.ics");
  });
});
