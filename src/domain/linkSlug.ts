/**
 * Readable names in shared RSVP link URLs (ADR 0018): `/r/thursday-crew/<token>` for the crew,
 * `/r/coed-6s-winter/<token>` for a series, `/r/week-4-vs-net-results-dec-10/<token>` for an event, so people
 * can tell links apart in a chat. Cosmetic only: a link is looked up by its token, so a slug left stale by a
 * rename still works, and so do the old `/r/<token>` links. Pure.
 */

/** Longest slug, in characters (cut at a word boundary). */
export const MAX_SLUG = 48;

/** Used when a name has nothing left to slug (all emoji, say). */
const FALLBACK = "rsvp";

/** Lowercase ASCII words joined by hyphens: accents dropped, emoji and punctuation gone, at most `max` long. */
export function slugify(text: string, max = MAX_SLUG): string {
  const words = text
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/['’]/g, "")
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
  let out = "";
  for (const w of words) {
    const next = out ? `${out}-${w}` : w;
    if (next.length > max) break;
    out = next;
  }
  // A single word longer than the limit: cut it.
  if (!out && words[0]) out = words[0].slice(0, max);
  return out || FALLBACK;
}

/** "dec-10" in the crew's time zone. */
function shortDate(at: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone }).formatToParts(at);
  const month = parts.find((p) => p.type === "month")?.value ?? "";
  const day = parts.find((p) => p.type === "day")?.value ?? "";
  return `${month}-${day}`.toLowerCase();
}

/** An event's link names the game and its date, so this week's link doesn't look like last week's. */
export function eventLinkSlug(title: string, startsAt: Date, timeZone: string): string {
  const date = shortDate(startsAt, timeZone);
  // Room for the date, even when the title is long.
  const name = slugify(title, MAX_SLUG - date.length - 1);
  return `${name === FALLBACK ? "game" : name}-${date}`;
}

/**
 * A series' link is its name. When that reads the same as the crew's name ("Thursday Crew" running a series
 * called "Thursday crew"), it gets "-series", so the two links stay tellable apart.
 */
export function seriesLinkSlug(name: string, crewName: string): string {
  const slug = slugify(name);
  return slug === slugify(crewName) ? `${slugify(name, MAX_SLUG - 7)}-series` : slug;
}

/** The crew's link is the crew's name. */
export const crewLinkSlug = (crewName: string): string => slugify(crewName);

/** Whether a URL segment could be a slug (never a token: tokens have a dot). */
export const looksLikeSlug = (segment: string): boolean => /^[a-z0-9-]{1,64}$/.test(segment);
