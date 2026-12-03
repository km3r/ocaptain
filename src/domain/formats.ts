/**
 * Volleyball formats and positions. Formats are data: add a format here
 * and the lineup builder, coverage and checks pick it up.
 */

export const POSITIONS = ["S", "OH", "MB", "OPP", "L", "DS"] as const;
export type Position = (typeof POSITIONS)[number];

export const POSITION_LABELS: Record<Position, string> = {
  S: "Setter",
  OH: "Outside",
  MB: "Middle",
  OPP: "Opposite",
  L: "Libero",
  DS: "Defensive specialist",
};

export interface SlotDef {
  /** Stable key stored in lineup_slots, e.g. "OH1". */
  key: string;
  /** Short label shown on the court tile. */
  label: string;
  /** Position this slot expects; null = anyone (rec 6s, 4s hitters, beach). */
  position: Position | null;
  /** Libero-style slots sit off the rotation and swap in for a back-row player. */
  offRotation?: boolean;
  /** Optional slots don't count as "short" in coverage when empty. */
  optional?: boolean;
}

export interface FormatDef {
  id: FormatId;
  label: string;
  /** Players on court at once (0 for headcount-only formats). */
  onCourt: number;
  /** Slots in serve order first (rotation order), then off-rotation slots. */
  slots: readonly SlotDef[];
  /** Position the libero replaces when that player is in the back row. */
  liberoReplaces?: Position;
}

export const FORMAT_IDS = ["6s_5-1", "6s_6-2", "6s_rec", "4s", "2s", "open"] as const;
export type FormatId = (typeof FORMAT_IDS)[number];

const slot = (key: string, position: Position | null, extra: Partial<SlotDef> = {}): SlotDef => ({
  key,
  label: key,
  position,
  ...extra,
});

/**
 * 5-1 serve order puts the setter in zone 1 for rotation 1, with the
 * opposite across from the setter and the outsides and middles split
 * front/back.
 */
export const FORMATS: Record<FormatId, FormatDef> = {
  "6s_5-1": {
    id: "6s_5-1",
    label: "6s · 5-1",
    onCourt: 6,
    liberoReplaces: "MB",
    slots: [
      slot("S", "S"),
      slot("OH1", "OH"),
      slot("MB2", "MB"),
      slot("OPP", "OPP"),
      slot("OH2", "OH"),
      slot("MB1", "MB"),
      slot("L", "L", { offRotation: true, optional: true }),
    ],
  },
  "6s_6-2": {
    id: "6s_6-2",
    label: "6s · 6-2",
    onCourt: 6,
    liberoReplaces: "MB",
    slots: [
      slot("S1", "S"),
      slot("OH1", "OH"),
      slot("MB2", "MB"),
      slot("S2", "S"),
      slot("OH2", "OH"),
      slot("MB1", "MB"),
      slot("L", "L", { offRotation: true, optional: true }),
    ],
  },
  "6s_rec": {
    id: "6s_rec",
    label: "6s · rec (no positions)",
    onCourt: 6,
    slots: ["P1", "P2", "P3", "P4", "P5", "P6"].map((k) => slot(k, null)),
  },
  "4s": {
    id: "4s",
    label: "4s",
    onCourt: 4,
    slots: [slot("S", "S"), slot("H1", null), slot("H2", null), slot("H3", null)],
  },
  "2s": {
    id: "2s",
    label: "Beach 2s",
    onCourt: 2,
    slots: [slot("Blocker", null), slot("Defender", null)],
  },
  open: {
    id: "open",
    label: "Open gym / headcount only",
    onCourt: 0,
    slots: [],
  },
};

export function getFormat(id: FormatId): FormatDef {
  return FORMATS[id];
}

/** Slots that rotate, in serve order. */
export function rotationSlots(format: FormatDef): SlotDef[] {
  return format.slots.filter((s) => !s.offRotation);
}

/**
 * Map court zones (1..n) to slot keys for a rotation index (0-based).
 * Players rotate clockwise: whoever is in zone 2 moves to zone 1 to serve.
 * At rotation 0 the first serve-order slot is in zone 1.
 */
export function zonesForRotation(format: FormatDef, rotation: number): Map<number, string> {
  const order = rotationSlots(format);
  const n = order.length;
  const zones = new Map<number, string>();
  if (n === 0) return zones;
  const r = ((rotation % n) + n) % n;
  order.forEach((s, i) => {
    zones.set(((i - r + n) % n) + 1, s.key);
  });
  return zones;
}

/** Back-row zones for 6-person formats. */
const BACK_ROW_6 = [5, 6, 1] as const;

/**
 * Which slot the libero replaces in this rotation: the back-row slot whose
 * position is `liberoReplaces`. Null when the format has no libero rule.
 */
export function liberoReplacesSlot(format: FormatDef, rotation: number): string | null {
  if (!format.liberoReplaces || format.onCourt !== 6) return null;
  const zones = zonesForRotation(format, rotation);
  for (const z of BACK_ROW_6) {
    const key = zones.get(z);
    const def = format.slots.find((s) => s.key === key);
    if (def?.position === format.liberoReplaces) return def.key;
  }
  return null;
}
