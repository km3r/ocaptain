import { rotationSlots, type FormatDef, type Position } from "./formats";
import type { Attendee } from "./types";

/** slotKey → personId */
export type Assignments = Readonly<Record<string, string | undefined>>;

export interface CoedRule {
  /** Category value counted on court, e.g. "F". */
  category: string;
  minOnCourt: number;
}

export type LineupWarning =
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
  coedRule?: CoedRule | null,
): LineupWarning[] {
  const warnings: LineupWarning[] = [];
  const byId = new Map(attendees.map((a) => [a.id, a]));
  const slotDefs = new Map(format.slots.map((s) => [s.key, s]));

  for (const key of Object.keys(assignments)) {
    if (assignments[key] && !slotDefs.has(key)) warnings.push({ kind: "unknown_slot", slot: key });
  }

  const seen = new Map<string, string[]>();
  for (const s of format.slots) {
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
    const onCourt = rotationSlots(format)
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
