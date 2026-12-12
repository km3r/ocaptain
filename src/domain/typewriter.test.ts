import { describe, expect, it } from "vitest";
import { computeCoverage } from "./coverage";
import { FORMATS, LIBERO_KEY, liberoReplacesSlot, lineupSlots, rotationCount, zonesForRotation } from "./formats";
import { checkLineup, switchLineupSystem } from "./lineup";
import type { Attendee } from "./types";

const f51 = FORMATS["6s_5-1"];
const tw = (r: number) => zonesForRotation(f51, r, "typewriter");
const zoneOf = (zones: Map<number, string>, key: string) => [...zones].find(([, k]) => k === key)?.[0];
/** Clockwise neighbour: the zone a player moves to on a rotation. */
const CLOCKWISE: Record<number, number> = { 2: 1, 1: 6, 6: 5, 5: 4, 4: 3, 3: 2 };
const FRONT = new Set([2, 3, 4]);

describe("single-middle slots", () => {
  it("keeps one middle and puts the libero in the second middle's spot, with no libero box", () => {
    const slots = lineupSlots(f51, "typewriter");
    expect(slots.map((s) => s.key)).toEqual(["S", "OH1", "MB1", "OPP", "OH2", LIBERO_KEY]);
    expect(slots.find((s) => s.key === "MB1")).toMatchObject({ position: "MB", label: "MB" });
    const libero = slots.find((s) => s.key === LIBERO_KEY);
    expect(libero).toMatchObject({ position: "L" });
    expect(libero?.offRotation).toBeFalsy();
    expect(libero?.optional).toBeFalsy();
  });

  it("6-2 keeps both setters", () => {
    expect(lineupSlots(FORMATS["6s_6-2"], "typewriter").map((s) => s.key)).toEqual([
      "S1",
      "OH1",
      "MB1",
      "S2",
      "OH2",
      LIBERO_KEY,
    ]);
  });

  it("is only offered on 5-1 and 6-2", () => {
    for (const id of ["6s_rec", "4s", "2s", "open"] as const) {
      expect(() => lineupSlots(FORMATS[id], "typewriter")).toThrow();
    }
  });
});

describe("single-middle rotation", () => {
  it("rotation 1: serve order from right back, counter-clockwise", () => {
    expect(Object.fromEntries(tw(0))).toEqual({ 1: "S", 2: "OH1", 3: "MB1", 4: "OPP", 5: "OH2", 6: LIBERO_KEY });
  });

  it("everyone but the middle/libero pair moves one zone clockwise every rotation", () => {
    for (let r = 0; r < 6; r++) {
      for (const key of ["S", "OH1", "OPP", "OH2"]) {
        const from = zoneOf(tw(r), key);
        expect(zoneOf(tw(r + 1), key), `${key} at rotation ${r + 1}`).toBe(from && CLOCKWISE[from]);
      }
    }
  });

  it("the middle stays at the net and the libero in the back row: they trade places", () => {
    for (let r = 0; r < 6; r++) {
      expect(FRONT.has(zoneOf(tw(r), "MB1") ?? 0), `rotation ${r + 1}`).toBe(true);
      expect(FRONT.has(zoneOf(tw(r), LIBERO_KEY) ?? 0), `rotation ${r + 1}`).toBe(false);
    }
    // Rotation 3: the middle would be right back (zone 1), so the libero serves from there instead.
    expect(Object.fromEntries(tw(2))).toEqual({ 1: LIBERO_KEY, 2: "OPP", 3: "OH2", 4: "MB1", 5: "S", 6: "OH1" });
  });

  it("fills all six zones and repeats every 6 rotations", () => {
    expect(rotationCount(f51, "typewriter")).toBe(6);
    for (let r = 0; r < 6; r++) {
      expect([...tw(r).keys()].sort()).toEqual([1, 2, 3, 4, 5, 6]);
      expect(new Set(tw(r).values()).size).toBe(6);
    }
    expect(tw(6)).toEqual(tw(0));
    expect(tw(-1)).toEqual(tw(5));
  });

  it("the libero is on the rotation, so there's no automatic replacement", () => {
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
const planC = { S: "maya", OH1: "jordan", MB1: "sam", OPP: "alex", OH2: "priya", L: "tasha" };

describe("single-middle checks and coverage", () => {
  it("a clean single-middle lineup has no warnings when the house rule allows it", () => {
    expect(checkLineup(f51, planC, people, { system: "typewriter", allowTypewriter: true })).toEqual([]);
  });

  it("warns when the house rule doesn't allow it", () => {
    expect(checkLineup(f51, planC, people, { system: "typewriter" })).toContainEqual({
      kind: "system_not_allowed",
      system: "typewriter",
    });
  });

  it("refuses formats without a single-middle system", () => {
    expect(checkLineup(FORMATS["4s"], {}, people, { system: "typewriter", allowTypewriter: true })).toEqual([
      { kind: "system_unsupported", system: "typewriter" },
    ]);
  });

  it("an empty libero spot is a real gap (it's on the rotation)", () => {
    const w = checkLineup(f51, { ...planC, L: undefined }, people, { system: "typewriter", allowTypewriter: true });
    expect(w).toEqual([{ kind: "empty_slot", slot: LIBERO_KEY, optional: false }]);
  });

  it("coverage needs one middle; the libero spot only counts towards the headcount", () => {
    const cov = computeCoverage(f51, people, "typewriter");
    expect(cov.positions.find((x) => x.position === "MB")).toMatchObject({ need: 1, have: 1, short: false });
    expect(cov.positions.find((x) => x.position === "L")).toMatchObject({ need: 1, have: 1, optional: true });
    expect(cov.short).toBe(false);
    // No libero in, but six players: still covered (anyone can play the libero spot).
    const noLibero = people.filter((x) => x.id !== "tasha");
    expect(computeCoverage(f51, noLibero, "typewriter").short).toBe(false);
    // Five players: a body short.
    expect(computeCoverage(f51, noLibero.slice(1), "typewriter").short).toBe(true);
    // Standard needs a second middle: Diego can cover from his second choice, so it's a warning, not a gap.
    expect(computeCoverage(f51, people, "standard").positions.find((x) => x.position === "MB")).toMatchObject({
      short: false,
      flexOnly: true,
    });
  });

  it("switching systems keeps everyone in their spot; the second middle goes to the bench", () => {
    const std = { S: "maya", MB1: "sam", MB2: "diego", L: "tasha" };
    const toTw = switchLineupSystem(f51, std, "typewriter");
    expect(toTw).toEqual({ S: "maya", MB1: "sam", L: "tasha" });
    expect(switchLineupSystem(f51, toTw, "standard")).toEqual(toTw);
    expect(() => switchLineupSystem(FORMATS["4s"], {}, "typewriter")).toThrow();
  });
});
