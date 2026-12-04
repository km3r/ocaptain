/**
 * Suggest a lineup from who's in (DESIGN §11.3 `suggest_lineup`):
 * 1. Positional slots get the best overall fit: as many filled as possible,
 *    then the lowest total preference rank (first choice 0, plays-anywhere
 *    0.5, second choice 1, …, off-position 99). Exact, not greedy, so a
 *    versatile OH/MB isn't spent on outside when they're the only middle.
 *    A format has at most 7 slots, so a DP over filled-slot sets is instant.
 * 2. The libero, from people who list it.
 * 3. The "anyone" slots (FLEX, rec 6s, hitters), with whoever's left.
 */
import { lineupSlots, type FormatDef, type LineupSystem, type SlotDef } from "./formats";
import type { Attendee } from "./types";

export interface Suggestion {
  /** slotKey → personId. Slots nobody fits are left out. */
  assignments: Record<string, string>;
  /** People who are in but not placed (the bench). */
  bench: string[];
}

/** Lower is better. Plays-anywhere people fit any position, just after first choices. */
const ANYWHERE = 0.5;
const OFF = 99;
function rank(p: Attendee, slot: SlotDef): number {
  if (!slot.position) return 0;
  if (p.positions.length === 0) return ANYWHERE;
  const i = p.positions.indexOf(slot.position);
  return i === -1 ? OFF : i;
}

const byName = (a: Attendee, b: Attendee) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id);

/** Leaving a required slot empty is worse than any placement. */
const EMPTY = 1000;

/**
 * Exact minimum-cost matching of people to slots: DP over people (in name
 * order, so ties resolve the same way every time) and the set of filled slots.
 * Returns [slotIndex, personIndex] pairs.
 */
function bestFit(slots: readonly SlotDef[], people: readonly Attendee[]): [number, number][] {
  type State = { cost: number; picks: [number, number][] };
  let states = new Map<number, State>([[0, { cost: 0, picks: [] }]]);
  people.forEach((person, pi) => {
    const next = new Map(states); // this person sits out
    for (const [mask, st] of states) {
      slots.forEach((slot, si) => {
        if (mask & (1 << si)) return;
        const m = mask | (1 << si);
        const cost = st.cost + rank(person, slot);
        const cur = next.get(m);
        if (!cur || cost < cur.cost) next.set(m, { cost, picks: [...st.picks, [si, pi]] });
      });
    }
    states = next;
  });
  let best: State = { cost: Infinity, picks: [] };
  for (const [mask, st] of states) {
    let filled = 0;
    for (let i = 0; i < slots.length; i++) if (mask & (1 << i)) filled++;
    const total = st.cost + EMPTY * (slots.length - filled);
    if (total < best.cost) best = { cost: total, picks: st.picks };
  }
  return best.picks;
}

export function suggestLineup(
  format: FormatDef,
  attendees: readonly Attendee[],
  system: LineupSystem = "standard",
): Suggestion {
  const slots = lineupSlots(format, system);
  const free = attendees.filter((a) => a.status === "in").sort(byName);
  const assignments: Record<string, string> = {};
  const take = (slot: SlotDef, p: Attendee) => {
    assignments[slot.key] = p.id;
    free.splice(free.indexOf(p), 1);
  };

  // 1. Positional, required slots: minimum-cost assignment.
  const positional = slots.filter((s) => s.position && !s.optional);
  for (const [slotIdx, personIdx] of bestFit(positional, free)) {
    const s = positional[slotIdx];
    const person = free[personIdx];
    if (s && person) assignments[s.key] = person.id;
  }
  const placed = new Set(Object.values(assignments));
  free.splice(0, free.length, ...free.filter((x) => !placed.has(x.id)));

  // 2. Optional positional slots (the libero): only people who list the position.
  for (const s of slots.filter((x) => x.position && x.optional)) {
    const best = free
      .filter((p) => rank(p, s) < OFF && p.positions.length > 0)
      .sort((a, b) => rank(a, s) - rank(b, s))[0];
    if (best) take(s, best);
  }

  // 3. Anyone slots, in serve order.
  for (const s of slots.filter((x) => !x.position)) {
    const next = free[0];
    if (next) take(s, next);
  }

  return { assignments, bench: free.map((p) => p.id) };
}

/**
 * Which system to suggest when the caller doesn't say: single middle when the
 * house rule allows it, the format supports it, and exactly one middle is in.
 */
export function suggestSystem(
  format: FormatDef,
  attendees: readonly Attendee[],
  allowTypewriter: boolean,
): LineupSystem {
  if (!allowTypewriter || !format.typewriter) return "standard";
  const middles = attendees.filter((a) => a.status === "in" && a.positions[0] === "MB").length;
  return middles === 1 ? "typewriter" : "standard";
}
