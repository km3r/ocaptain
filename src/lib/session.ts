/**
 * The data access layer for pages and server actions: who is signed in,
 * which crew they're working in, and the CommandContext to run commands with.
 * Every server action calls requireCrew() itself (Next docs: actions are
 * reachable by direct POST, so they must authorize on their own).
 */
import "server-only";
import { cookies, headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { cache } from "react";
import { crewHolding, listMemberships, listMyPlayers, type Membership, type MyPlayer } from "@/core/account";
import type { AccountContext } from "@/core/account-commands";
import { ALL_SCOPES, PLAYER_SCOPES, type CommandContext } from "@/core/commands";
import { db } from "@/db/client";
import { afterWrite } from "./after-write";
import { auth } from "./auth";
import { COOKIES } from "./cookie-names";
import { crewForRecord, currentCrew, stampedCrew } from "./crew-choice";
import { crewStamp } from "./forms";

/** Which crew opens; per checkout in development (cookie-names.ts). */
export const CREW_COOKIE = COOKIES.crew;

/**
 * Remember which crew to open. Only the crew switcher, starting a crew and
 * joining one call this (ADR 0012): opening a record or saving a form in
 * another crew never changes the current crew. Server functions only
 * (cookies can't be set while rendering). Kept for 400 days (the most
 * browsers allow) so a closed browser doesn't fall back to the first crew.
 */
export async function rememberCrew(crewId: string) {
  (await cookies()).set(CREW_COOKIE, crewId, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 400 * 86_400,
  });
}

export interface SessionUser {
  id: string;
  name: string;
  email: string;
}

export const getSessionUser = cache(async (): Promise<SessionUser | null> => {
  const s = await auth.api.getSession({ headers: await headers() });
  return s ? { id: s.user.id, name: s.user.name, email: s.user.email } : null;
});

export async function requireUser(): Promise<SessionUser> {
  const user = await getSessionUser();
  if (!user) redirect("/sign-in");
  return user;
}

/** What an account command runs as (src/core/account-commands.ts): this signed-in account. */
export const accountContext = (user: Pick<SessionUser, "id">): AccountContext => ({ db: db(), userId: user.id });

export interface CrewSession {
  user: SessionUser;
  crew: Membership;
  memberships: Membership[];
  ctx: CommandContext;
}

/**
 * The signed-in organizer and their current crew. Redirects to sign-in, to
 * /me for an account that only plays (ADR 0011), or to crew setup.
 */
export const requireCrew = cache(async (): Promise<CrewSession> => {
  const user = await requireUser();
  const memberships = await listMemberships(db(), user.id);
  const chosen = (await cookies()).get(CREW_COOKIE)?.value;
  const crew = currentCrew(memberships, chosen);
  if (!crew) redirect((await myPlayers(user.id)).length ? "/me" : "/welcome");
  return sessionFor(user, crew, memberships);
});

function sessionFor(user: SessionUser, crew: Membership, memberships: Membership[]): CrewSession {
  return {
    user,
    crew,
    memberships,
    ctx: {
      db: db(),
      crewId: crew.crewId,
      actor: { kind: "user", userId: user.id },
      scopes: ALL_SCOPES,
      onWrite: afterWrite,
    },
  };
}

/**
 * requireCrew for a page about one record: the session of the crew that
 * holds it. A captain of several crews reaches records of a crew other than
 * the current one through Back, history, another tab or a co-captain's link;
 * the page shows the record in its own crew (CrewScope names it, and its
 * forms act there) without switching, so Home, Events, People and Money
 * keep showing the crew the captain chose. A record in none of their crews
 * gets the current crew, whose commands answer not_found.
 */
export async function requireCrewAt(
  ref: { event: string } | { series: string } | { person: string },
): Promise<CrewSession> {
  const session = await requireCrew();
  if (session.memberships.length < 2) return session;
  const holder = await crewHolding(db(), session.user.id, ref);
  const crew = crewForRecord(session.memberships, session.crew, holder);
  return crew === session.crew ? session : sessionFor(session.user, crew, session.memberships);
}

/**
 * The crew a server action acts in: the one the submitting page showed (its
 * crew stamp, CrewScope), so a record of another crew, a page left open in
 * another tab, or one reached with Back after a switch, writes where it says
 * and never into the crew chosen since. It doesn't change the current crew.
 * Without a stamp (no JavaScript), the current crew. Null when the stamp
 * names a crew this account no longer organizes: act nowhere.
 */
export async function actingCrew(from: FormData | string | undefined): Promise<CrewSession | null> {
  const stamp = typeof from === "string" ? from : from ? crewStamp(from) : undefined;
  const current = await requireCrew();
  const crew = stampedCrew(current.memberships, current.crew, stamp);
  if (!crew) return null;
  return crew === current.crew ? current : sessionFor(current.user, crew, current.memberships);
}

/** The people this account is, one per crew (ADR 0011). */
export const myPlayers = cache((userId: string): Promise<MyPlayer[]> => listMyPlayers(db(), userId));

export interface AccountPlayer {
  user: SessionUser;
  player: MyPlayer;
  /** Exactly what a player link runs as (src/lib/player.ts): the player actor and scopes. */
  ctx: CommandContext;
}

/** A signed-in account acting as one of its people; 404 if that person isn't this account's. */
export async function requirePlayer(personId: string): Promise<AccountPlayer> {
  const user = await requireUser();
  const player = (await myPlayers(user.id)).find((p) => p.personId === personId);
  if (!player) notFound();
  return {
    user,
    player,
    ctx: {
      db: db(),
      crewId: player.crewId,
      actor: { kind: "player", personId, viaUserId: user.id },
      scopes: PLAYER_SCOPES,
      onWrite: afterWrite,
    },
  };
}
