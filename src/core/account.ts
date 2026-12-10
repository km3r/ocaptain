/**
 * Account-level actions that sit outside any one crew: starting a crew,
 * listing the crews a user organizes, joining one with a co-captain invite,
 * and claiming a player link (ADR 0011). Crew-scoped work goes through
 * commands. The joining and claiming accounts aren't acting in the crew yet,
 * so these write their own activity rows.
 */
import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import { z } from "zod";
import { crewLook, type CrewLook } from "@/domain/look";
import type { Db } from "@/db/client";
import * as s from "@/db/schema";
import { applyProfileTo } from "./community";
import { dropPushSubscriptions } from "./push";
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
  /** The owner's account name, to tell crews apart; null if the crew has no owner account. */
  ownerName: string | null;
  /** What to call the crew in a list of this account's crews: its name, plus whose it is when names repeat. */
  label: string;
  /** The crew's emoji and decorative colour, defaults filled in (ADR 0015). */
  look: CrewLook;
  /** A sample crew to look around in (ADR 0019): made-up people, deleted after a while. */
  sample: boolean;
}

export interface NamedCrew {
  crewId: string;
  name: string;
  ownerName: string | null;
  /** This account owns it. */
  mine?: boolean;
}

/**
 * Labels for crews shown side by side (a crew switcher, a picker). Two crews
 * can share a name (a captain co-captains another crew called the same), so
 * a repeated name gets whose crew it is, and a number if that still repeats.
 */
export function crewLabels(crews: readonly NamedCrew[]): Map<string, string> {
  const key = (s: string) => s.trim().toLocaleLowerCase();
  const count = (keys: string[]) => keys.reduce((m, k) => m.set(k, (m.get(k) ?? 0) + 1), new Map<string, number>());
  const byName = count(crews.map((c) => key(c.name)));
  const first = crews.map((c) => {
    if ((byName.get(key(c.name)) ?? 0) < 2) return c.name;
    const whose = c.mine ? "yours" : c.ownerName ? `${c.ownerName}’s` : null;
    return whose ? `${c.name} (${whose})` : c.name;
  });
  const byLabel = count(first.map(key));
  const seen = new Map<string, number>();
  const out = new Map<string, string>();
  crews.forEach((c, i) => {
    const label = first[i] ?? c.name;
    const k = key(label);
    if ((byLabel.get(k) ?? 0) < 2) return out.set(c.crewId, label);
    const n = (seen.get(k) ?? 0) + 1;
    seen.set(k, n);
    out.set(c.crewId, `${label} · ${n}`);
  });
  return out;
}

/** crewLabels for any crews an account sees (e.g. the ones it plays in), looking up whose each is. */
export async function labelCrews(
  db: Queryable,
  userId: string,
  crews: readonly { crewId: string; name: string }[],
): Promise<Map<string, string>> {
  const ids = crews.map((c) => c.crewId);
  if (new Set(crews.map((c) => c.name.trim().toLocaleLowerCase())).size === crews.length)
    return new Map(crews.map((c) => [c.crewId, c.name]));
  const [owners, mine] = await Promise.all([
    ownerNames(db, ids),
    db
      .select({ crewId: s.crewMembers.crewId })
      .from(s.crewMembers)
      .where(
        and(eq(s.crewMembers.userId, userId), eq(s.crewMembers.role, "owner"), inArray(s.crewMembers.crewId, ids)),
      ),
  ]);
  const owned = new Set(mine.map((r) => r.crewId));
  return crewLabels(crews.map((c) => ({ ...c, ownerName: owners.get(c.crewId) ?? null, mine: owned.has(c.crewId) })));
}

/** Owner account names by crew. */
async function ownerNames(db: Queryable, crewIds: string[]): Promise<Map<string, string>> {
  if (!crewIds.length) return new Map();
  const rows = await db
    .select({ crewId: s.crewMembers.crewId, name: s.user.name })
    .from(s.crewMembers)
    .innerJoin(s.user, eq(s.user.id, s.crewMembers.userId))
    .where(and(inArray(s.crewMembers.crewId, crewIds), eq(s.crewMembers.role, "owner")));
  return new Map(rows.map((r) => [r.crewId, r.name]));
}

