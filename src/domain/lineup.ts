import {
  FLEX_KEY,
  lineupSlots,
  POSITION_LABELS,
  rotationSlots,
  supportsSystem,
  type FormatDef,
  type LineupSystem,
  type Position,
} from "./formats";
import type { Attendee } from "./types";

/** slotKey → personId */
export type Assignments = Readonly<Record<string, string | undefined>>;

export interface CoedRule {
  /** Category value counted on court, e.g. "F". */
  category: string;
  minOnCourt: number;
}

export interface CheckOptions {
  system?: LineupSystem;
  /** House rule (the series', or a one-off event's own): single-middle typewriter allowed. */
  allowTypewriter?: boolean;
  coedRule?: CoedRule | null;
}

export type LineupWarning =
  | { kind: "system_unsupported"; system: LineupSystem }
  | { kind: "system_not_allowed"; system: LineupSystem }
  | { kind: "empty_slot"; slot: string; optional: boolean }
  | { kind: "unknown_slot"; slot: string }
  | { kind: "unknown_player"; slot: string; personId: string }
  | { kind: "duplicate_player"; personId: string; slots: string[] }
  | { kind: "not_confirmed"; slot: string; personId: string; status: Attendee["status"] }
  | { kind: "second_choice"; slot: string; personId: string; position: Position }
  | { kind: "off_position"; slot: string; personId: string; position: Position }
  | { kind: "coed_short"; onCourt: number; min: number };

/**
 * Validate a lineup option. Returns typed warnings; the UI decides wording.
 * Coed checks report only counts, never an individual's category.
 */
export function checkLineup(
  format: FormatDef,
  assignments: Assignments,
  attendees: readonly Attendee[],
  { system = "standard", allowTypewriter = false, coedRule = null }: CheckOptions = {},
): LineupWarning[] {
  if (!supportsSystem(format, system)) return [{ kind: "system_unsupported", system }];
  const warnings: LineupWarning[] = [];
  if (system === "typewriter" && !allowTypewriter) warnings.push({ kind: "system_not_allowed", system });
  const slots = lineupSlots(format, system);
  const byId = new Map(attendees.map((a) => [a.id, a]));
  const slotDefs = new Map(slots.map((s) => [s.key, s]));

  for (const key of Object.keys(assignments)) {
    if (assignments[key] && !slotDefs.has(key)) warnings.push({ kind: "unknown_slot", slot: key });
  }

  const seen = new Map<string, string[]>();
  for (const s of slots) {
    const personId = assignments[s.key];
    if (!personId) {
      warnings.push({ kind: "empty_slot", slot: s.key, optional: !!s.optional });
      continue;
    }
    seen.set(personId, [...(seen.get(personId) ?? []), s.key]);
    const p = byId.get(personId);
    if (!p) {
      warnings.push({ kind: "unknown_player", slot: s.key, personId });
      continue;
    }
    if (p.status !== "in") {
      warnings.push({ kind: "not_confirmed", slot: s.key, personId, status: p.status });
    }
    if (s.position && p.positions.length > 0 && p.positions[0] !== s.position) {
      warnings.push(
        p.positions.includes(s.position)
          ? { kind: "second_choice", slot: s.key, personId, position: s.position }
          : { kind: "off_position", slot: s.key, personId, position: s.position },
      );
    }
  }

  for (const [personId, slots] of seen) {
    if (slots.length > 1) warnings.push({ kind: "duplicate_player", personId, slots });
  }

  if (coedRule) {
    const onCourt = rotationSlots(format, system)
      .map((s) => assignments[s.key])
      .filter((id): id is string => !!id)
      .map((id) => byId.get(id))
      .filter((p) => p?.lineupCategory === coedRule.category).length;
    if (onCourt < coedRule.minOnCourt) {
      warnings.push({ kind: "coed_short", onCourt, min: coedRule.minOnCourt });
    }
  }

  return warnings;
}

/** Place a person in a slot, removing them from any other slot (tap-to-place). */
export function placePlayer(assignments: Assignments, slot: string, personId: string): Record<string, string> {
  const next: Record<string, string> = {};
  for (const [k, v] of Object.entries(assignments)) {
    if (v && v !== personId && k !== slot) next[k] = v;
  }
  next[slot] = personId;
  return next;
}

