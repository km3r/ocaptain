/**
 * Cookie names for sign-in and the open crew. Production keeps the names it
 * has always had (Better Auth's "better-auth" prefix, "ocaptain_crew"):
 * renaming them would sign everyone out.
 *
 * In development every checkout gets names of its own. Browsers keep cookies
 * per host, not per port, so dev servers from two worktrees on localhost
 * (each with its own database and secret) would overwrite each other's
 * session cookie on every sign-in, and the other server would see a cookie
 * it can't verify: signed out, seemingly at random. The built-in browser of
 * the Claude desktop app shares one profile across sessions, which made
 * this happen whenever two sessions tested the app at once.
 */
import { createHash } from "node:crypto";

export interface CookieNames {
  /** Better Auth's `advanced.cookiePrefix`; undefined keeps its default. */
  authPrefix: string | undefined;
  crew: string;
  /** Who someone picked on a crew's shared RSVP links (ADR 0014): signed, one name per crew, path /r. */
  rsvpPicks: string;
  /** What this device has seen of each crew's activity (src/lib/seen-cookie.ts), for Home's "new changes". */
  seen: string;
}

export function cookieNames(production: boolean, checkout: string): CookieNames {
  if (production)
    return { authPrefix: undefined, crew: "ocaptain_crew", rsvpPicks: "ocaptain_rsvp_picks", seen: "ocaptain_seen" };
  const tag = createHash("sha256").update(checkout).digest("hex").slice(0, 8);
  return {
    authPrefix: `ocaptain-dev-${tag}`,
    crew: `ocaptain_crew_dev_${tag}`,
    rsvpPicks: `ocaptain_rsvp_picks_dev_${tag}`,
    seen: `ocaptain_seen_dev_${tag}`,
  };
}

/** This server's names: per checkout folder in development. */
export const COOKIES = cookieNames(process.env.NODE_ENV === "production", process.cwd());
