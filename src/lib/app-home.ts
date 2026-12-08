/**
 * One installable app for everyone (ADR 0016 addendum 2026-12-08). "Add to Home Screen" from any page
 * installs the same "ocaptain" app, which opens /start: a captain lands on their crew's Home, a player with
 * an account on My games, and a player without one on their own link.
 *
 * A Home Screen app on iPhone doesn't share Safari's cookies, so a player without an account can't be
 * recognised from a cookie. Their pages put their link in the manifest's start URL instead
 * (`/manifest.webmanifest?home=/p/<token>`), the same credential already in the page's own URL.
 */

/** A player link or shared RSVP link path, or null: the only places /start sends someone without a session. */
export function appHome(value: string | null | undefined): string | null {
  return value && /^\/(p|r)\/[A-Za-z0-9_-]{16,64}\.[A-Za-z0-9_-]{22}$/.test(value) ? value : null;
}

/** The manifest a page links to: the generic app, starting at this person's link when there's no account. */
export function manifestFor(home?: string): string {
  const h = appHome(home);
  return h ? `/manifest.webmanifest?home=${encodeURIComponent(h)}` : "/manifest.webmanifest";
}

/** Where the installed app starts. */
export function startUrl(home: string | null): string {
  return home ? `/start?home=${encodeURIComponent(home)}` : "/start";
}
