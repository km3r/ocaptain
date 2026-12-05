/**
 * Time-zone helpers built on Intl (no dependency). Events are entered in the
 * crew's local time and stored as UTC instants.
 */

const DAY_MS = 86_400_000;

function offsetMs(utcMs: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(new Date(utcMs));
  const get = (t: Intl.DateTimeFormatPartTypes) => Number(parts.find((p) => p.type === t)?.value);
  const asUtc = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second"));
  return asUtc - Math.floor(utcMs / 1000) * 1000;
}

/**
 * Local wall-clock date + time in `timeZone` → UTC Date.
 * Nonexistent times (spring-forward gap) shift forward, as most calendar apps
 * do. Ambiguous times (fall-back overlap) resolve to the earlier instant: the
 * first time the clock shows it. Impossible dates and times (02-30, 24:00) throw.
 */
export function zonedToUtc(date: string, time: string, timeZone: string): Date {
  const dm = date.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const tm = time.match(/^(\d{1,2}):(\d{2})$/);
  if (!dm || !tm) throw new Error(`Invalid local date/time: ${date} ${time}`);
  const [y = 0, mo = 0, d = 0] = dm.slice(1).map(Number);
  const [h = 0, mi = 0] = tm.slice(1).map(Number);
  const wall = Date.UTC(y, mo - 1, d, h, mi);
  // Date.UTC rolls 02-30 over to March and 25:00 to the next day; refuse instead.
  if (new Date(wall).toISOString().slice(0, 10) !== date || h > 23 || mi > 59)
    throw new Error(`Invalid local date/time: ${date} ${time}`);
  // The offsets in force a day either side cover any transition near this wall time.
  const candidates = [...new Set([offsetMs(wall - DAY_MS, timeZone), offsetMs(wall + DAY_MS, timeZone)])].map(
    (o) => wall - o,
  );
  const valid = candidates.filter((c) => c + offsetMs(c, timeZone) === wall);
  return new Date(valid.length ? Math.min(...valid) : Math.max(...candidates));
}

/** UTC instant → "YYYY-MM-DD" in `timeZone`. */
export function localDate(d: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
}

/** UTC instant → "HH:MM" (24h) in `timeZone`, for time inputs. */
export function localTime(d: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(d);
}

/** UTC instant → "Thu 12/3 · 7:00 pm" in `timeZone`: the one display format for event times. */
export function formatWhen(d: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    weekday: "short",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).formatToParts(d);
  const get = (t: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === t)?.value ?? "";
  return `${get("weekday")} ${get("month")}/${get("day")} · ${get("hour")}:${get("minute")} ${get("dayPeriod").toLowerCase()}`;
}
