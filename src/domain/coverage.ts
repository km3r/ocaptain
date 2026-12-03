import { lineupSlots, type FormatDef, type LineupSystem, type Position } from "./formats";
import type { Attendee } from "./types";

export interface PositionCoverage {
  position: Position;
  need: number;
  /** "In" players whose first choice is this position. */
  have: number;
  /** "In" players who list this position as a later choice (informational, may overlap). */
  flex: readonly string[];
  optional: boolean;
  /** Short = fewer first-choice players than needed (optional slots never short). */
  short: boolean;
}

export interface Coverage {
  inCount: number;
  onCourt: number;
  positions: PositionCoverage[];
  /** Slots that take anyone (rec/4s hitters/beach). */
  anySlots: { need: number; have: number; short: boolean } | null;
  /** True when headcount or any required position is short. */
  short: boolean;
}

/**
 * Position coverage for an event: who's "in", grouped by first-choice
 * position, against what the format needs. Deliberately simple and
 * explainable (no optimal matching): organizers read it as a hint.
 *
 * `system` is the primary lineup's system: a typewriter lineup needs one
 * middle plus a FLEX (anyone) instead of two middles.
 */
export function computeCoverage(
  format: FormatDef,
  attendees: readonly Attendee[],
  system: LineupSystem = "standard",
): Coverage {
  const ins = attendees.filter((a) => a.status === "in");

  const needs = new Map<Position, { need: number; optional: boolean }>();
  let anyNeed = 0;
  for (const s of lineupSlots(format, system)) {
    if (s.position === null) {
      anyNeed++;
      continue;
    }
    const cur = needs.get(s.position) ?? { need: 0, optional: true };
    cur.need++;
    cur.optional = cur.optional && !!s.optional;
    needs.set(s.position, cur);
  }

  let specificFilled = 0;
  const positions: PositionCoverage[] = [...needs].map(([position, { need, optional }]) => {
    const have = ins.filter((a) => a.positions[0] === position).length;
    const flex = ins
      .filter((a) => a.positions[0] !== position && a.positions.slice(1).includes(position))
      .map((a) => a.id);
    // Filled optional slots count too: a libero is on the libero slot, not a spare body.
    specificFilled += Math.min(have, need);
    return { position, need, have, flex, optional, short: !optional && have < need };
  });

  let anySlots: Coverage["anySlots"] = null;
  if (anyNeed > 0) {
    const have = Math.max(0, ins.length - specificFilled);
    anySlots = { need: anyNeed, have, short: have < anyNeed };
  }

  const headShort = format.onCourt > 0 && ins.length < format.onCourt;
  const short = headShort || positions.some((p) => p.short) || !!anySlots?.short;
  return { inCount: ins.length, onCourt: format.onCourt, positions, anySlots, short };
}