/**
 * Carry assignments across when a lineup switches system: the person in the
 * format's second-middle slot moves to FLEX (and back). Everyone else keeps
 * their slot.
 */
export function switchLineupSystem(
  format: FormatDef,
  assignments: Assignments,
  to: LineupSystem,
): Record<string, string> {
  const tw = format.typewriter;
  const next: Record<string, string> = {};
  for (const [k, v] of Object.entries(assignments)) if (v) next[k] = v;
  if (!tw) {
    if (to === "typewriter") throw new Error(`${format.id} doesn't support the typewriter system`);
    return next;
  }
  const [from, dest] = to === "typewriter" ? [tw.flex, FLEX_KEY] : [FLEX_KEY, tw.flex];
  const who = next[from];
  delete next[from];
  if (who) next[dest] = who;
  return next;
}

export interface WarningContext {
  /** Display name for a person id (falls back to "Someone"). */
  nameOf: (personId: string) => string | undefined;
  format: FormatDef;
  system?: LineupSystem;
}

const STATUS_WORDS: Record<Attendee["status"], string> = {
  in: "is in",
  maybe: "is only a maybe",
  out: "said they're out",
  invited: "hasn't answered",
  waitlist: "is on the waitlist",
};

/**
 * One plain sentence per warning, shared by the builder and agents. Coed
 * warnings carry counts only (privacy: never who is in which category).
 */
export function describeWarning(w: LineupWarning, { nameOf, format, system = "standard" }: WarningContext): string {
  const who = (id: string) => nameOf(id) ?? "Someone";
  const label = (key: string) =>
    lineupSlots(format, supportsSystem(format, system) ? system : "standard").find((s) => s.key === key)?.label ?? key;
  const pos = (p: Position) => POSITION_LABELS[p].toLowerCase();
  switch (w.kind) {
    case "system_unsupported":
      return `${format.label} doesn't support single-middle lineups.`;
    case "system_not_allowed":
      return "Single middle isn't allowed here. Turn on the house rule (in the series, or on the event if it's a one-off), or switch to standard.";
    case "empty_slot":
      return w.optional
        ? `No ${label(w.slot) === "L" ? "libero" : label(w.slot)} (optional).`
        : `${label(w.slot)} is empty.`;
    case "unknown_slot":
      return `${w.slot} isn't a spot in ${format.label}.`;
    case "unknown_player":
      return `${who(w.personId)} isn't on the RSVP list for this event.`;
    case "duplicate_player":
      return `${who(w.personId)} is in more than one spot (${w.slots.map(label).join(", ")}).`;
    case "not_confirmed":
      return `${who(w.personId)} ${STATUS_WORDS[w.status]}.`;
    case "second_choice":
      return `${who(w.personId)} at ${pos(w.position)} isn't their first choice.`;
    case "off_position":
      return `${who(w.personId)} doesn't list ${pos(w.position)}.`;
    case "coed_short":
      return `Coed rule: ${w.onCourt} on court, needs at least ${w.min}.`;
  }
}

/** True for warnings that are worth a look but don't make a lineup unplayable. */
export const isMinor = (w: LineupWarning) => w.kind === "second_choice" || (w.kind === "empty_slot" && w.optional);

/**
 * Tap-to-place with swaps: put `personId` in `slot`. If they were already in
 * another slot and `slot` was taken, the two trade places; otherwise whoever
 * held `slot` goes to the bench.
 */
export function moveToSlot(assignments: Assignments, slot: string, personId: string): Record<string, string> {
  const from = Object.keys(assignments).find((k) => assignments[k] === personId);
  const displaced = assignments[slot];
  const next = placePlayer(assignments, slot, personId);
  if (from && from !== slot && displaced && displaced !== personId) next[from] = displaced;
  return next;
}

/** Take whoever is in `slot` off the court. */
export function clearSlot(assignments: Assignments, slot: string): Record<string, string> {
  const next: Record<string, string> = {};
  for (const [k, v] of Object.entries(assignments)) if (v && k !== slot) next[k] = v;
  return next;
}
