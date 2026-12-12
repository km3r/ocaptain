import { lineupSlots, supportsSystem, type FormatDef, type LineupSystem, type Position } from "./formats";
import { checkLineup, fillsCourt, type Assignments } from "./lineup";
import type { Attendee } from "./types";

export interface PositionCoverage {
  position: Position;
  need: number;
  /** "In" players whose first choice is this position. */
  have: number;
  /**
   * Spots filled once later choices count: first choices, then players who list this position later (or
   * play anywhere) and aren't needed elsewhere. At most `need`.
   */
  filled: number;
  /** "In" players who list this position as a later choice, or list none (play anywhere). May overlap. */
  flex: readonly string[];
  optional: boolean;
  /** Short = spots nobody in can fill, even from a later choice (optional slots never short). */
  short: boolean;
  /** Not short, but only because someone plays it as a later choice: worth a look, not a problem. */
  flexOnly: boolean;
}

export interface Coverage {
  inCount: number;
  onCourt: number;
  positions: PositionCoverage[];
  /** Slots that take anyone (rec/4s hitters/beach). */
  anySlots: { need: number; have: number; short: boolean } | null;
  /** True when headcount or any required position is short. */
  short: boolean;
  /** Not short, but some required position leans on later choices (a warning, not a gap). */
  flexOnly: boolean;
  /** A lineup puts someone who's in on every spot, so nothing is short whatever the preferences say. */
  byLineup: boolean;
}

/** Can this player take a spot for `position` (null = anyone)? An empty list plays anywhere. */
const canPlay = (a: Attendee, position: Position | null) =>
  position === null || a.positions.length === 0 || a.positions.includes(position);

/**
 * Position coverage for an event: who's "in", grouped by first-choice position, against what the format
 * needs. First choices fill their own spots; then the required spots still open go to players who list
 * them later (or play anywhere) and can be spared without opening another required spot (an exact
 * assignment, small enough to search). A spot filled that way is `flexOnly`, a warning; a spot nobody can
 * fill is `short`.
 *
 * `system`: a single-middle (typewriter) court needs one middle and a libero spot instead of two middles. A
 * libero spot is never short: with no libero in, anyone can play it, so it only counts towards the
 * headcount.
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

  // Required positional spots, filled by an augmenting-path matching (a filled spot never empties again).
  // First choices go in first, so later choices only cover what first choices leave open.
  const spots = [...needs].flatMap(([position, { need, optional }]) =>
    optional ? [] : Array.from({ length: need }, () => position),
  );
  const holder: (number | undefined)[] = spots.map(() => undefined);
  const spotOf = new Map<number, number>();
  const take = (spot: number, player: number) => {
    holder[spot] = player;
    spotOf.set(player, spot);
  };
  spots.forEach((position, spot) => {
    const first = ins.findIndex((a, i) => !spotOf.has(i) && a.positions[0] === position);
    if (first >= 0) take(spot, first);
  });
  const augment = (spot: number, seen: Set<number>): boolean => {
    for (let i = 0; i < ins.length; i++) {
      const player = ins[i];
      if (!player || seen.has(i) || !canPlay(player, spots[spot] ?? null)) continue;
      seen.add(i);
      const from = spotOf.get(i);
      if (from === undefined || augment(from, seen)) {
        take(spot, i);
        return true;
      }
    }
    return false;
  };
  spots.forEach((_, spot) => {
    if (holder[spot] === undefined) augment(spot, new Set());
  });

  let optionalFilled = 0;
  const positions: PositionCoverage[] = [...needs].map(([position, { need, optional }]) => {
    const firsts = ins.filter((a) => a.positions[0] === position);
    const have = firsts.length;
    const flex = ins.filter((a) => a.positions[0] !== position && canPlay(a, position)).map((a) => a.id);
    let filled: number;
    if (optional) {
      // A libero is on the libero slot, not a spare body (unless the matching needed them elsewhere).
      filled = Math.min(need, firsts.filter((a) => !spotOf.has(ins.indexOf(a))).length);
      optionalFilled += filled;
    } else {
      filled = spots.filter((p, spot) => p === position && holder[spot] !== undefined).length;
    }
    const short = !optional && filled < need;
    return { position, need, have, filled, flex, optional, short, flexOnly: !optional && !short && have < need };
  });

  let anySlots: Coverage["anySlots"] = null;
  if (anyNeed > 0) {
    const have = Math.max(0, ins.length - spotOf.size - optionalFilled);
    anySlots = { need: anyNeed, have, short: have < anyNeed };
  }

  const headShort = format.onCourt > 0 && ins.length < format.onCourt;
  const short = headShort || positions.some((p) => p.short) || !!anySlots?.short;
  const flexOnly = !short && positions.some((p) => p.flexOnly);
  return { inCount: ins.length, onCourt: format.onCourt, positions, anySlots, short, flexOnly, byLineup: false };
}

/** Slots nobody is in for yet: required positions, slots anyone can fill, and bodies under the court size. */
function missing(c: Coverage): number {
  const positions = c.positions.reduce((n, p) => n + (p.optional ? 0 : p.need - p.filled), 0);
  const any = c.anySlots ? Math.max(0, c.anySlots.need - c.anySlots.have) : 0;
  return Math.max(positions + any, c.onCourt - c.inCount);
}

/** Required spots filled from a later choice. */
const leaning = (c: Coverage) =>
  c.positions.reduce((n, p) => n + (p.optional ? 0 : Math.max(0, p.filled - Math.min(p.have, p.need))), 0);

/** A lineup option as coverage needs it. */
export interface LineupPlan {
  system: LineupSystem;
  assignments: Assignments;
}

/** Nothing short: a lineup already has someone who's in on every spot. */
function coveredByLineup(c: Coverage): Coverage {
  return {
    ...c,
    positions: c.positions.map((p) => ({ ...p, short: false, flexOnly: false })),
    anySlots: c.anySlots && { ...c.anySlots, short: false },
    short: false,
    flexOnly: false,
    byLineup: true,
  };
}

/**
 * Coverage for an event. A lineup that puts someone who's in on every spot settles it: nothing is short,
 * whatever the preferences say (the lineup's own checks flag anyone off position).
 *
 * Otherwise, under the single-middle house rule (DESIGN §5.1), both systems are tried and the one leaving
 * fewer slots open is used, then the one leaning less on later choices, so one middle in is covered, not
 * "short 1 MB". Ties keep the standard system.
 */
export function coverageFor(
  format: FormatDef,
  attendees: readonly Attendee[],
  { allowTypewriter, lineups = [] }: { allowTypewriter: boolean; lineups?: readonly LineupPlan[] },
): { coverage: Coverage; system: LineupSystem } {
  const full = lineups.find((l) =>
    fillsCourt(checkLineup(format, l.assignments, attendees, { system: l.system, allowTypewriter })),
  );
  if (full) return { coverage: coveredByLineup(computeCoverage(format, attendees, full.system)), system: full.system };

  const standard = computeCoverage(format, attendees, "standard");
  if (!allowTypewriter || !supportsSystem(format, "typewriter") || !(standard.short || standard.flexOnly))
    return { coverage: standard, system: "standard" };
  const single = computeCoverage(format, attendees, "typewriter");
  const better =
    missing(single) < missing(standard) ||
    (missing(single) === missing(standard) && leaning(single) < leaning(standard));
  return better ? { coverage: single, system: "typewriter" } : { coverage: standard, system: "standard" };
}
