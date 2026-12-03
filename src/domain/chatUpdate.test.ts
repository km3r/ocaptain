import { describe, expect, it } from "vitest";
import { buildUpdateText, describeNeeds } from "./chatUpdate";
import { computeCoverage } from "./coverage";
import { FORMATS } from "./formats";
import type { Attendee } from "./types";

const a = (id: string, positions: Attendee["positions"]): Attendee => ({ id, name: id, positions, status: "in" });

describe("buildUpdateText", () => {
  it("builds the Thursday league update from the mockups", () => {
    const people = [
      a("Maya", ["S"]),
      a("Jordan", ["OH"]),
      a("Priya", ["OH"]),
      a("Diego", ["OH", "MB"]),
      a("Sam", ["MB"]),
      a("Alex", ["OPP"]),
      a("Tasha", ["L"]),
    ];
    const text = buildUpdateText({
      when: "Thu 12/3 · 7:00 pm",
      where: "Rec Center Ct 2",
      title: "vs Net Results",
      inNames: people.map((p) => p.name),
      maybeNames: ["Ren", "Chloe"],
      coverage: computeCoverage(FORMATS["6s_5-1"], people),
    });
    expect(text).toBe(
      [
        "Thu 12/3 · 7:00 pm · Rec Center Ct 2 · vs Net Results",
        "IN (7): Maya, Jordan, Priya, Diego, Sam, Alex, Tasha",
        "MAYBE: Ren, Chloe",
        "NEED: 1 MB. Reply here if you can play!",
      ].join("\n"),
    );
  });

  it("includes cost and RSVP link when given, and handles nobody in", () => {
    const text = buildUpdateText({
      when: "Sat 10:00 am",
      title: "Saturday 4s",
      inNames: [],
      costLine: "$12 each",
      rsvpUrl: "https://x/p/abc",
    });
    expect(text).toContain("IN (0): nobody yet");
    expect(text).toContain("$12 each");
    expect(text.endsWith("RSVP: https://x/p/abc")).toBe(true);
  });
});

describe("describeNeeds", () => {
  it("reports headcount for positionless formats", () => {
    expect(describeNeeds(computeCoverage(FORMATS["6s_rec"], [a("x", []), a("y", [])]))).toEqual(["4 more players"]);
  });

  it("is empty when covered", () => {
    expect(describeNeeds(computeCoverage(FORMATS["2s"], [a("x", []), a("y", [])]))).toEqual([]);
  });
});
