/**
 * How far ahead a player's own games list looks: at /me and on a player link (review 2026-12-10 #5). It starts
 * at 30 days, like the crew's shared link, and "Show further out" steps to 90, then 180.
 */
export const HORIZONS = [30, 90, 180] as const;
export type Horizon = (typeof HORIZONS)[number];
export const DEFAULT_HORIZON: Horizon = 30;

/** The horizon a `?days=` value asks for; anything else is the default. */
export function horizonFrom(value: unknown): Horizon {
  const n = typeof value === "string" ? Number(value) : NaN;
  return HORIZONS.find((h) => h === n) ?? DEFAULT_HORIZON;
}

/** The next step out, or null at the farthest. */
export function furtherThan(h: Horizon): Horizon | null {
  return HORIZONS[HORIZONS.indexOf(h) + 1] ?? null;
}

/** "the next 30 days", "the next 3 months", "the next 6 months". */
export function horizonWords(days: number): string {
  return days > 31 && days % 30 === 0 ? `the next ${days / 30} months` : `the next ${days} days`;
}
