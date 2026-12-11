import { describe, expect, it } from "vitest";
import { FORMATS } from "./formats";
import { checkLineup, clearSlot, describeWarning, moveToSlot } from "./lineup";
import { suggestLineup, suggestSystem } from "./suggest";
import type { Attendee } from "./types";

const f51 = FORMATS["6s_5-1"];
const p = (id: string, positions: Attendee["positions"], status: Attendee["status"] = "in"): Attendee => ({
  id,
  name: id[0]?.toUpperCase() + id.slice(1),
  positions,
  status,
});

const thursday: Attendee[] = [
  p("maya", ["S"]),
  p("jordan", ["OH", "OPP"]),
  p("priya", ["OH"]),
  p("diego", ["OH", "MB"]),
  p("sam", ["MB"]),
  p("alex", ["OPP", "OH"]),
  p("tasha", ["L", "DS"]),
  p("ren", ["MB"], "maybe"),
];

describe("suggestLineup", () => {
  it("fills every 5-1 slot from first choices, then moves the versatile OH to middle", () => {
    const { assignments, bench } = suggestLineup(f51, thursday);
    expect(assignments).toEqual({
      S: "maya",
      OPP: "alex",
      MB1: "diego", // second choice MB; Jordan and Priya are first-choice OH
      MB2: "sam",
      OH1: "jordan",
      OH2: "priya",
      L: "tasha",
    });
    expect(bench).toEqual([]);
    // Only the expected, explainable compromise is flagged.
    const warnings = checkLineup(f51, assignments, thursday);
    expect(warnings.map((w) => w.kind)).toEqual(["second_choice"]);
  });

  it("ignores maybes and outs, and leaves slots empty rather than inventing players", () => {
    const few = [p("maya", ["S"]), p("sam", ["MB"]), p("ren", ["MB"], "maybe"), p("zoe", ["OH"], "out")];
    const { assignments } = suggestLineup(f51, few);
    expect(Object.values(assignments).sort()).toEqual(["maya", "sam"]);
  });

  it("puts off-position people in last, and only after everyone who lists the spot", () => {
    const sevenNoSetter = thursday.filter((a) => a.id !== "maya").concat(p("kim", ["DS"]));
    const { assignments } = suggestLineup(f51, sevenNoSetter);
    expect(Object.keys(assignments)).toHaveLength(7);
    // Somebody plays setter off-position; it isn't the libero.
    expect(assignments.S).toBeDefined();
    expect(assignments.L).toBe("tasha");
  });

  it("plays-anywhere people fill a gap before off-position specialists", () => {
    const { assignments } = suggestLineup(FORMATS["4s"], [
      p("ann", ["OH"]),
      p("bo", []),
      p("cy", ["MB"]),
      p("di", ["OH"]),
    ]);
    expect(assignments.S).toBe("bo");
  });

  it("keeps the only middle-capable player at middle instead of spending them at outside", () => {
    const noSam = thursday.filter((a) => a.id !== "sam");
    const { assignments } = suggestLineup(f51, noSam);
    expect(assignments.MB1 === "diego" || assignments.MB2 === "diego").toBe(true);
  });

  it("single middle: one middle, and the libero in the second middle's spot", () => {
    const { assignments } = suggestLineup(f51, thursday, "typewriter");
    expect(assignments.MB1).toBe("sam");
    expect(assignments.L).toBe("tasha");
    expect(assignments.MB2).toBeUndefined();
  });

  it("single middle with no libero in: someone still fills the libero spot", () => {
    const { assignments } = suggestLineup(
      f51,
      thursday.filter((a) => a.id !== "tasha"),
      "typewriter",
    );
    expect(assignments.L).toBeDefined();
  });

  it("rec 6s fills P1..P6 in name order and benches the rest", () => {
    const { assignments, bench } = suggestLineup(FORMATS["6s_rec"], thursday);
    expect(Object.keys(assignments)).toEqual(["P1", "P2", "P3", "P4", "P5", "P6"]);
    expect(bench).toHaveLength(1);
  });

  it("is deterministic", () => {
    expect(suggestLineup(f51, [...thursday].reverse())).toEqual(suggestLineup(f51, thursday));
  });
});

describe("suggestSystem", () => {
  it("suggests single middle only when allowed, supported and exactly one middle is in", () => {
    // Thursday: Sam is the only first-choice middle who's in (Ren is a maybe).
    expect(suggestSystem(f51, thursday, true)).toBe("typewriter");
    expect(suggestSystem(f51, thursday, false)).toBe("standard");
    const renIn = thursday.map((a) => (a.id === "ren" ? { ...a, status: "in" as const } : a));
    expect(suggestSystem(f51, renIn, true)).toBe("standard");
    expect(suggestSystem(FORMATS["6s_rec"], thursday, true)).toBe("standard");
  });
});

describe("moveToSlot / clearSlot", () => {
  const base = { S: "maya", OH1: "jordan", MB1: "sam" };
  it("swaps two people on court", () => {
    expect(moveToSlot(base, "MB1", "jordan")).toEqual({ S: "maya", OH1: "sam", MB1: "jordan" });
  });
  it("benches whoever held the slot when the newcomer came from the bench", () => {
    expect(moveToSlot(base, "MB1", "ren")).toEqual({ S: "maya", OH1: "jordan", MB1: "ren" });
  });
  it("clears a slot", () => {
    expect(clearSlot(base, "OH1")).toEqual({ S: "maya", MB1: "sam" });
  });
});

describe("describeWarning", () => {
  const ctx = { nameOf: (id: string) => thursday.find((a) => a.id === id)?.name, format: f51 };
  it("reads like the mockups, by name, never by category", () => {
    expect(describeWarning({ kind: "not_confirmed", slot: "MB1", personId: "ren", status: "maybe" }, ctx)).toBe(
      "Ren is only a maybe.",
    );
    expect(describeWarning({ kind: "off_position", slot: "S", personId: "sam", position: "S" }, ctx)).toBe(
      "Sam doesn't list setter.",
    );
    expect(describeWarning({ kind: "empty_slot", slot: "L", optional: true }, ctx)).toBe("No libero (optional).");
    expect(describeWarning({ kind: "coed_short", onCourt: 1, min: 2 }, ctx)).toBe(
      "Coed rule: 1 on court, needs at least 2.",
    );
  });
  it("names spots and people that aren't there, and someone in two spots", () => {
    expect(describeWarning({ kind: "unknown_slot", slot: "P7" }, ctx)).toBe("P7 isn't a spot in 6s · 5-1.");
    expect(describeWarning({ kind: "unknown_player", slot: "S", personId: "ghost" }, ctx)).toBe(
      "Someone isn't on the RSVP list for this event.",
    );
    expect(describeWarning({ kind: "duplicate_player", personId: "sam", slots: ["MB1", "OPP"] }, ctx)).toBe(
      "Sam is in more than one spot (MB1, OPP).",
    );
    expect(describeWarning({ kind: "system_unsupported", system: "typewriter" }, { ...ctx, format: FORMATS["6s_rec"] })).toMatch(
      /doesn't support middle typewriting/,
    );
  });

  it("uses the typewriter labels", () => {
    expect(
      describeWarning({ kind: "empty_slot", slot: "MB1", optional: false }, { ...ctx, system: "typewriter" }),
    ).toBe("MB is empty.");
    expect(describeWarning({ kind: "empty_slot", slot: "L", optional: false }, { ...ctx, system: "typewriter" })).toBe(
      "The libero spot is empty.",
    );
  });
});