export async function createCrew(db: Db, userId: string, input: z.input<typeof newCrewInput>): Promise<Membership> {
  const { name, timezone, addMe } = newCrewInput.parse(input);
  return db.transaction(async (tx) => {
    const [crew] = await tx.insert(s.crews).values({ name, timezone }).returning();
    if (!crew) throw new Error("insert returned no row");
    await tx.insert(s.crewMembers).values({ crewId: crew.id, userId, role: "owner" });
    const [u] = await tx.select({ name: s.user.name }).from(s.user).where(eq(s.user.id, userId));
    if (addMe && u) await tx.insert(s.people).values({ crewId: crew.id, name: u.name, userId });
    return {
      crewId: crew.id,
      name: crew.name,
      timezone: crew.timezone,
      currency: crew.currency,
      role: "owner",
      ownerName: u?.name ?? null,
      label: crew.name,
      look: crewLook(crew),
      sample: false,
    };
  });
}

/**
 * The crews this account organizes, by name. Ties (two crews with one name)
 * keep a fixed order, oldest membership first, so the default crew when none
 * is chosen never flips between requests.
 */
export async function listMemberships(db: Queryable, userId: string): Promise<Membership[]> {
  const rows = await db
    .select({
      crewId: s.crews.id,
      name: s.crews.name,
      timezone: s.crews.timezone,
      currency: s.crews.currency,
      emoji: s.crews.emoji,
      color: s.crews.color,
      sampleUntil: s.crews.sampleUntil,
      role: s.crewMembers.role,
    })
    .from(s.crewMembers)
    .innerJoin(s.crews, eq(s.crews.id, s.crewMembers.crewId))
    .where(eq(s.crewMembers.userId, userId))
    .orderBy(asc(s.crews.name), asc(s.crewMembers.createdAt), asc(s.crews.id));
  const owners = await ownerNames(
    db,
    rows.map((r) => r.crewId),
  );
  const named = rows.map((r) => ({ ...r, ownerName: owners.get(r.crewId) ?? null }));
  // A sample says so in its label, so it never reads as a second crew of the same name (ADR 0019).
  const labels = crewLabels(
    named.map((r) => ({ ...r, name: r.sampleUntil ? `${r.name} (sample)` : r.name, mine: r.role === "owner" })),
  );
  return named.map(({ emoji, color, sampleUntil, ...r }) => ({
    ...r,
    label: labels.get(r.crewId) ?? r.name,
    look: crewLook({ emoji, color }),
    sample: sampleUntil !== null,
  }));
}

/**
 * Which of this account's crews holds an event, series or person: lets a
 * link to a record in another of their crews open in that crew instead of
 * "not here". Null when none of their crews has it.
 */
export async function crewHolding(
  db: Queryable,
  userId: string,
  ref: { event: string } | { series: string } | { person: string },
): Promise<string | null> {
  const [table, id] =
    "event" in ref
      ? ([s.events, ref.event] as const)
      : "series" in ref
        ? ([s.series, ref.series] as const)
        : ([s.people, ref.person] as const);
  const [row] = await db
    .select({ crewId: table.crewId })
    .from(table)
    .innerJoin(s.crewMembers, and(eq(s.crewMembers.crewId, table.crewId), eq(s.crewMembers.userId, userId)))
    .where(eq(table.id, id))
    .limit(1);
  return row?.crewId ?? null;
}

/** An account-level activity row. With both `personId` and `userId`, Activity shows "Sam (signed in as Robin)". */
async function log(
  db: Queryable,
  e: { crewId: string; command: string; summary: string; now: Date } & (
    { userId: string; personId?: string } | { personId: string; userId?: string }
  ),
) {
  await db.insert(s.activity).values({
    crewId: e.crewId,
    actorKind: e.personId ? "player" : "user",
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
    return linkAccount(
      tx,
      userId,
      p,
      { command: "claim_player_link", summary: "Saved their games to an account" },
      now,
    );
  });
}

/**
 * Keep a name picked on a shared RSVP link on an account (ADR 0024). The link is an honor system, so this is
 * too: the caller has checked the link works and the person is one of its crew's active people. A mistake is
 * undone the same way as any claim: the player takes their account off at /me, or a captain unlinks it.
 */
export async function claimFromSharedLink(
  db: Db,
  userId: string,
  crewId: string,
  personId: string,
  now = new Date(),
): Promise<MyPlayer> {
  return db.transaction(async (tx) => {
    const [p] = await tx
      .select()
      .from(s.people)
      .where(and(eq(s.people.id, personId), eq(s.people.crewId, crewId), isNull(s.people.archivedAt)));
    if (!p) throw new AccountError("That name isn't in the crew anymore. Pick again.");
    return linkAccount(
      tx,
      userId,
      p,
      { command: "claim_from_shared_link", summary: "Saved their games to an account, from a shared link" },
      now,
    );
  });
}

