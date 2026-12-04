/**
 * Calendar-date helpers for generating league schedules. Works on plain
 * "YYYY-MM-DD" dates (no times or zones); the caller combines a date with
 * the series' local start time and the crew's time zone.
 */

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function parseIsoDate(d: string): number {
  const m = d.match(ISO_DATE);
  if (!m) throw new Error(`Invalid date: ${d}`);
  const t = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  if (toIsoDate(t) !== d) throw new Error(`Invalid date: ${d}`);
  return t;
}

/** "YYYY-MM-DD" that names a real calendar day (no 02-30, no month 13). */
export function isRealDate(d: string): boolean {
  const m = d.match(ISO_DATE);
  return !!m && toIsoDate(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))) === d;
}

export function toIsoDate(t: number): string {
  return new Date(t).toISOString().slice(0, 10);
}

const DAY = 86_400_000;

/**
 * Weekly occurrences starting on `start`. Skipped dates (holidays, gym
 * closed) are passed over. By default a skip extends the season, so you
 * still get `count` events, which is how league seasons work.
 */
export function weeklyDates(
  start: string,
  count: number,
  skip: readonly string[] = [],
  { extendOnSkip = true }: { extendOnSkip?: boolean } = {},
): string[] {
  if (!Number.isInteger(count) || count < 0 || count > 104) throw new Error("count must be 0–104");
  const skipSet = new Set(skip.map((s) => toIsoDate(parseIsoDate(s))));
  const first = parseIsoDate(start);
  // Each skip can push the season out by at most one week.
  const weeksToScan = extendOnSkip ? count + skipSet.size : count;
  const out: string[] = [];
  for (let w = 0; w < weeksToScan && out.length < count; w++) {
    const d = toIsoDate(first + w * 7 * DAY);
    if (!skipSet.has(d)) out.push(d);
  }
  return out;
}
