import { describe, expect, it } from "vitest";
import { computeCoverage } from "./coverage";
import { FLEX_KEY, FORMATS, liberoReplacesSlot, lineupSlots, rotationCycle, zonesForRotation } from "./formats";
import { checkLineup, switchLineupSystem } from "./lineup";
import type { Attendee } from "./types";

const f51 = FORMATS["6s_5-1"];
const tw = (r: number) => zonesForRotation(f51, r, "typewriter");
const zoneOf = (zones: Map<number, string>, key: string) => [...zones].find(([, k]) => k === key)?.[0];
/** Clockwise neighbour: the zone a player moves to on a normal rotation. */
const CLOCKWISE: Record<number, number> = { 2: 1, 1: 6, 6: 5, 5: 4, 4: 3, 3: 2 };
const FRONT = new Set([2, 3, 4]);

describe("typewriter slots", () => {
  it("locks one middle to the front row and turns the other into FLEX", () => {
    const slots = lineupSlots(f51, "typewriter");
    expect(slots.map((s) => s.key)).toEqual(["S", "OH1", FLEX_KEY, "OPP", "OH2", "MB1", "L"]);
    expect(slots.find((s) => s.key === "MB1")).toMatchObject({ position: "MB", frontRowLock: true });
    expect(slots.find((s) => s.key === FLEX_KEY)?.position).toBeNull();
  });

  it("is only offered on 5-1 and 6-2", () => {
    expect(FORMATS["6s_6-2"].typewriter).toBeDefined();
    for (const id of ["6s_rec", "4s", "2s", "open"] as const) {
      expect(() => lineupSlots(FORMATS[id], "typewriter")).toThrow();
    }
  });
});

describe("typewriter rotation", () => {
  it("rotation 0: middle in zone 4, the rest in serve order around it", () => {
    expect(Object.fromEntries(tw(0))).toEqual({ 1: "S", 2: "OH1", 3: FLEX_KEY, 4: "MB1", 5: "OPP", 6: "OH2" });
  });

  it("matches the rotation table in DESIGN §5.1", () => {
    const row = (r: number) => [1, 2, 3, 4, 5, 6].map((z) => tw(r).get(z));
    expect(row(1)).toEqual(["OH1", FLEX_KEY, "MB1", "OPP", "OH2", "S"]);
    expect(row(2)).toEqual([FLEX_KEY, "MB1", "OPP", "OH2", "S", "OH1"]);
    expect(row(3)).toEqual(["OPP", "OH2", "S", "MB1", "OH1", FLEX_KEY]);
  });

  it("the middle walks 4 → 3 → 2 and carriage-returns to 4", () => {
    expect([0, 1, 2, 3, 4, 5].map((r) => zoneOf(tw(r), "MB1"))).toEqual([4, 3, 2, 4, 3, 2]);
  });

  it("fills all six zones with six different slots, every rotation", () => {
    for (let r = 0; r < 15; r++) {
      const z = tw(r);
      expect([...z.keys()].sort()).toEqual([1, 2, 3, 4, 5, 6]);
      expect(new Set(z.values()).size).toBe(6);
    }
  });

  it("everyone else moves one spot clockwise, except on the carriage return", () => {
    for (let r = 0; r < 15; r++) {
      const carriageReturn = zoneOf(tw(r), "MB1") === 2;
      if (carriageReturn) continue;
      for (const key of ["S", "OH1", FLEX_KEY, "OPP", "OH2"]) {
        const from = zoneOf(tw(r), key);
        expect(zoneOf(tw(r + 1), key), `${key} at rotation ${r}`).toBe(from && CLOCKWISE[from]);
      }
    }
  });

  it("the middle never serves or goes back row; the other five serve in turn", () => {
    const servers = Array.from({ length: 15 }, (_, r) => tw(r).get(1));
    expect(servers.slice(0, 5)).toEqual(["S", "OH1", FLEX_KEY, "OPP", "OH2"]);
    expect(servers).not.toContain("MB1");
    for (let r = 0; r < 15; r++) expect(FRONT.has(zoneOf(tw(r), "MB1") ?? 0)).toBe(true);
  });

  it("repeats every 15 rotations, not sooner", () => {
    expect(rotationCycle(f51, "typewriter")).toBe(15);
    expect(rotationCycle(f51, "standard")).toBe(6);
    expect(tw(15)).toEqual(tw(0));
    expect(tw(-1)).toEqual(tw(14));
    for (let p = 1; p < 15; p++) expect(tw(p)).not.toEqual(tw(0));
  });

  it("standard rotation is unchanged", () => {
    expect(zonesForRotation(f51, 1, "standard")).toEqual(zonesForRotation(f51, 1));
  });

  it("libero has no automatic replacement in typewriter", () => {
    expect(liberoReplacesSlot(f51, 0, "typewriter")).toBeNull();
  });
});

const p = (id: string, positions: Attendee["positions"], status: Attendee["status"] = "in"): Attendee => ({
  id,
  name: id,
  positions,
  status,
});
const people = [
  p("maya", ["S"]),
  p("jordan", ["OH"]),
  p("priya", ["OH"]),
  p("diego", ["OH", "MB"]),
  p("sam", ["MB"]),
  p("alex", ["OPP"]),
  p("tasha", ["L"]),
];
const planC = { S: "maya", OH1: "jordan", FLEX: "diego", OPP: "alex", OH2: "priya", MB1: "sam", L: "tasha" };

describe("typewriter checks and coverage", () => {
  it("a clean single-middle lineup has no warnings when the series allows it", () => {
    expect(checkLineup(f51, planC, people, { system: "typewriter", allowTypewriter: true })).toEqual([]);
  });

  it("warns when the series house rule doesn't allow it", () => {
    expect(checkLineup(f51, planC, people, { system: "typewriter" })).toContainEqual({
      kind: "system_not_allowed",
      system: "typewriter",
    });
  });

  it("refuses formats without a typewriter system", () => {
    expect(checkLineup(FORMATS["4s"], {}, people, { system: "typewriter", allowTypewriter: true })).toEqual([
      { kind: "system_unsupported", system: "typewriter" },
    ]);
  });

  it("FLEX takes anyone without off-position warnings", () => {
    const w = checkLineup(f51, { ...planC, FLEX: "tasha", L: undefined }, people, {
      system: "typewriter",
      allowTypewriter: true,
    });
    expect(w.filter((x) => x.kind === "off_position" || x.kind === "second_choice")).toEqual([]);
  });

  it("coverage needs one middle plus a FLEX body", () => {
    const cov = computeCoverage(f51, people, "typewriter");
    expect(cov.positions.find((x) => x.position === "MB")).toMatchObject({ need: 1, have: 1, short: false });
    expect(cov.anySlots).toEqual({ need: 1, have: 1, short: false });
    expect(computeCoverage(f51, people, "standard").positions.find((x) => x.position === "MB")?.short).toBe(true);
  });

  it("switching systems carries the second-middle player to FLEX and back", () => {
    const std = { S: "maya", MB1: "sam", MB2: "diego" };
    const toTw = switchLineupSystem(f51, std, "typewriter");
    expect(toTw).toEqual({ S: "maya", MB1: "sam", FLEX: "diego" });
    expect(switchLineupSystem(f51, toTw, "standard")).toEqual(std);
    expect(() => switchLineupSystem(FORMATS["4s"], {}, "typewriter")).toThrow();
  });
});
