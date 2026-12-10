/**
 * iCalendar (RFC 5545) for "Add all to my calendar" on a player link.
 * Times go out in UTC, so no time-zone blocks are needed.
 */

export interface IcsEvent {
  uid: string;
  start: Date;
  /** Defaults to two hours after start. */
  end: Date | null;
  title: string;
  location: string | null;
  description: string | null;
  url: string | null;
  cancelled: boolean;
}

const DEFAULT_MS = 2 * 3600_000;

const stamp = (d: Date) =>
  d
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}/, "");

/** Escape a TEXT value: backslash, semicolon, comma and newlines. */
export function icsText(s: string): string {
  return s
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\r\n?|\n/g, "\\n");
}

/** Fold to 75 octets per line, continuation lines start with a space. */
export function foldLine(line: string): string {
  const bytes = new TextEncoder();
  const out: string[] = [];
  let cur = "";
  let size = 0;
  for (const ch of line) {
    const n = bytes.encode(ch).length;
    if (size + n > (out.length ? 74 : 75)) {
      out.push(cur);
      cur = "";
      size = 0;
    }
    cur += ch;
    size += n;
  }
  out.push(cur);
  return out.join("\r\n ");
}

/**
 * Calendar alarms (VALARM): the player's own calendar reminds them, so
 * ocaptain sends nothing (ideation review Q5). One hour before (owner's
 * call). Some apps drop alarms from subscribed feeds; downloaded files keep them.
 */
export const ALARM_MINUTES_BEFORE = 60;

export interface IcsOptions {
  /** Minutes before the start to remind; null leaves alarms out. Default ALARM_MINUTES_BEFORE. */
  alarmMinutes?: number | null;
}

export function buildIcs(
  calName: string,
  events: readonly IcsEvent[],
  now: Date,
  { alarmMinutes = ALARM_MINUTES_BEFORE }: IcsOptions = {},
): string {
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//ocaptain//player link//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    `X-WR-CALNAME:${icsText(calName)}`,
  ];
  for (const e of events) {
    lines.push(
      "BEGIN:VEVENT",
      `UID:${e.uid}`,
      `DTSTAMP:${stamp(now)}`,
      `DTSTART:${stamp(e.start)}`,
      `DTEND:${stamp(e.end ?? new Date(e.start.getTime() + DEFAULT_MS))}`,
      `SUMMARY:${icsText(e.title)}`,
      ...(e.location ? [`LOCATION:${icsText(e.location)}`] : []),
      ...(e.description ? [`DESCRIPTION:${icsText(e.description)}`] : []),
      ...(e.url ? [`URL:${e.url}`] : []),
      `STATUS:${e.cancelled ? "CANCELLED" : "CONFIRMED"}`,
      ...(alarmMinutes !== null && !e.cancelled
        ? [
            "BEGIN:VALARM",
            "ACTION:DISPLAY",
            `DESCRIPTION:${icsText(e.title)}`,
            `TRIGGER:-PT${alarmMinutes}M`,
            "END:VALARM",
          ]
        : []),
      "END:VEVENT",
    );
  }
  lines.push("END:VCALENDAR");
  return lines.map(foldLine).join("\r\n") + "\r\n";
}

/**
 * A Google Calendar "add event" link for one game: title, time and place only
 * (no notes, no names). Opens Google Calendar's own form; nothing is saved
 * until the person taps Save there.
 */
export function googleCalendarUrl(e: Pick<IcsEvent, "start" | "end" | "title" | "location">): string {
  const end = e.end ?? new Date(e.start.getTime() + DEFAULT_MS);
  const q = new URLSearchParams({
    action: "TEMPLATE",
    text: e.title,
    dates: `${stamp(e.start)}/${stamp(end)}`,
    ...(e.location ? { location: e.location } : {}),
  });
  return `https://calendar.google.com/calendar/render?${q.toString()}`;
}

/** A feed URL as webcal://, which Apple Calendar and Outlook open as "subscribe". */
export function webcalUrl(feedUrl: string): string {
  return feedUrl.replace(/^https?:/, "webcal:");
}

/**
 * Google Calendar's "add calendar by URL" for a feed. Android has no webcal:// handler, so a webcal link does
 * nothing there even with Google Calendar installed; this opens Google's own "Add calendar?" prompt instead.
 * Google fetches the feed itself, so it must be public over https (not localhost).
 */
export function googleCalendarSubscribeUrl(feedUrl: string): string {
  return `https://calendar.google.com/calendar/render?${new URLSearchParams({ cid: webcalUrl(feedUrl) }).toString()}`;
}
