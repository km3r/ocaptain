/**
 * Clashes on one account's timeline across crews (ADR 0017, Part B): two games it's going to whose times
 * overlap. Information, not a warning: /me shows "Also 7:00 pm: Beach 2s" on both.
 */

/** How long a game with no end time is taken to last. */
export const DEFAULT_GAME_MS = 2 * 3_600_000;

export interface TimelineGame {
  /** Unique across crews (an event id is). */
  key: string;
  start: Date;
  end: Date | null;
  /** In, maybe or on the waitlist: they mean to be there. */
  going: boolean;
  cancelled: boolean;
}

const endOf = (g: TimelineGame) => (g.end && g.end > g.start ? g.end : new Date(g.start.getTime() + DEFAULT_GAME_MS));

/** For each game they're going to, the other games they're going to that overlap it, earliest first. */
export function findClashes(games: readonly TimelineGame[]): Map<string, string[]> {
  const live = games.filter((g) => g.going && !g.cancelled).sort((a, z) => a.start.getTime() - z.start.getTime());
  const out = new Map<string, string[]>();
  live.forEach((a, i) => {
    for (const b of live.slice(i + 1)) {
      if (b.start >= endOf(a)) break;
      out.set(a.key, [...(out.get(a.key) ?? []), b.key]);
      out.set(b.key, [...(out.get(b.key) ?? []), a.key]);
    }
  });
  return out;
}
