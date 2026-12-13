/**
 * Player links (ADR 0008): a signed token in the URL instead of a session.
 * With session.ts and mcp-auth.ts, one of the three places that decide who
 * is acting and in which crew. A player context can only run commands marked
 * `forPlayers`, with at most the read and rsvp scopes.
 */
import "server-only";
import { cache } from "react";
import { PLAYER_SCOPES, type CommandContext } from "@/core/commands";
import { playerLinkSecret, resolvePlayerLink, type PlayerLinkPerson } from "@/core/player-links";
import { db } from "@/db/client";
import { afterWrite } from "./after-write";

export interface PlayerSession {
  person: PlayerLinkPerson;
  ctx: CommandContext;
}

/** The person behind a link, or null if it's wrong, rotated, revoked or archived. */
export const playerSession = cache(async (token: string): Promise<PlayerSession | null> => {
  const person = await resolvePlayerLink(db(), playerLinkSecret(), token);
  if (!person) return null;
  return {
    person,
    ctx: {
      db: db(),
      crewId: person.crewId,
      actor: { kind: "player", personId: person.id },
      scopes: PLAYER_SCOPES,
      onWrite: afterWrite,
    },
  };
});

export const DEAD_LINK = "This link doesn't work anymore. Ask your organizer for a new one.";
