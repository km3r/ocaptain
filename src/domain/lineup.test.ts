import { describe, expect, it } from "vitest";
import { firstSlotZone, FORMATS, liberoReplacesSlot, rotationCount, zonesForRotation } from "./formats";
import { checkLineup, placePlayer } from "./lineup";
import type { Attendee } from "./types";

const f51 = FORMATS["6s_5-1"];
const p = (
  id: string,
  positions: Attendee["positions"],
  status: Attendee["status"] = "in",
  lineupCategory: string | null = null,
): Attendee => ({ id, name: id, positions, status, lineupCategory });

const people: Attendee[] = [
  p("maya", ["S"], "in", "F"),
  p("jordan", ["OH", "OPP"]),
  p("priya", ["OH"], "in", "F"),
  p("diego", ["OH", "MB"]),
  p("sam", ["MB"]),
  p("alex", ["OPP", "OH"]),
  p("tasha", ["L", "DS"], "in", "F"),
  p("ren", ["MB"], "maybe"),
];

const planA = { S: "maya", OH1: "jordan", MB1: "sam", OPP: "alex", OH2: "priya", MB2: "diego", L: "tasha" };

describe("zonesForRotation", () => {
  it("each format's serve order starts with the setter (or the first spot) right back", () => {
    expect(firstSlotZone(f51, 0)).toBe(1);
    expect(firstSlotZone(f51, 1)).toBe(6); // rotation 2: setter middle back
    expect(firstSlotZone(f51, 5)).toBe(2); // rotation 6: setter right front
    expect(rotationCount(f51)).toBe(6);
    expect(rotationCount(FORMATS["4s"])).toBe(4);
  });

  it("rotation 1 puts serve order in zones 1..6: right back, then counter-clockwise", () => {
    expect(Object.fromEntries(zonesForRotation(f51, 0))).toEqual({
      1: "S",
      2: "OH1",
      3: "MB1",
      4: "OPP",
      5: "OH2",
      6: "MB2",
    });
  });

  it("rotates clockwise: zone 2 moves to zone 1 to serve", () => {
    expect(zonesForRotation(f51, 1).get(1)).toBe("OH1");
    expect(zonesForRotation(f51, 1).get(6)).toBe("S");
  });

  it("wraps and handles negatives", () => {
    expect(zonesForRotation(f51, 6)).toEqual(zonesForRotation(f51, 0));
    expect(zonesForRotation(f51, -1)).toEqual(zonesForRotation(f51, 5));
  });

  it("libero replaces whichever middle is in the back row", () => {
    expect(liberoReplacesSlot(f51, 0)).toBe("MB2"); // MB2 in zone 6
    expect(liberoReplacesSlot(f51, 3)).toBe("MB1");
    expect(liberoReplacesSlot(FORMATS["4s"], 0)).toBeNull();
  });
});

describe("checkLineup", () => {
  it("flags second-choice positions but nothing else on plan A", () => {
    expect(checkLineup(f51, planA, people)).toEqual([
      { kind: "second_choice", slot: "MB2", personId: "diego", position: "MB" },
    ]);
  });

  it("flags maybes, off-position and empty slots", () => {
    const w = checkLineup(f51, { ...planA, MB2: "ren", OH2: "sam", MB1: undefined, L: undefined }, people);
    expect(w).toContainEqual({ kind: "not_confirmed", slot: "MB2", personId: "ren", status: "maybe" });
    expect(w).toContainEqual({ kind: "off_position", slot: "OH2", personId: "sam", position: "OH" });
    expect(w).toContainEqual({ kind: "empty_slot", slot: "MB1", optional: false });
    expect(w).toContainEqual({ kind: "empty_slot", slot: "L", optional: true });
  });

  it("flags a player in two slots", () => {
    const w = checkLineup(f51, { ...planA, OH2: "jordan" }, people);
    expect(w).toContainEqual({ kind: "duplicate_player", personId: "jordan", slots: ["OH1", "OH2"] });
  });

  it("coed rule counts rotation slots only (not the libero) and reports counts only", () => {
    const rule = { category: "F", minOnCourt: 2 };
    expect(checkLineup(f51, planA, people, { coedRule: rule }).some((x) => x.kind === "coed_short")).toBe(false);
    const w = checkLineup(f51, { ...planA, OH2: "diego", MB2: "ren" }, people, { coedRule: rule });
    expect(w).toContainEqual({ kind: "coed_short", onCourt: 1, min: 2 });
  });

  it("players with no listed positions are never off-position", () => {
    const anyone = [...people, p("newbie", [])];
    expect(checkLineup(f51, { ...planA, OPP: "newbie" }, anyone).some((x) => x.kind === "off_position")).toBe(false);
  });

  it("reports unknown slots and players", () => {
    const w = checkLineup(f51, { ...planA, XX: "maya", OPP: "ghost" }, people);
    expect(w).toContainEqual({ kind: "unknown_slot", slot: "XX" });
    expect(w).toContainEqual({ kind: "unknown_player", slot: "OPP", personId: "ghost" });
  });
});

describe("placePlayer", () => {
  it("moves a player out of their old slot", () => {
    expect(placePlayer({ S: "maya", OH1: "jordan" }, "OH2", "jordan")).toEqual({ S: "maya", OH2: "jordan" });
  });

  it("replaces whoever was in the target slot", () => {
    expect(placePlayer({ S: "maya", OH1: "jordan" }, "S", "chloe")).toEqual({ S: "chloe", OH1: "jordan" });
  });
});
