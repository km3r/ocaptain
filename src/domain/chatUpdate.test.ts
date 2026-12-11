import { describe, expect, it } from "vitest";
import { buildRecapText, buildUpdateText, buildWhoOwesText, describeNeeds } from "./chatUpdate";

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

  it("names who hasn't answered and says when to answer by (Q7)", () => {
    const text = buildUpdateText({
      when: "Thu 7:00 pm",
      title: "League",
      inNames: ["Maya"],
      maybeNames: ["Ren"],
      noAnswerNames: ["Sam", "Lena"],
      answerBy: "Wed 12/9 · 6:00 pm",
    });
    expect(text.split("\n").slice(1)).toEqual([
      "IN (1): Maya",
      "MAYBE: Ren",
      "No answer yet: Sam, Lena",
      "Maybe or not sure? Let us know by Wed 12/9 · 6:00 pm.",
    ]);
    // Nobody to chase: no deadline line either.
    expect(buildUpdateText({ when: "x", title: "y", inNames: ["Maya"], answerBy: "Wed" })).not.toContain("Let us know");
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

  it("asks for more players when every position is covered but the court isn't full (single middle)", () => {
    // Single middle: one MB, and the second middle's spot takes anyone, so five in is one short.
    const five = [a("s", ["S"]), a("o1", ["OH"]), a("o2", ["OH"]), a("m", ["MB"]), a("x", ["OPP"])];
    const cov = computeCoverage(FORMATS["6s_5-1"], five, "typewriter");
    expect(cov.positions.filter((p) => p.short)).toEqual([]);
    expect(describeNeeds(cov)).toEqual(["1 more player"]);
  });

  it("is empty when covered", () => {
    expect(describeNeeds(computeCoverage(FORMATS["2s"], [a("x", []), a("y", [])]))).toEqual([]);
  });
});

describe("buildWhoOwesText", () => {
  it("lists who owes and how to pay", () => {
    expect(
      buildWhoOwesText({
        title: "Snowball Classic · entry fee",
        when: "Sun 12/6",
        owes: [
          { name: "Diego", amount: "$32" },
          { name: "Lena", amount: "$32" },
        ],
        paidCount: 3,
        shareCount: 5,
        payTo: "Maya · Venmo @maya-sets",
      }),
    ).toBe(
      "Sun 12/6 · Snowball Classic · entry fee\nStill owe: Diego $32, Lena $32\nPay Maya · Venmo @maya-sets\n3 of 5 paid. Thank you!",
    );
  });
  it("says thanks when everyone's paid", () => {
    expect(buildWhoOwesText({ title: "Fee", owes: [], paidCount: 4, shareCount: 4 })).toBe(
      "Fee\nAll paid (4/4). Thanks everyone!",
    );
  });
});

describe("buildRecapText (M9)", () => {
  it("thanks, costs, how to pay, photos and the next game", () => {
    expect(
      buildRecapText({
        played: 10,
        costLines: ["Court rental $120 → $12 each"],
        payTo: "Maya · Venmo @maya",
        payUrl: "https://venmo.com/maya?txn=pay",
        album: { label: "Photos", url: "https://photos.example/a" },
        next: { when: "Thu 12/10 · 7:00 pm · Week 5", rsvpUrl: "https://x/r/abc" },
      }).split("\n"),
    ).toEqual([
      "Good game! 10 played.",
      "Court rental $120 → $12 each",
      "Pay Maya · Venmo @maya",
      "Pay on Venmo: https://venmo.com/maya?txn=pay",
      "Photos: https://photos.example/a",
      "Next: Thu 12/10 · 7:00 pm · Week 5. RSVP: https://x/r/abc",
    ]);
  });

  it("says nothing about paying when nothing costs anything", () => {
    expect(buildRecapText({ played: 4, costLines: [], payTo: "Maya" })).toBe("Good game! 4 played.");
  });
});
