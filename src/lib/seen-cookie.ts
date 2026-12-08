/**
 * What this device has seen of each crew's activity, for Home's "new changes"
 * banner. Kept in a cookie, per device: per crew, the cursor (activity
 * rowid) of the newest entry seen here, and the ids of changes this device
 * made since, which never count as new. Pure, so the server (which adds this
 * device's writes) and the browser (which marks the log seen) share it.
 *
 * Not secret: it holds ids of the reader's own crews. Tampering only changes
 * the reader's own banner.
 */
export interface SeenEntry {
  /** list_activity cursor of the newest entry seen on this device. */
  c: string;
  /** Activity ids this device wrote after `c`. */
  m: string[];
}
export type Seen = Record<string, SeenEntry>;

/** Enough for a captain of several crews while staying far below the 4 KB cookie limit. */
export const MAX_CREWS = 6;
export const MAX_MINE = 20;
const ID = /^[\w-]{1,64}$/;
const CURSOR = /^\d{1,15}$/;

export function parseSeen(raw: string | undefined): Seen {
  if (!raw) return {};
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    try {
      data = JSON.parse(decodeURIComponent(raw));
    } catch {
      return {};
    }
  }
  if (typeof data !== "object" || data === null || Array.isArray(data)) return {};
  const out: Seen = {};
  for (const [crewId, v] of Object.entries(data).slice(-MAX_CREWS)) {
    if (!ID.test(crewId) || typeof v !== "object" || v === null) continue;
    const { c, m } = v as { c?: unknown; m?: unknown };
    if (typeof c !== "string" || !CURSOR.test(c)) continue;
    const mine = Array.isArray(m) ? m.filter((x): x is string => typeof x === "string" && ID.test(x)) : [];
    out[crewId] = { c, m: mine.slice(-MAX_MINE) };
  }
  return out;
}

/** Everything up to `cursor` is seen; the crew moves to the end, so the oldest crews drop first. */
export function markSeen(seen: Seen, crewId: string, cursor: string): Seen {
  if (!ID.test(crewId) || !CURSOR.test(cursor)) return seen;
  const rest = Object.entries(seen).filter(([id]) => id !== crewId);
  return Object.fromEntries([...rest, [crewId, { c: cursor, m: [] }]].slice(-MAX_CREWS));
}

/**
 * This device made `activityId`. Only recorded once the crew has a cursor:
 * before the first look there is no banner to keep it out of.
 */
export function addMine(seen: Seen, crewId: string, activityId: string): Seen {
  const entry = seen[crewId];
  if (!entry || !ID.test(activityId) || entry.m.includes(activityId)) return seen;
  return { ...seen, [crewId]: { c: entry.c, m: [...entry.m, activityId].slice(-MAX_MINE) } };
}

/** Changes in a list_activity page (entries after the cursor) that this device didn't make. */
export function countNew(entry: SeenEntry, after: readonly { id: string }[]): number {
  const mine = new Set(entry.m);
  return after.filter((e) => !mine.has(e.id)).length;
}

export const SEEN_MAX_AGE = 365 * 24 * 3600;
