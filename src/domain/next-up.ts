/**
 * Home's week in one time order (DESIGN §6, "Home runs the week"): "Next up" is the first game still to come for this account,
 * whether it runs it (this crew's) or plays in it (another crew's, from My games). Everything after it is one
 * list, by start time, so a game you play tonight never sits under one your crew plays on Tuesday.
 */
import { DEFAULT_GAME_MS } from "./clash";

export interface WeekItem {
  start: Date;
  end: Date | null;
  /** Can be Next up: not cancelled, and not a game they said they can't make. */
  leads: boolean;
}

/** Over: past its end, or two hours after the start when it has none. */
export function gameEnded(g: Pick<WeekItem, "start" | "end">, now: Date): boolean {
  const end = g.end && g.end > g.start ? g.end : new Date(g.start.getTime() + DEFAULT_GAME_MS);
  return end < now;
}

/** The first game that can lead, and every other game not over yet, earliest first (ties keep their order). */
export function nextUp<T extends WeekItem>(items: readonly T[], now: Date): { next: T | null; then: T[] } {
  const live = items
    .map((item, i) => ({ item, i }))
    .filter(({ item }) => !gameEnded(item, now))
    .sort((a, z) => a.item.start.getTime() - z.item.start.getTime() || a.i - z.i)
    .map(({ item }) => item);
  const next = live.find((g) => g.leads) ?? null;
  return { next, then: live.filter((g) => g !== next) };
}
