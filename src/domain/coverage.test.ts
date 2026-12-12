import { describe, expect, it } from "vitest";
import { computeCoverage, coverageFor } from "./coverage";
import { FORMATS } from "./formats";
import type { Attendee } from "./types";

const a = (id: string, positions: Attendee["positions"], status: Attendee["status"] = "in"): Attendee => ({
  id,
  name: id,
  positions,
  status,
});

// The Thursday league roster from the mockups.
const thursday: Attendee[] = [
  a("maya", ["S"]),
  a("jordan", ["OH", "OPP"]),
  a("priya", ["OH"]),
  a("diego", ["OH", "MB"]),
  a("sam", ["MB"]),
  a("alex", ["OPP", "OH"]),
  a("tasha", ["L", "DS"]),
  a("ren", ["MB"], "maybe"),
  a("ben", ["OH"], "out"),
];

describe("computeCoverage — 5-1", () => {
  const cov = computeCoverage(FORMATS["6s_5-1"], thursday);
  const by = (p: string) => cov.positions.find((x) => x.position === p)!;

  it("counts only 'in' players by first choice", () => {
    expect(cov.inCount).toBe(7);
    expect(by("OH")).toMatchObject({ need: 2, have: 3, filled: 2, short: false, flexOnly: false });
  });

  it("fills a gap from a spare player's later choice: a warning, not short", () => {
    // Three outsides first for two spots: Diego, who lists middle second, covers the second middle.
    expect(by("MB")).toMatchObject({ need: 2, have: 1, filled: 2, short: false, flexOnly: true });
    expect(cov).toMatchObject({ short: false, flexOnly: true, byLineup: false });
  });

  it("lists later-choice players as flex", () => {
    expect(by("MB").flex).toEqual(["diego"]);
  });

  it("doesn't take a later choice that opens another required spot", () => {
    const twoOutsides = thursday.filter((x) => x.id !== "priya");
    const c = computeCoverage(FORMATS["6s_5-1"], twoOutsides);
    expect(c.positions.find((p) => p.position === "MB")).toMatchObject({ have: 1, filled: 1, short: true });
    expect(c.positions.find((p) => p.position === "OH")).toMatchObject({ have: 2, filled: 2, short: false });
    expect(c).toMatchObject({ short: true, flexOnly: false });
  });

  it("moves a first choice along a chain to make room", () => {
    // Kim (setter first, outside second) can only cover outside if Maya keeps setting; Lee covers the middle.
    const c = computeCoverage(FORMATS["6s_5-1"], [
      a("maya", ["S"]),
      a("kim", ["S", "OH"]),
      a("jordan", ["OH"]),
      a("lee", ["OPP", "MB"]),
      a("alex", ["OPP"]),
      a("sam", ["MB"]),
    ]);
    expect(c).toMatchObject({ short: false, flexOnly: true });
  });

  it("someone who lists no positions plays anywhere", () => {
    const c = computeCoverage(FORMATS["6s_5-1"], [...thursday.filter((x) => x.id !== "diego"), a("rio", [])]);
    expect(c.positions.find((p) => p.position === "MB")).toMatchObject({ flex: ["rio"], short: false, flexOnly: true });
  });

  it("never marks the optional libero short", () => {
    const noLibero = computeCoverage(
      FORMATS["6s_5-1"],
      thursday.filter((x) => x.id !== "tasha"),
    );
    expect(noLibero.positions.find((p) => p.position === "L")).toMatchObject({ have: 0, short: false, optional: true });
  });

  it("flags the event short when any required position is short", () => {
    expect(
      computeCoverage(
        FORMATS["6s_5-1"],
        thursday.filter((x) => x.id !== "diego"),
      ).short,
    ).toBe(true);
  });
});

describe("computeCoverage — other formats", () => {
  it("4s: needs a setter plus three of anyone", () => {
    const cov = computeCoverage(FORMATS["4s"], [
      a("s", ["S"]),
      a("x", ["OH"]),
      a("y", []),
      a("z", ["MB"]),
      a("w", ["DS"]),
    ]);
    expect(cov.positions).toHaveLength(1);
    expect(cov.anySlots).toEqual({ need: 3, have: 4, short: false });
    expect(cov.short).toBe(false);
  });

  it("4s without a setter: setter short, extra bodies still fill 'any' slots", () => {
    const cov = computeCoverage(FORMATS["4s"], [a("x", ["OH"]), a("y", ["DS"]), a("z", ["MB"])]);
    expect(cov.positions[0]).toMatchObject({ position: "S", short: true });
    expect(cov.anySlots).toEqual({ need: 3, have: 3, short: false });
    expect(cov.short).toBe(true);
  });

  it("4s: someone who plays anywhere sets, and the 'any' slots count who's left", () => {
    const cov = computeCoverage(FORMATS["4s"], [a("x", ["OH"]), a("y", []), a("z", ["MB"]), a("w", ["DS"])]);
    expect(cov.positions[0]).toMatchObject({ position: "S", short: false, flexOnly: true });
    expect(cov.anySlots).toEqual({ need: 3, have: 3, short: false });
    expect(cov.short).toBe(false);
  });

  it("open gym is headcount only and never short", () => {
    const cov = computeCoverage(FORMATS.open, [a("x", [])]);
    expect(cov).toMatchObject({ inCount: 1, onCourt: 0, positions: [], anySlots: null, short: false });
  });

  it("beach 2s is short with one player", () => {
    expect(computeCoverage(FORMATS["2s"], [a("x", [])]).short).toBe(true);
  });
});

