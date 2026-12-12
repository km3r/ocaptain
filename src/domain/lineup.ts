import {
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
 * Carry assignments across when a lineup switches system. Slot keys mean the same in both systems
 * (the libero is "L" either way), so everyone keeps their spot; whoever is in a spot the new system
 * doesn't have (the second middle, going to single middle) goes to the bench.
 */
export function switchLineupSystem(
  format: FormatDef,
  assignments: Assignments,
  to: LineupSystem,
): Record<string, string> {
  if (!supportsSystem(format, to)) throw new Error(`${format.id} doesn't support the single-middle system`);
  const keys = new Set(lineupSlots(format, to).map((s) => s.key));
  const next: Record<string, string> = {};
  for (const [k, v] of Object.entries(assignments)) if (v && keys.has(k)) next[k] = v;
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
      return `${format.label} doesn't support middle typewriting.`;
    case "system_not_allowed":
      return "Middle typewriting isn't allowed here. Turn it on for the event (Edit, under Format) or uncheck Middle typewrites.";
    case "empty_slot": {
      const name = label(w.slot) === "L" ? "libero" : label(w.slot);
      return w.optional ? `No ${name} (optional).` : `${name === "libero" ? "The libero spot" : name} is empty.`;
    }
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
 * A lineup with someone who's in on every required spot, once each, in a system this game allows: the court
 * is covered, whoever plays where. Position preferences and the coed rule are the lineup's own checks.
 */
export function fillsCourt(warnings: readonly LineupWarning[]): boolean {
  return warnings.every(
    (w) =>
      w.kind === "second_choice" ||
      w.kind === "off_position" ||
      w.kind === "coed_short" ||
      w.kind === "unknown_slot" ||
      (w.kind === "empty_slot" && w.optional),
  );
}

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