/** Link an account to a person: one account per person, one person per account in a crew. */
async function linkAccount(
  tx: Queryable,
  userId: string,
  p: { id: string; name: string; crewId: string; userId: string | null },
  log_: { command: string; summary: string },
  now: Date,
): Promise<MyPlayer> {
  const [crew] = await tx.select({ name: s.crews.name }).from(s.crews).where(eq(s.crews.id, p.crewId));
  const mine: MyPlayer = { personId: p.id, name: p.name, crewId: p.crewId, crewName: crew?.name ?? "" };
  if (p.userId === userId) return mine;
  if (p.userId)
    throw new AccountError(`${p.name} is already on another account. Ask your organizer to unlink it if that's wrong.`);
  const [other] = await tx
    .select({ name: s.people.name })
    .from(s.people)
    .where(and(eq(s.people.crewId, p.crewId), eq(s.people.userId, userId)));
  if (other)
    throw new AccountError(`Your account is already ${other.name} in ${mine.crewName}. One person per account.`);
  await tx.update(s.people).set({ userId }).where(eq(s.people.id, p.id));
  // Their profile's name and payment handle, where the crew allows (ADR 0017).
  await applyProfileTo(tx, userId, p.id);
  // The account is named, so a captain who claimed someone else's link shows as one (review 2026-12-10 #2).
  await log(tx, { crewId: p.crewId, personId: p.id, userId, ...log_, now });
  return mine;
}

export interface AccountPerson {
  id: string;
  name: string;
  archived: boolean;
}

/** The person this account is in a crew, archived or not; null if none. */
export async function accountPersonIn(db: Queryable, userId: string, crewId: string): Promise<AccountPerson | null> {
  const [p] = await db
    .select({ id: s.people.id, name: s.people.name, archivedAt: s.people.archivedAt })
    .from(s.people)
    .where(and(eq(s.people.crewId, crewId), eq(s.people.userId, userId)));
  return p ? { id: p.id, name: p.name, archived: p.archivedAt !== null } : null;
}

/**
 * Who a shared RSVP link opens as (ADR 0024): the name picked on this device, unless the device is signed in
 * to an account that is someone in the crew and the pick is another account's person (someone else signed in
 * on this browser before); then the account's own person. With no pick, the account's own person.
 */
export async function sharedLinkOpensAs(
  db: Queryable,
  userId: string | null,
  crewId: string,
  pick: string | null,
): Promise<string | null> {
  const mine = userId ? await accountPersonIn(db, userId, crewId) : null;
  const own = mine && !mine.archived ? mine.id : null;
  if (!pick) return own;
  if (!own || pick === own) return pick;
  const [p] = await db
    .select({ userId: s.people.userId })
    .from(s.people)
    .where(and(eq(s.people.id, pick), eq(s.people.crewId, crewId)));
  return p?.userId && p.userId !== userId ? own : pick;
}

/**
 * What a shared RSVP link offers about accounts for the picked person (ADR 0024): it's this account's person
 * ("yours"), this account could keep it ("claim"), someone not signed in could ("sign_in"), or nothing (another
 * account has them, or this account is already someone else in the crew).
 */
export async function sharedLinkAccount(
  db: Queryable,
  userId: string | null,
  crewId: string,
  personId: string,
): Promise<"yours" | "claim" | "sign_in" | null> {
  const [p] = await db
    .select({ userId: s.people.userId })
    .from(s.people)
    .where(and(eq(s.people.id, personId), eq(s.people.crewId, crewId)));
  if (!p) return null;
  if (userId && p.userId === userId) return "yours";
  if (p.userId) return null;
  if (!userId) return "sign_in";
  return (await accountPersonIn(db, userId, crewId)) ? null : "claim";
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
    await dropPushSubscriptions(tx, personId, "account");
    await log(tx, {
      crewId: p.crewId,
      personId,
      userId,
      command: "unlink_my_account",
      summary: "Took their account off",
      now,
    });
  });
}

/** A crew's look by id, for generated images on links (ADR 0015). Null if there's no such crew. */
export async function crewLookOf(db: Queryable, crewId: string): Promise<CrewLook | null> {
  const [crew] = await db
    .select({ emoji: s.crews.emoji, color: s.crews.color })
    .from(s.crews)
    .where(eq(s.crews.id, crewId));
  return crew ? crewLook(crew) : null;
}