describe("coverageFor — single middle (DESIGN §5.1)", () => {
  // Six in, one of them a middle, nobody to cover the second.
  const oneMiddle: Attendee[] = [
    a("maya", ["S"]),
    a("jordan", ["OH"]),
    a("priya", ["OH"]),
    a("diego", ["OH"]),
    a("sam", ["MB"]),
    a("alex", ["OPP"]),
  ];
  const f = FORMATS["6s_5-1"];

  it("with the rule off, one middle is short a middle", () => {
    const r = coverageFor(f, oneMiddle, { allowTypewriter: false });
    expect(r.system).toBe("standard");
    expect(r.coverage.short).toBe(true);
  });

  it("with the rule on, one middle is covered by a single-middle lineup", () => {
    const r = coverageFor(f, oneMiddle, { allowTypewriter: true });
    expect(r.system).toBe("typewriter");
    expect(r.coverage.short).toBe(false);
  });

  it("keeps the standard system when two middles are in", () => {
    const r = coverageFor(f, [...oneMiddle, a("ren", ["MB"])], { allowTypewriter: true });
    expect(r.system).toBe("standard");
  });

  it("keeps the standard system when single middle doesn't help", () => {
    const r = coverageFor(f, [a("maya", ["S"]), a("sam", ["MB"]), a("ren", ["MB"])], { allowTypewriter: true });
    expect(r.system).toBe("standard");
  });

  it("with the rule on, one middle and a libero make six: covered", () => {
    const withLibero = [...oneMiddle.filter((x) => x.id !== "diego"), a("tasha", ["L"])];
    expect(coverageFor(f, withLibero, { allowTypewriter: false }).coverage.short).toBe(true);
    const r = coverageFor(f, withLibero, { allowTypewriter: true });
    expect(r.system).toBe("typewriter");
    expect(r.coverage.short).toBe(false);
  });

  it("with the rule on, prefers single middle to leaning on a later choice", () => {
    const diegoFlex = oneMiddle.map((x) => (x.id === "diego" ? a("diego", ["OH", "MB"]) : x));
    expect(coverageFor(f, diegoFlex, { allowTypewriter: false }).coverage).toMatchObject({
      short: false,
      flexOnly: true,
    });
    const r = coverageFor(f, diegoFlex, { allowTypewriter: true });
    expect(r.system).toBe("typewriter");
    expect(r.coverage).toMatchObject({ short: false, flexOnly: false });
  });

  it("formats without the system stay standard", () => {
    expect(coverageFor(FORMATS["6s_rec"], oneMiddle, { allowTypewriter: true }).system).toBe("standard");
  });
});

describe("coverageFor — lineups", () => {
  const f = FORMATS["6s_5-1"];
  // Short a middle by preference: only Sam plays it, and nobody lists it later.
  const people: Attendee[] = [
    a("maya", ["S"]),
    a("jordan", ["OH"]),
    a("priya", ["OH"]),
    a("diego", ["OH"]),
    a("sam", ["MB"]),
    a("alex", ["OPP"]),
  ];
  const full = { S: "maya", OH1: "jordan", MB1: "sam", OPP: "alex", OH2: "priya", MB2: "diego" };

  it("a lineup with someone who's in on every spot: nothing short, off position or not", () => {
    expect(coverageFor(f, people, { allowTypewriter: false }).coverage.short).toBe(true);
    const r = coverageFor(f, people, { allowTypewriter: false, lineups: [{ system: "standard", assignments: full }] });
    expect(r.coverage).toMatchObject({ short: false, flexOnly: false, byLineup: true });
    expect(r.coverage.positions.every((p) => !p.short)).toBe(true);
  });

  it("an empty spot, a player who isn't in, or a disallowed system doesn't count", () => {
    const opts = (assignments: Record<string, string | undefined>, system: "standard" | "typewriter" = "standard") => ({
      allowTypewriter: false,
      lineups: [{ system, assignments }],
    });
    expect(coverageFor(f, people, opts({ ...full, MB2: undefined })).coverage.short).toBe(true);
    const diegoOut = people.map((x) => (x.id === "diego" ? { ...x, status: "out" as const } : x));
    expect(coverageFor(f, diegoOut, opts(full)).coverage.short).toBe(true);
    const tw = { S: "maya", OH1: "jordan", MB1: "sam", OPP: "alex", OH2: "priya", L: "diego" };
    expect(coverageFor(f, people, opts(tw, "typewriter")).coverage.short).toBe(true);
    expect(coverageFor(f, people, { ...opts(tw, "typewriter"), allowTypewriter: true }).system).toBe("typewriter");
  });

  it("any full lineup will do, and coverage takes its system", () => {
    const tw = { S: "maya", OH1: "jordan", MB1: "sam", OPP: "alex", OH2: "priya", L: "diego" };
    const r = coverageFor(f, people, {
      allowTypewriter: true,
      lineups: [
        { system: "standard", assignments: { S: "maya" } },
        { system: "typewriter", assignments: tw },
      ],
    });
    expect(r).toMatchObject({ system: "typewriter", coverage: { byLineup: true, short: false } });
  });
});
