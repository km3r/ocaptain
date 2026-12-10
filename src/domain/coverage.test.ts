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
    expect(by("OH")).toMatchObject({ need: 2, have: 3, short: false });
    expect(by("MB")).toMatchObject({ need: 2, have: 1, short: true });
  });

  it("lists later-choice players as flex", () => {
    expect(by("MB").flex).toEqual(["diego"]);
  });

  it("never marks the optional libero short", () => {
    const noLibero = computeCoverage(
      FORMATS["6s_5-1"],
      thursday.filter((x) => x.id !== "tasha"),
    );
    expect(noLibero.positions.find((p) => p.position === "L")).toMatchObject({ have: 0, short: false, optional: true });
  });

  it("flags the event short when any required position is short", () => {
    expect(cov.short).toBe(true);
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
    const cov = computeCoverage(FORMATS["4s"], [a("x", ["OH"]), a("y", []), a("z", ["MB"])]);
    expect(cov.positions[0]).toMatchObject({ position: "S", short: true });
    expect(cov.anySlots).toEqual({ need: 3, have: 3, short: false });
    expect(cov.short).toBe(true);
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
  // Six in, one of them a middle by first choice (Diego plays OH first).
  const oneMiddle: Attendee[] = [
    a("maya", ["S"]),
    a("jordan", ["OH"]),
    a("priya", ["OH"]),
    a("diego", ["OH", "MB"]),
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

  it("formats without the system stay standard", () => {
    expect(coverageFor(FORMATS["6s_rec"], oneMiddle, { allowTypewriter: true }).system).toBe("standard");
  });
});
