import { lineupSlots, supportsSystem, type FormatDef, type LineupSystem, type Position } from "./formats";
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
 * `system`: a single-middle (typewriter) court needs one middle and a
 * libero spot instead of two middles. A libero spot is never short: with no
 * libero in, anyone can play it, so it only counts towards the headcount.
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
    cur.optional = cur.optional && (!!s.optional || s.position === "L");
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

/** Slots nobody is in for yet: required positions, slots anyone can fill, and bodies under the court size. */
function missing(c: Coverage): number {
  const positions = c.positions.reduce((n, p) => n + (p.optional ? 0 : Math.max(0, p.need - p.have)), 0);
  const any = c.anySlots ? Math.max(0, c.anySlots.need - c.anySlots.have) : 0;
  return Math.max(positions + any, c.onCourt - c.inCount);
}

/**
 * Coverage under the single-middle house rule (DESIGN §5.1): with the rule
 * on, both systems are tried and the one leaving fewer slots open is used, so
 * one middle in is covered, not "short 1 MB". This is about who's coming, not
 * about one plan: a lineup's system doesn't change it. Ties keep the standard
 * system.
 */
export function coverageFor(
  format: FormatDef,
  attendees: readonly Attendee[],
  { allowTypewriter }: { allowTypewriter: boolean },
): { coverage: Coverage; system: LineupSystem } {
  const standard = computeCoverage(format, attendees, "standard");
  if (!allowTypewriter || !supportsSystem(format, "typewriter") || !standard.short)
    return { coverage: standard, system: "standard" };
  const single = computeCoverage(format, attendees, "typewriter");
  return missing(single) < missing(standard)
    ? { coverage: single, system: "typewriter" }
    : { coverage: standard, system: "standard" };
}
