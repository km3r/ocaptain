/**
 * "People you've played with" (ADR 0017, Part D): the accounts one account shared a court with. Only games
 * the account was at, in crews it's in, so it learns of nobody it hasn't already seen on a game. Counts are
 * approximate ("in" stands in for having played) and only order suggestions and state plain facts.
 */

const DAY = 86_400_000;
/** How far back a shared game counts (the owner's call: 2 years). */
export const PLAYED_WITH_WINDOW_MS = 730 * DAY;

/** One game where this account's person and another account's person were both `in`. */
export interface SharedGame {
  eventId: string;
  crewId: string;
  startsAt: Date;
  cancelled: boolean;
  /** The crew lets its games count (crews.playedWithSuggestions). */
  crewCounts: boolean;
  otherUserId: string;
}

export interface PlayedWith {
  userId: string;
  /** Games together in the window. */
  count: number;
  last: Date;
  /** The crews they played together in, most games first. */
  crewIds: string[];
}

export interface PlayedWithRules {
  me: string;
  now: Date;
  /** Accounts hidden from `me`, or that hid `me` (symmetric). */
  hidden: ReadonlySet<string>;
  /** Accounts that turned "let people I've played with find me" off. */
  notFindable: ReadonlySet<string>;
}

export function playedWith(games: readonly SharedGame[], rules: PlayedWithRules): PlayedWith[] {
  const from = rules.now.getTime() - PLAYED_WITH_WINDOW_MS;
  const by = new Map<string, { events: Set<string>; last: Date; crews: Map<string, number> }>();
  for (const g of games) {
    const t = g.startsAt.getTime();
    if (g.cancelled || !g.crewCounts || t > rules.now.getTime() || t < from) continue;
    if (g.otherUserId === rules.me || rules.hidden.has(g.otherUserId) || rules.notFindable.has(g.otherUserId)) continue;
    const e = by.get(g.otherUserId) ?? { events: new Set<string>(), last: g.startsAt, crews: new Map() };
    if (e.events.has(g.eventId)) continue;
    e.events.add(g.eventId);
    if (g.startsAt > e.last) e.last = g.startsAt;
    e.crews.set(g.crewId, (e.crews.get(g.crewId) ?? 0) + 1);
    by.set(g.otherUserId, e);
  }
  return [...by.entries()]
    .map(([userId, e]) => ({
      userId,
      count: e.events.size,
      last: e.last,
      crewIds: [...e.crews.entries()].sort((a, z) => z[1] - a[1]).map(([c]) => c),
    }))
    .sort((a, z) => z.count - a.count || z.last.getTime() - a.last.getTime() || a.userId.localeCompare(z.userId));
}
