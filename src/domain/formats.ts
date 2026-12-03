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
  /** Typewriter middle: never leaves the front row (4 → 3 → 2 → back to 4). */
  frontRowLock?: boolean;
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
  /**
   * Single-middle "typewriter" house rule, if this format supports it:
   * `middle` becomes the front-row-locked MB, `flex` becomes a FLEX slot
   * (anyone). See docs/DESIGN.md §5 and ADR 0004.
   */
  typewriter?: { middle: string; flex: string };
}

/** How a lineup rotates. `typewriter` = single middle locked to the front row. */
export const LINEUP_SYSTEMS = ["standard", "typewriter"] as const;
export type LineupSystem = (typeof LINEUP_SYSTEMS)[number];

/** Slot key that replaces the second middle in a typewriter lineup. */
export const FLEX_KEY = "FLEX";
/** Front-row zones the typewriter middle walks through, left to right, then back to 4. */
export const TYPEWRITER_PATH = [4, 3, 2] as const;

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
    typewriter: { middle: "MB1", flex: "MB2" },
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
    typewriter: { middle: "MB1", flex: "MB2" },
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

export function supportsSystem(format: FormatDef, system: LineupSystem): boolean {
  return system === "standard" || !!format.typewriter;
}

/**
 * The slots a lineup actually uses. Typewriter turns the format's second
 * middle into FLEX and locks the other middle to the front row.
 */
export function lineupSlots(format: FormatDef, system: LineupSystem = "standard"): SlotDef[] {
  if (system === "standard") return [...format.slots];
  const tw = format.typewriter;
  if (!tw) throw new Error(`${format.id} doesn't support the typewriter system`);
  return format.slots.map((s) => {
    if (s.key === tw.middle) return { ...s, label: "MB", frontRowLock: true };
    if (s.key === tw.flex) return { key: FLEX_KEY, label: FLEX_KEY, position: null };
    return s;
  });
}

/** Slots that rotate, in serve order (excludes the libero). */
export function rotationSlots(format: FormatDef, system: LineupSystem = "standard"): SlotDef[] {
  return lineupSlots(format, system).filter((s) => !s.offRotation);
}

/** Rotations before the court repeats: n for standard, lcm(3, 5) = 15 for typewriter. */
export function rotationCycle(format: FormatDef, system: LineupSystem = "standard"): number {
  const n = rotationSlots(format, system).length;
  return system === "typewriter" ? TYPEWRITER_PATH.length * (n - 1) : n;
}

const mod = (a: number, n: number) => ((a % n) + n) % n;

/**
 * Map court zones (1..n) to slot keys for a rotation index (0-based).
 *
 * Standard: players rotate clockwise (zone 2 moves to zone 1 to serve); at
 * rotation 0 the first serve-order slot is in zone 1.
 *
 * Typewriter: the locked middle walks 4 → 3 → 2 → 4. The other five keep
 * their serve order and fill the remaining zones in zone order 1..6, so
 * each still moves one spot clockwise except on the carriage return, and
 * everyone but the middle serves in turn. Repeats every 15 rotations.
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

  if (system === "standard") {
    const r = mod(rotation, n);
    order.forEach((s, i) => zones.set(mod(i - r, n) + 1, s.key));
    return zones;
  }

  const middle = order.find((s) => s.frontRowLock);
  if (!middle || n !== 6) throw new Error("Typewriter needs a 6-person format with a locked middle");
  const r = mod(rotation, rotationCycle(format, system));
  const middleZone = TYPEWRITER_PATH[r % TYPEWRITER_PATH.length] ?? 4;
  zones.set(middleZone, middle.key);
  const free = [1, 2, 3, 4, 5, 6].filter((z) => z !== middleZone);
  const others = order.filter((s) => s !== middle);
  others.forEach((s, i) => {
    const z = free[mod(i - r, others.length)];
    if (z !== undefined) zones.set(z, s.key);
  });
  return zones;
}

/** Back-row zones for 6-person formats. */
const BACK_ROW_6 = [5, 6, 1] as const;

/**
 * Which slot the libero replaces in this rotation: the back-row slot whose
 * position is `liberoReplaces`. Null when the format has no libero rule, or
 * for typewriter lineups (no middle ever reaches the back row; the libero
 * subs for whoever the captain chooses).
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
