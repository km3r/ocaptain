/**
 * Shared RSVP links (ADR 0013): a signed token for one event or series, in
 * the URL. With session.ts, mcp-auth.ts and player.ts, one of the places
 * that decide who is acting and in which crew. A link context is not a
 * person: it can only run commands marked `forLinks`, with at most the read
 * and rsvp scopes, and only for its own event or series.
 *
 * Who someone picked is a per-link cookie (path /r/<token>). It's a
 * convenience, not a credential: the link is an honor system by design.
 */
import "server-only";
import { cookies } from "next/headers";
import { cache } from "react";
import { LINK_SCOPES, type CommandContext } from "@/core/commands";
import { playerLinkSecret, resolveRsvpLink, rsvpLinkPath, type RsvpLinkTarget } from "@/core/player-links";
import { db } from "@/db/client";
import { COOKIES } from "./cookie-names";

export interface LinkSession {
  target: RsvpLinkTarget;
  ctx: CommandContext;
}

/** The event or series behind a link, or null if it's wrong, replaced or turned off. */
export const linkSession = cache(async (token: string): Promise<LinkSession | null> => {
  const target = await resolveRsvpLink(db(), playerLinkSecret(), token);
  if (!target) return null;
  return {
    target,
    ctx: {
      db: db(),
      crewId: target.crewId,
      actor: { kind: "link", link: { kind: target.kind, id: target.id } },
      scopes: LINK_SCOPES,
    },
  };
});

export const DEAD_RSVP_LINK = "This RSVP link doesn't work anymore. Ask your organizer for the new one.";

const cookieOptions = (token: string) => ({
  httpOnly: true,
  sameSite: "lax" as const,
  secure: process.env.NODE_ENV === "production",
  path: rsvpLinkPath(token),
  maxAge: 180 * 86_400,
});

/**
 * The person id picked on this link, if any (the cookie's path keeps it to
 * this link). Commands check it's still an active crew member.
 */
export async function picked(): Promise<string | null> {
  return (await cookies()).get(COOKIES.rsvpAs)?.value ?? null;
}

export async function rememberPick(token: string, personId: string) {
  (await cookies()).set(COOKIES.rsvpAs, personId, cookieOptions(token));
}

export async function forgetPick(token: string) {
  (await cookies()).set(COOKIES.rsvpAs, "", { ...cookieOptions(token), maxAge: 0 });
}
