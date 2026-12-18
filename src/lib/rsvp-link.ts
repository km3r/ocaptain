/**
 * Shared RSVP links (ADR 0013, 0014): a signed token for one event, series or
 * crew, in the URL. With session.ts, mcp-auth.ts and player.ts, one of the places
 * that decide who is acting and in which crew. A link context is not a
 * person: it can only run commands marked `forLinks`, with at most the read
 * and rsvp scopes, and only for its own event or series.
 *
 * Who someone picked is remembered per crew in one signed cookie for all of
 * /r (ADR 0014), so every link of that crew opens as them. It's a
 * convenience, not a credential: the links are an honor system by design.
 */
import "server-only";
import { cookies } from "next/headers";
import { cache } from "react";
import { LINK_SCOPES, type CommandContext } from "@/core/commands";
import {
  decodePicks,
  encodePicks,
  playerLinkSecret,
  resolveRsvpLink,
  withPick,
  type RsvpLinkTarget,
} from "@/core/player-links";
import { db } from "@/db/client";
import { afterWrite } from "./after-write";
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
      onWrite: afterWrite,
    },
  };
});

export const DEAD_RSVP_LINK = "This RSVP link doesn't work anymore. Ask your organizer for the new one.";

const cookieOptions = {
  httpOnly: true,
  sameSite: "lax" as const,
  secure: process.env.NODE_ENV === "production",
  path: "/r",
  maxAge: 180 * 86_400,
};

/**
 * The person picked on any of this crew's links on this device, if any (ADR 0014: one pick per crew, so a
 * new week's link opens as "Answering as Sam"). Commands check it's still an active person of the crew.
 */
export async function picked(crewId: string): Promise<string | null> {
  return decodePicks(playerLinkSecret(), (await cookies()).get(COOKIES.rsvpPicks)?.value)[crewId] ?? null;
}

export async function rememberPick(crewId: string, personId: string) {
  const jar = await cookies();
  const picks = decodePicks(playerLinkSecret(), jar.get(COOKIES.rsvpPicks)?.value);
  jar.set(COOKIES.rsvpPicks, encodePicks(playerLinkSecret(), withPick(picks, crewId, personId)), cookieOptions);
}
