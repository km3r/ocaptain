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
  /**
   * Rotation slots in serve order, which is also where they stand in rotation 1: zone 1 (right back),
   * then counter-clockwise 2, 3, 4, 5, 6. Off-rotation slots (the libero box) come last.
   */
  slots: readonly SlotDef[];
  /** Position the libero replaces when that player is in the back row. */
  liberoReplaces?: Position;
  /**
   * Single-middle "typewriter" house rule, if this format supports it: the `libero` slot (the second
   * middle) becomes a libero who rotates with everyone else, and the libero box goes away. The one middle
   * and that libero trade places whenever the rotation takes the middle to the back row. See DESIGN §5.1
   * and ADR 0020.
   */
  typewriter?: { middle: string; libero: string };
}

/** How a lineup rotates. `typewriter` = single middle who stays at the net. */
export const LINEUP_SYSTEMS = ["standard", "typewriter"] as const;
export type LineupSystem = (typeof LINEUP_SYSTEMS)[number];

/** Slot key of the libero (the box in standard lineups, a rotation spot in single-middle ones). */
export const LIBERO_KEY = "L";

export const FORMAT_IDS = ["6s_5-1", "6s_6-2", "6s_rec", "4s", "2s", "open"] as const;
export type FormatId = (typeof FORMAT_IDS)[number];

const slot = (key: string, position: Position | null, extra: Partial<SlotDef> = {}): SlotDef => ({
  key,
  label: key,
  position,
  ...extra,
});

/**
 * Rotation 1 (5-1): setter right back, then counter-clockwise outside, middle, opposite, outside, middle.
 * The opposite sits across from the setter, and the outsides and middles split front/back.
 */
export const FORMATS: Record<FormatId, FormatDef> = {
  "6s_5-1": {
    id: "6s_5-1",
    label: "6s · 5-1",
    onCourt: 6,
    liberoReplaces: "MB",
    typewriter: { middle: "MB1", libero: "MB2" },
    slots: [
      slot("S", "S"),
      slot("OH1", "OH"),
      slot("MB1", "MB"),
      slot("OPP", "OPP"),
      slot("OH2", "OH"),
      slot("MB2", "MB"),
      slot("L", "L", { offRotation: true, optional: true }),
    ],
  },
  "6s_6-2": {
    id: "6s_6-2",
    label: "6s · 6-2",
    onCourt: 6,
    liberoReplaces: "MB",
    typewriter: { middle: "MB1", libero: "MB2" },
    slots: [
      slot("S1", "S"),
      slot("OH1", "OH"),
      slot("MB1", "MB"),
      slot("S2", "S"),
      slot("OH2", "OH"),
      slot("MB2", "MB"),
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

export function supportsSystem(format: FormatDef, system: LineupSystem): boolean {
  return system === "standard" || !!format.typewriter;
}

/**
 * The slots a lineup actually uses. Single middle turns the second middle into a libero who rotates with
 * everyone (no libero box); the one middle is labelled plain "MB".
 */
export function lineupSlots(format: FormatDef, system: LineupSystem = "standard"): SlotDef[] {
  if (system === "standard") return [...format.slots];
  const tw = format.typewriter;
  if (!tw) throw new Error(`${format.id} doesn't support the single-middle system`);
  return format.slots.flatMap((s) => {
    if (s.offRotation) return [];
    if (s.key === tw.middle) return [{ ...s, label: "MB" }];
    if (s.key === tw.libero) return [{ key: LIBERO_KEY, label: LIBERO_KEY, position: "L" as const }];
    return [s];
  });
}

/** Slots that rotate, in serve order (excludes the libero box). */
export function rotationSlots(format: FormatDef, system: LineupSystem = "standard"): SlotDef[] {
  return lineupSlots(format, system).filter((s) => !s.offRotation);
}

/** Rotations before the court repeats: one per player on the rotation. */
export function rotationCount(format: FormatDef, system: LineupSystem = "standard"): number {
  return rotationSlots(format, system).length;
}

const mod = (a: number, n: number) => ((a % n) + n) % n;

/** Front-row zones for 6-person formats. */
const FRONT_ROW_6: ReadonlySet<number> = new Set([2, 3, 4]);
/** Back-row zones for 6-person formats. */
const BACK_ROW_6 = [5, 6, 1] as const;

/**
 * Map court zones (1..n) to slot keys for a rotation index (0-based: index 0 is rotation 1).
 *
 * In rotation 1 the serve order stands in zones 1..n: zone 1 is right back, then counter-clockwise.
 * Each rotation everyone moves one zone clockwise (zone 2 → 1 to serve, 1 → 6, …).
 *
 * Single middle: the middle and the libero stand opposite each other, so one is always front row and one
 * back row. When the rotation brings the middle to the back row, they trade places: the middle stays at
 * the net and the libero never plays front row.
 */
export function zonesForRotation(
  format: FormatDef,
  rotation: number,
  system: LineupSystem = "standard",
): Map<number, string> {
  const order = rotationSlots(format, system);
  const zones = new Map<number, string>();
  const n = order.length;
  if (n === 0) return zones;
  const r = mod(rotation, n);
  order.forEach((s, i) => zones.set(mod(i - r, n) + 1, s.key));
  const tw = format.typewriter;
  if (system === "typewriter" && tw && n === 6) {
    const zoneOf = (key: string) => [...zones].find(([, k]) => k === key)?.[0];
    const mz = zoneOf(tw.middle);
    const lz = zoneOf(LIBERO_KEY);
    if (mz !== undefined && lz !== undefined && !FRONT_ROW_6.has(mz)) {
      zones.set(lz, tw.middle);
      zones.set(mz, LIBERO_KEY);
    }
  }
  return zones;
}

/** The zone the first serve-order slot (the setter, in 5-1 and 6-2) stands in for a rotation index. */
export function firstSlotZone(format: FormatDef, rotation: number, system: LineupSystem = "standard"): number | null {
  const first = rotationSlots(format, system)[0];
  if (!first) return null;
  return [...zonesForRotation(format, rotation, system)].find(([, k]) => k === first.key)?.[0] ?? null;
}

/** Plain names for the six zones. */
export const ZONE_NAMES: Record<number, string> = {
  1: "right back",
  2: "right front",
  3: "middle front",
  4: "left front",
  5: "left back",
  6: "middle back",
};

/**
 * Which slot the libero replaces in this rotation: the back-row slot whose position is `liberoReplaces`.
 * Null when the format has no libero rule, or for single-middle lineups (the libero is on the rotation).
 */
export function liberoReplacesSlot(
  format: FormatDef,
  rotation: number,
  system: LineupSystem = "standard",
): string | null {
  if (system !== "standard" || !format.liberoReplaces || format.onCourt !== 6) return null;
  const zones = zonesForRotation(format, rotation);
  for (const z of BACK_ROW_6) {
    const key = zones.get(z);
    const def = format.slots.find((s) => s.key === key);
    if (def?.position === format.liberoReplaces) return def.key;
  }
  return null;
}
