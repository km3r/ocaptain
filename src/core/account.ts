/**
 * Account-level actions that sit outside any one crew: starting a crew,
 * listing the crews a user organizes, joining one with a co-captain invite,
 * and claiming a player link (ADR 0011). Crew-scoped work goes through
 * commands. The joining and claiming accounts aren't acting in the crew yet,
 * so these write their own activity rows.
 */
import { and, asc, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "@/db/client";
import * as s from "@/db/schema";
import type { Queryable } from "./commands/core";
import { inviteHash, inviteStatus, isInviteToken, type InviteStatus } from "./invites";
import { resolvePlayerLink } from "./player-links";

/** An expected failure with a message for the person. */
export class AccountError extends Error {
  override name = "AccountError";
}

export const isTimeZone = (tz: string) => {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
};

export const newCrewInput = z.object({
  name: z.string().trim().min(1, "Give your crew a name").max(80),
  timezone: z.string().refine(isTimeZone, "Pick a valid time zone"),
  /** Put the captain on the people list too (ADR 0011). */
  addMe: z.boolean().default(false),
});

export interface Membership {
  crewId: string;
  name: string;
  timezone: string;
  /** ISO 4217, e.g. "USD". */
  currency: string;
  role: "owner" | "organizer";
}

export async function createCrew(db: Db, userId: string, input: z.input<typeof newCrewInput>): Promise<Membership> {
  const { name, timezone, addMe } = newCrewInput.parse(input);
  return db.transaction(async (tx) => {
    const [crew] = await tx.insert(s.crews).values({ name, timezone }).returning();
    if (!crew) throw new Error("insert returned no row");
    await tx.insert(s.crewMembers).values({ crewId: crew.id, userId, role: "owner" });
    if (addMe) {
      const [u] = await tx.select({ name: s.user.name }).from(s.user).where(eq(s.user.id, userId));
      if (u) await tx.insert(s.people).values({ crewId: crew.id, name: u.name, userId });
    }
    return { crewId: crew.id, name: crew.name, timezone: crew.timezone, currency: crew.currency, role: "owner" };
  });
}

export async function listMemberships(db: Db, userId: string): Promise<Membership[]> {
  const rows = await db
    .select({
      crewId: s.crews.id,
      name: s.crews.name,
      timezone: s.crews.timezone,
      currency: s.crews.currency,
      role: s.crewMembers.role,
    })
    .from(s.crewMembers)
    .innerJoin(s.crews, eq(s.crews.id, s.crewMembers.crewId))
    .where(eq(s.crewMembers.userId, userId))
    .orderBy(asc(s.crews.name));
  return rows;
}

async function log(
  db: Queryable,
  e: { crewId: string; command: string; summary: string; now: Date } & (
    { userId: string; personId?: undefined } | { personId: string; userId?: undefined }
  ),
) {
  await db.insert(s.activity).values({
    crewId: e.crewId,
    actorKind: e.userId ? "user" : "player",
    actorUserId: e.userId ?? null,
    actorPersonId: e.personId ?? null,
    command: e.command,
    input: {},
    summary: e.summary,
    createdAt: e.now,
  });
}

// ── Co-captain invites ───────────────────────────────────────────────────

export interface InviteInfo {
  crewId: string;
  crewName: string;
  invitedBy: string | null;
  status: InviteStatus;
}

/** What /join/<token> shows; null for a token that never existed. */
export async function inviteInfo(db: Db, token: string, now = new Date()): Promise<InviteInfo | null> {
  if (!isInviteToken(token)) return null;
  const [row] = await db
    .select({ i: s.crewInvites, crewName: s.crews.name, by: s.user.name })
    .from(s.crewInvites)
    .innerJoin(s.crews, eq(s.crews.id, s.crewInvites.crewId))
    .leftJoin(s.user, eq(s.user.id, s.crewInvites.createdBy))
    .where(eq(s.crewInvites.tokenHash, inviteHash(token)));
  if (!row) return null;
  return { crewId: row.i.crewId, crewName: row.crewName, invitedBy: row.by, status: inviteStatus(row.i, now) };
}

const INVITE_DEAD: Record<Exclude<InviteStatus, "open">, string> = {
  used: "This invite was already used. Ask for a new one.",
  expired: "This invite expired. Ask for a new one.",
  revoked: "This invite was turned off. Ask for a new one.",
};

/**
 * Join a crew as a co-captain. One use: the invite is spent in the same
 * transaction that adds the organizer. Already an organizer there: nothing
 * changes and the invite stays unused.
 */
export async function acceptInvite(
  db: Db,
  userId: string,
  token: string,
  now = new Date(),
): Promise<{ crewId: string; joined: boolean }> {
  if (!isInviteToken(token)) throw new AccountError("That invite link isn't right. Ask for a new one.");
  return db.transaction(async (tx) => {
    const [i] = await tx
      .select()
      .from(s.crewInvites)
      .where(eq(s.crewInvites.tokenHash, inviteHash(token)));
    if (!i) throw new AccountError("That invite link isn't right. Ask for a new one.");
    const [member] = await tx
      .select({ role: s.crewMembers.role })
      .from(s.crewMembers)
      .where(and(eq(s.crewMembers.crewId, i.crewId), eq(s.crewMembers.userId, userId)));
    if (member) return { crewId: i.crewId, joined: false };
    const status = inviteStatus(i, now);
    if (status !== "open") throw new AccountError(INVITE_DEAD[status]);
    // Spend it first, guarded on still unused, so two people can't both get in.
    const spent = await tx
      .update(s.crewInvites)
      .set({ usedAt: now, usedBy: userId })
      .where(and(eq(s.crewInvites.id, i.id), isNull(s.crewInvites.usedAt), isNull(s.crewInvites.revokedAt)))
      .returning({ id: s.crewInvites.id });
    if (!spent.length) throw new AccountError(INVITE_DEAD.used);
    await tx.insert(s.crewMembers).values({ crewId: i.crewId, userId, role: "organizer" });
    await log(tx, { crewId: i.crewId, userId, command: "join_as_co_captain", summary: "Joined as a co-captain", now });
    return { crewId: i.crewId, joined: true };
  });
}

// ── Player accounts ──────────────────────────────────────────────────────

export interface MyPlayer {
  personId: string;
  name: string;
  crewId: string;
  crewName: string;
}

/** The active people this account is, one per crew at most. */
export async function listMyPlayers(db: Queryable, userId: string): Promise<MyPlayer[]> {
  return db
    .select({ personId: s.people.id, name: s.people.name, crewId: s.crews.id, crewName: s.crews.name })
    .from(s.people)
    .innerJoin(s.crews, eq(s.crews.id, s.people.crewId))
    .where(and(eq(s.people.userId, userId), isNull(s.people.archivedAt)))
    .orderBy(asc(s.crews.name));
}

/**
 * Keep a player link on an account: needs the link (proof it's them) and a
 * signed-in account. The link keeps working afterwards.
 */
export async function claimPlayerLink(
  db: Db,
  userId: string,
  linkSecret: string,
  token: string,
  now = new Date(),
): Promise<MyPlayer> {
  return db.transaction(async (tx) => {
    const p = await resolvePlayerLink(tx, linkSecret, token);
    if (!p) throw new AccountError("This link doesn't work anymore. Ask your organizer for a new one.");
    const [crew] = await tx.select({ name: s.crews.name }).from(s.crews).where(eq(s.crews.id, p.crewId));
    const mine: MyPlayer = { personId: p.id, name: p.name, crewId: p.crewId, crewName: crew?.name ?? "" };
    if (p.userId === userId) return mine;
    if (p.userId)
      throw new AccountError(
        `${p.name} is already on another account. Ask your organizer to unlink it if that's wrong.`,
      );
    const [other] = await tx
      .select({ name: s.people.name })
      .from(s.people)
      .where(and(eq(s.people.crewId, p.crewId), eq(s.people.userId, userId)));
    if (other)
      throw new AccountError(`Your account is already ${other.name} in ${mine.crewName}. One person per account.`);
    await tx.update(s.people).set({ userId }).where(eq(s.people.id, p.id));
    await log(tx, {
      crewId: p.crewId,
      personId: p.id,
      command: "claim_player_link",
      summary: "Saved their games to an account",
      now,
    });
    return mine;
  });
}

/** A player takes their account off a person. Their link, if any, still works. */
export async function unlinkMyAccount(db: Db, userId: string, personId: string, now = new Date()): Promise<void> {
  await db.transaction(async (tx) => {
    const done = await tx
      .update(s.people)
      .set({ userId: null })
      .where(and(eq(s.people.id, personId), eq(s.people.userId, userId)))
      .returning({ crewId: s.people.crewId });
    const [p] = done;
    if (!p) return;
    await log(tx, {
      crewId: p.crewId,
      personId,
      command: "unlink_my_account",
      summary: "Took their account off",
      now,
    });
  });
}
