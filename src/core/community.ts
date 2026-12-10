/**
 * Community across crews (ADR 0017), the account side: a player's profile, who they've played with,
 * hiding someone, answering a captain's invite, and the account-wide calendar feed. None of these act in
 * one crew yet (like joining and claiming in ./account.ts), so they aren't commands; the crew side is
 * suggest_people, invite_player and revoke_player_invite (./commands/community.ts).
 *
 * Privacy (§3 of the community review): an account only learns of another from a game it was at, in a
 * crew it's in, and only if that account is findable and neither hid the other. No directory, no search.
 */
import { and, asc, eq, gt, gte, inArray, isNotNull, isNull, lte, ne, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import { z } from "zod";
import { POSITIONS, type Position } from "@/domain/formats";
import { parseEmoji } from "@/domain/look";
import { playedWith, PLAYED_WITH_WINDOW_MS, type PlayedWith } from "@/domain/playedWith";
import { describeSelfRsvpBlock, selfRsvpBlock, selfRsvpStatus } from "@/domain/selfRsvp";
import { nextWaitlistedAt } from "@/domain/waitlist";
import { formatWhen } from "@/domain/time";
import type { Db } from "@/db/client";
import * as s from "@/db/schema";
import { AccountError, labelCrews } from "./account";
import type { Queryable } from "./commands/core";
import { accountCalendarUrl, newLinkNonce, playerLinkSecret } from "./player-links";

const DAY = 86_400_000;
/** An invite stays open this long (or until its game starts). */
export const PLAYER_INVITE_TTL_MS = 30 * DAY;
/** After an invite lapses or gets a "not now", the crew waits this long to invite the same account again. */
export const PLAYER_INVITE_COOL_OFF_MS = 60 * DAY;
/** Open invites one captain may have at a time, across crews. */
export const MAX_OPEN_PLAYER_INVITES = 10;
export const SUB_NOTE_MAX = 80;

// ── Profiles ─────────────────────────────────────────────────────────────

export interface Profile {
  /** What people call them: the profile's name, else the account's. */
  displayName: string;
  emoji: string | null;
  positions: Position[];
  paymentHandle: string | null;
  showPaymentHandle: boolean;
  openToSub: boolean;
  subNote: string | null;
  findable: s.Findable;
  inviteNotices: boolean;
  /** Saved at least once (an account without a row has the defaults). */
  saved: boolean;
  version: number;
}

type ProfileRow = typeof s.profiles.$inferSelect;

function profileOf(row: ProfileRow | undefined, accountName: string): Profile {
  return {
    displayName: row?.displayName ?? accountName,
    emoji: row?.emoji ?? null,
    positions: row?.positions ?? [],
    paymentHandle: row?.paymentHandle ?? null,
    showPaymentHandle: row?.showPaymentHandle ?? false,
    openToSub: row?.openToSub ?? false,
    subNote: row?.subNote ?? null,
    findable: row?.findable ?? "played_with",
    inviteNotices: row?.inviteNotices ?? false,
    saved: row !== undefined,
    version: row?.version ?? 0,
  };
}

export async function getProfile(db: Queryable, userId: string): Promise<Profile> {
  const [row] = await db
    .select({ p: s.profiles, name: s.user.name })
    .from(s.user)
    .leftJoin(s.profiles, eq(s.profiles.userId, s.user.id))
    .where(eq(s.user.id, userId));
  if (!row) throw new AccountError("Account not found.");
  return profileOf(row.p ?? undefined, row.name);
}

/** What other people may see of these accounts' profiles (callers decide who may ask). */
export interface ProfileCard {
  userId: string;
  name: string;
  emoji: string | null;
  positions: Position[];
  openToSub: boolean;
  subNote: string | null;
  findable: s.Findable;
  /** A saved profile (positions and "happy to sub" mean something). */
  saved: boolean;
}

export async function profileCards(db: Queryable, userIds: readonly string[]): Promise<Map<string, ProfileCard>> {
  if (!userIds.length) return new Map();
  const rows = await db
    .select({ id: s.user.id, name: s.user.name, p: s.profiles })
    .from(s.user)
    .leftJoin(s.profiles, eq(s.profiles.userId, s.user.id))
    .where(inArray(s.user.id, [...new Set(userIds)]));
  return new Map(
    rows.map((r) => {
      const p = profileOf(r.p ?? undefined, r.name);
      return [
        r.id,
        {
          userId: r.id,
          name: p.displayName,
          emoji: p.emoji,
          positions: p.positions,
          openToSub: p.openToSub,
          subNote: p.openToSub ? p.subNote : null,
          findable: p.findable,
          saved: p.saved,
        },
      ];
    }),
  );
}

export const profileInput = z.object({
  displayName: z.string().trim().min(1, "Tell us what to call you").max(80),
  emoji: z
    .string()
    .max(40)
    .refine((v) => !v.trim() || parseEmoji(v) !== null, "Use one emoji, like 🏐.")
    .nullable()
    .default(null),
  positions: z
    .array(z.enum(POSITIONS))
    .max(POSITIONS.length)
    .refine((ps) => new Set(ps).size === ps.length, "Positions must not repeat")
    .default([]),
  paymentHandle: z.string().trim().max(120).nullable().default(null),
  showPaymentHandle: z.boolean().default(false),
  openToSub: z.boolean().default(false),
  subNote: z.string().trim().max(SUB_NOTE_MAX).nullable().default(null),
  findable: z.enum(s.FINDABLE).default("played_with"),
  inviteNotices: z.boolean().default(false),
  /** The version the form showed; a newer save in between is a conflict, not a silent overwrite. */
  expectedVersion: z.number().int().min(0).optional(),
});
export type ProfileInput = z.input<typeof profileInput>;

const blankToNull = (v: string | null) => (v && v.trim() ? v.trim() : null);

/** How a changed field reads in a crew's activity ("Updated their profile: name, positions"). */
const VISIBLE: Partial<Record<keyof Profile, string>> = {
  displayName: "name",
  positions: "positions",
  paymentHandle: "payment handle",
  openToSub: "happy to sub",
  subNote: "happy to sub",
};

/** An activity row by the person, signed in (Activity shows "Noa (signed in)" before the summary). */
async function logAsPlayer(
  db: Queryable,
  e: { crewId: string; personId: string; userId: string; command: string; summary: string; now: Date },
) {
  const { crewId, personId, userId, command, summary, now } = e;
  await db.insert(s.activity).values({
    crewId,
    actorKind: "player",
    actorPersonId: personId,
    actorUserId: userId,
    command,
    input: {},
    summary,
    createdAt: now,
  });
}

/** Whether another active person in the crew already has this name (names are unique per crew). */
async function nameTaken(db: Queryable, crewId: string, name: string, exceptPersonId: string | null) {
  const [row] = await db
    .select({ id: s.people.id })
    .from(s.people)
    .where(
      and(
        eq(s.people.crewId, crewId),
        isNull(s.people.archivedAt),
        sql`lower(${s.people.name}) = lower(${name})`,
        ...(exceptPersonId ? [ne(s.people.id, exceptPersonId)] : []),
      ),
    )
    .limit(1);
  return row !== undefined;
}

/**
 * Save the profile, and carry it to the account's people in every crew (ADR 0017 §2): the name where no
 * other active person there has it already, and the payment handle where the crew had none or had the
 * profile's old one. Positions and "happy to sub" stay hints. One activity row per crew where something
 * captains see changed.
 */
export async function updateProfile(db: Db, userId: string, input: ProfileInput, now = new Date()): Promise<Profile> {
  const v = profileInput.parse(input);
  return db.transaction(async (tx) => {
    const [u] = await tx.select({ name: s.user.name }).from(s.user).where(eq(s.user.id, userId));
    if (!u) throw new AccountError("Account not found.");
    const [row] = await tx.select().from(s.profiles).where(eq(s.profiles.userId, userId));
    const before = profileOf(row, u.name);
    if (v.expectedVersion !== undefined && v.expectedVersion !== before.version)
      throw new AccountError("Your profile changed in another tab. Reload and try again.");
    const next = {
      displayName: v.displayName,
      emoji: v.emoji === null ? null : parseEmoji(v.emoji),
      positions: v.positions as Position[],
      paymentHandle: blankToNull(v.paymentHandle),
      showPaymentHandle: v.showPaymentHandle,
      openToSub: v.openToSub,
      subNote: v.openToSub ? blankToNull(v.subNote) : null,
      findable: v.findable,
      inviteNotices: v.inviteNotices,
    };
    await tx
      .insert(s.profiles)
      .values({ userId, ...next, createdAt: now, updatedAt: now })
      .onConflictDoUpdate({
        target: s.profiles.userId,
        set: { ...next, updatedAt: now, version: sql`${s.profiles.version} + 1` },
      });

    const changed = (Object.keys(VISIBLE) as (keyof Profile)[]).filter(
      (k) => JSON.stringify(before[k]) !== JSON.stringify(next[k as keyof typeof next]),
    );
    const handleMoved =
      before.paymentHandle !== next.paymentHandle || before.showPaymentHandle !== next.showPaymentHandle;
    if (changed.length || handleMoved) {
      const people = await tx
        .select()
        .from(s.people)
        .where(and(eq(s.people.userId, userId), isNull(s.people.archivedAt)));
      for (const p of people) {
        const patch: Partial<typeof s.people.$inferInsert> = {};
        if (
          before.displayName !== next.displayName &&
          p.name !== next.displayName &&
          !(await nameTaken(tx, p.crewId, next.displayName, p.id))
        )
          patch.name = next.displayName;
        // The crew's own handle wins; one that came from the profile follows it.
        const fromProfile =
          p.paymentHandle === null || (before.paymentHandle !== null && p.paymentHandle === before.paymentHandle);
        if (
          handleMoved &&
          fromProfile &&
          (p.paymentHandle !== next.paymentHandle || p.showPaymentHandle !== next.showPaymentHandle)
        ) {
          patch.paymentHandle = next.paymentHandle;
          patch.showPaymentHandle = next.paymentHandle ? next.showPaymentHandle : false;
        }
        if (Object.keys(patch).length)
          await tx
            .update(s.people)
            .set({ ...patch, version: sql`${s.people.version} + 1` })
            .where(eq(s.people.id, p.id));
        const words = [...new Set(changed.map((k) => VISIBLE[k]))];
        if (words.length)
          await logAsPlayer(tx, {
            crewId: p.crewId,
            personId: p.id,
            userId,
            command: "update_profile",
            summary: `Updated their profile: ${words.join(", ")}`,
            now,
          });
      }
    }
    const [saved] = await tx.select().from(s.profiles).where(eq(s.profiles.userId, userId));
    return profileOf(saved, u.name);
  });
}

/**
 * A person just became this account's (a claimed link, an accepted invite): take the profile's name, if
 * one was saved and nobody else in the crew has it, and its payment handle where the crew has none.
 */
export async function applyProfileTo(db: Queryable, userId: string, personId: string): Promise<void> {
  const [row] = await db.select().from(s.profiles).where(eq(s.profiles.userId, userId));
  const [p] = await db.select().from(s.people).where(eq(s.people.id, personId));
  if (!row || !p) return;
  const patch: Partial<typeof s.people.$inferInsert> = {};
  if (row.displayName && p.name !== row.displayName && !(await nameTaken(db, p.crewId, row.displayName, p.id)))
    patch.name = row.displayName;
  if (p.paymentHandle === null && row.paymentHandle) {
    patch.paymentHandle = row.paymentHandle;
    patch.showPaymentHandle = row.showPaymentHandle;
  }
  if (Object.keys(patch).length)
    await db
      .update(s.people)
      .set({ ...patch, version: sql`${s.people.version} + 1` })
      .where(eq(s.people.id, p.id));
}

// ── People you've played with ────────────────────────────────────────────

/** Accounts this one hid, or that hid it: both ways, silently. */
export async function hiddenBetween(db: Queryable, userId: string): Promise<Set<string>> {
  const rows = await db
    .select()
    .from(s.profileHides)
    .where(or(eq(s.profileHides.userId, userId), eq(s.profileHides.hiddenUserId, userId)));
  return new Set(rows.map((r) => (r.userId === userId ? r.hiddenUserId : r.userId)));
}

async function notFindable(db: Queryable, userIds: readonly string[]): Promise<Set<string>> {
  if (!userIds.length) return new Set();
  const rows = await db
    .select({ id: s.profiles.userId })
    .from(s.profiles)
    .where(and(inArray(s.profiles.userId, [...new Set(userIds)]), eq(s.profiles.findable, "off")));
  return new Set(rows.map((r) => r.id));
}

/** The accounts `userId` played with (ADR 0017 §3), most games first. */
export async function loadPlayedWith(db: Queryable, userId: string, now: Date): Promise<PlayedWith[]> {
  const me = alias(s.people, "me");
  const mine = alias(s.rsvps, "mine");
  const theirs = alias(s.rsvps, "theirs");
  const them = alias(s.people, "them");
  const rows = await db
    .select({
      eventId: s.events.id,
      crewId: s.events.crewId,
      startsAt: s.events.startsAt,
      status: s.events.status,
      crewCounts: s.crews.playedWithSuggestions,
      otherUserId: them.userId,
    })
    .from(me)
    .innerJoin(mine, and(eq(mine.personId, me.id), eq(mine.status, "in")))
    .innerJoin(s.events, eq(s.events.id, mine.eventId))
    .innerJoin(s.crews, eq(s.crews.id, s.events.crewId))
    .innerJoin(theirs, and(eq(theirs.eventId, s.events.id), eq(theirs.status, "in")))
    .innerJoin(them, eq(them.id, theirs.personId))
    .where(
      and(
        eq(me.userId, userId),
        isNotNull(them.userId),
        ne(them.userId, userId),
        gte(s.events.startsAt, new Date(now.getTime() - PLAYED_WITH_WINDOW_MS)),
        lte(s.events.startsAt, now),
      ),
    );
  const games = rows.flatMap((r) =>
    r.otherUserId
      ? [
          {
            eventId: r.eventId,
            crewId: r.crewId,
            startsAt: r.startsAt,
            cancelled: r.status === "cancelled",
            crewCounts: r.crewCounts,
            otherUserId: r.otherUserId,
          },
        ]
      : [],
  );
  const [hidden, off] = await Promise.all([
    hiddenBetween(db, userId),
    notFindable(
      db,
      games.map((g) => g.otherUserId),
    ),
  ]);
  return playedWith(games, { me: userId, now, hidden, notFindable: off });
}

/**
 * Whether `userId` (a captain) may invite `otherId`: they played together, or `otherId` plays in a crew
 * `userId` organizes; and `otherId` is findable and neither hid the other.
 */
export async function canReach(db: Queryable, userId: string, otherId: string, now: Date): Promise<boolean> {
  if (userId === otherId) return false;
  if ((await hiddenBetween(db, userId)).has(otherId)) return false;
  if ((await notFindable(db, [otherId])).has(otherId)) return false;
  const [inMyCrew] = await db
    .select({ id: s.people.id })
    .from(s.people)
    .innerJoin(s.crewMembers, and(eq(s.crewMembers.crewId, s.people.crewId), eq(s.crewMembers.userId, userId)))
    .where(and(eq(s.people.userId, otherId), isNull(s.people.archivedAt)))
    .limit(1);
  if (inMyCrew) return true;
  return (await loadPlayedWith(db, userId, now)).some((p) => p.userId === otherId);
}

// ── Hiding ───────────────────────────────────────────────────────────────

/**
 * "Don't suggest us to each other": neither sees the other in suggestions, and open invites between them
 * close quietly. Nobody is told.
 */
export async function hideAccount(db: Db, userId: string, otherId: string, now = new Date()): Promise<void> {
  if (userId === otherId) return;
  await db.transaction(async (tx) => {
    const [other] = await tx.select({ id: s.user.id }).from(s.user).where(eq(s.user.id, otherId));
    if (!other) throw new AccountError("That person isn't on ocaptain anymore.");
    await tx.insert(s.profileHides).values({ userId, hiddenUserId: otherId, createdAt: now }).onConflictDoNothing();
    await tx
      .update(s.crewPlayerInvites)
      .set({ answeredAt: now, accepted: false })
      .where(
        and(
          isNull(s.crewPlayerInvites.answeredAt),
          isNull(s.crewPlayerInvites.revokedAt),
          or(
            and(eq(s.crewPlayerInvites.userId, userId), eq(s.crewPlayerInvites.invitedBy, otherId)),
            and(eq(s.crewPlayerInvites.userId, otherId), eq(s.crewPlayerInvites.invitedBy, userId)),
          ),
        ),
      );
  });
}

/** From an invite card: close the invite and hide the captain who sent it. */
export async function hideInviter(db: Db, userId: string, inviteId: string, now = new Date()): Promise<void> {
  const [i] = await db
    .select()
    .from(s.crewPlayerInvites)
    .where(and(eq(s.crewPlayerInvites.id, inviteId), eq(s.crewPlayerInvites.userId, userId)));
  if (!i) throw new AccountError("That invite isn't yours.");
  // hideAccount closes every open invite between the two, this one included, in one transaction.
  if (i.invitedBy) await hideAccount(db, userId, i.invitedBy, now);
  else if (playerInviteOpen(i, now))
    await db
      .update(s.crewPlayerInvites)
      .set({ answeredAt: now, accepted: false })
      .where(eq(s.crewPlayerInvites.id, i.id));
}

export async function unhideAccount(db: Queryable, userId: string, otherId: string): Promise<void> {
  await db
    .delete(s.profileHides)
    .where(and(eq(s.profileHides.userId, userId), eq(s.profileHides.hiddenUserId, otherId)));
}

/** The people this account hid, by the name they go by. */
export async function listHidden(db: Queryable, userId: string): Promise<{ userId: string; name: string }[]> {
  const rows = await db
    .select({ id: s.profileHides.hiddenUserId })
    .from(s.profileHides)
    .where(eq(s.profileHides.userId, userId));
  const cards = await profileCards(
    db,
    rows.map((r) => r.id),
  );
  return [...cards.values()]
    .map((c) => ({ userId: c.userId, name: c.name }))
    .sort((a, z) => a.name.localeCompare(z.name));
}

// ── Invites, the player's side ───────────────────────────────────────────

export type PlayerInviteRow = typeof s.crewPlayerInvites.$inferSelect;

export const playerInviteOpen = (i: PlayerInviteRow, now: Date) =>
  i.answeredAt === null && i.revokedAt === null && i.expiresAt > now;

export interface MyInvite {
  id: string;
  crewId: string;
  /** The crew's name (plus whose, when two share it). */
  crew: string;
  invitedBy: string | null;
  /** One game the invite is for, in the crew's time zone. `open`: they can still say they're in. */
  event: { id: string; title: string; when: string; where: string | null; open: boolean } | null;
  /** The name they're already on the crew's list as: joining links them to it. */
  asName: string | null;
  expiresAt: string;
}

export async function listMyInvites(db: Queryable, userId: string, now = new Date()): Promise<MyInvite[]> {
  const rows = await db
    .select({
      i: s.crewPlayerInvites,
      crew: s.crews,
      by: s.user.name,
      by2: s.profiles.displayName,
      asName: s.people.name,
    })
    .from(s.crewPlayerInvites)
    .innerJoin(s.crews, eq(s.crews.id, s.crewPlayerInvites.crewId))
    .leftJoin(s.user, eq(s.user.id, s.crewPlayerInvites.invitedBy))
    .leftJoin(s.profiles, eq(s.profiles.userId, s.crewPlayerInvites.invitedBy))
    // Only while that person is still free to link (it's what joining would do).
    .leftJoin(
      s.people,
      and(
        eq(s.people.id, s.crewPlayerInvites.personId),
        eq(s.people.crewId, s.crewPlayerInvites.crewId),
        isNull(s.people.userId),
      ),
    )
    .where(
      and(
        eq(s.crewPlayerInvites.userId, userId),
        isNull(s.crewPlayerInvites.answeredAt),
        isNull(s.crewPlayerInvites.revokedAt),
        gt(s.crewPlayerInvites.expiresAt, now),
      ),
    )
    .orderBy(asc(s.crewPlayerInvites.createdAt));
  if (!rows.length) return [];
  const eventIds = rows.flatMap((r) => (r.i.eventId ? [r.i.eventId] : []));
  const events = eventIds.length
    ? await db
        .select({ e: s.events, venue: s.venues.name })
        .from(s.events)
        .leftJoin(s.venues, eq(s.venues.id, s.events.venueId))
        .where(inArray(s.events.id, eventIds))
    : [];
  const labels = await labelCrews(
    db,
    userId,
    rows.map((r) => ({ crewId: r.crew.id, name: r.crew.name })),
  );
  return rows.map(({ i, crew, by, by2, asName }) => {
    const ev = events.find((x) => x.e.id === i.eventId);
    return {
      id: i.id,
      crewId: crew.id,
      crew: labels.get(crew.id) ?? crew.name,
      invitedBy: by2 ?? by,
      event:
        ev && ev.e.status === "scheduled" && ev.e.startsAt > now
          ? {
              id: ev.e.id,
              title: ev.e.title,
              when: formatWhen(ev.e.startsAt, crew.timezone),
              where: [ev.venue, ev.e.court].filter(Boolean).join(" · ") || null,
              open: !selfRsvpBlock(ev.e, now),
            }
          : null,
      asName: asName ?? null,
      expiresAt: i.expiresAt.toISOString(),
    };
  });
}

export type InviteAnswer = "join" | "join_in" | "not_now";

/** A free name for a new person: theirs, or with a number when another account's person has it. */
async function freeName(db: Queryable, crewId: string, name: string): Promise<string> {
  if (!(await nameTaken(db, crewId, name, null))) return name;
  for (let n = 2; n < 50; n++) {
    const candidate = `${name} (${n})`;
    if (!(await nameTaken(db, crewId, candidate, null))) return candidate;
  }
  return `${name} (${Date.now() % 1000})`;
}

/**
 * Answer a captain's invite at /me. Join puts the account on the crew's list: its existing person there
 * (restored if archived), else an unlinked person with exactly its name (linked, not duplicated), else a
 * new person from the profile. "join_in" also says in for the invite's game (the waitlist when full).
 * Not now just closes it; the captain only ever sees it lapse.
 */
export async function answerPlayerInvite(
  db: Db,
  userId: string,
  inviteId: string,
  answer: InviteAnswer,
  now = new Date(),
): Promise<{ crewId: string; personId: string | null; closed: string | null }> {
  return db.transaction(async (tx) => {
    const [i] = await tx
      .select()
      .from(s.crewPlayerInvites)
      .where(and(eq(s.crewPlayerInvites.id, inviteId), eq(s.crewPlayerInvites.userId, userId)));
    if (!i) throw new AccountError("That invite isn't yours.");
    if (!playerInviteOpen(i, now)) throw new AccountError("That invite isn't open anymore.");
    const close = (accepted: boolean) =>
      tx
        .update(s.crewPlayerInvites)
        .set({ answeredAt: now, accepted })
        .where(and(eq(s.crewPlayerInvites.id, i.id), isNull(s.crewPlayerInvites.answeredAt)))
        .returning({ id: s.crewPlayerInvites.id });
    if (answer === "not_now") {
      await close(false);
      return { crewId: i.crewId, personId: null, closed: null };
    }
    if (!(await close(true)).length) throw new AccountError("That invite isn't open anymore.");

    const profile = await getProfile(tx, userId);
    const [linked] = await tx
      .select()
      .from(s.people)
      .where(and(eq(s.people.crewId, i.crewId), eq(s.people.userId, userId)));
    let personId: string;
    let how: string;
    if (linked) {
      personId = linked.id;
      how = linked.archivedAt ? "Came back from an invite" : "Accepted an invite";
      if (linked.archivedAt) await tx.update(s.people).set({ archivedAt: null }).where(eq(s.people.id, linked.id));
    } else {
      // The person the captain said this is, if still free; else one with exactly their name.
      const [chosen] = i.personId
        ? await tx
            .select()
            .from(s.people)
            .where(and(eq(s.people.id, i.personId), eq(s.people.crewId, i.crewId), isNull(s.people.userId)))
        : [];
      const [sameName] = chosen
        ? [chosen]
        : await tx
            .select()
            .from(s.people)
            .where(
              and(
                eq(s.people.crewId, i.crewId),
                isNull(s.people.archivedAt),
                isNull(s.people.userId),
                sql`lower(${s.people.name}) = lower(${profile.displayName})`,
              ),
            )
            .limit(1);
      if (sameName) {
        personId = sameName.id;
        how = "Joined from an invite (linked to the person already on the list)";
        await tx.update(s.people).set({ userId, archivedAt: null }).where(eq(s.people.id, sameName.id));
        await applyProfileTo(tx, userId, personId);
      } else {
        const [p] = await tx
          .insert(s.people)
          .values({
            crewId: i.crewId,
            name: await freeName(tx, i.crewId, profile.displayName),
            positions: profile.positions,
            paymentHandle: profile.paymentHandle,
            showPaymentHandle: profile.paymentHandle ? profile.showPaymentHandle : false,
            userId,
            createdAt: now,
          })
          .returning();
        if (!p) throw new Error("insert returned no row");
        personId = p.id;
        how = "Joined from an invite";
      }
    }

    let rsvp = "";
    let closed: string | null = null;
    if (answer === "join_in" && i.eventId) {
      const [ev] = await tx.select().from(s.events).where(eq(s.events.id, i.eventId));
      // The same rule as every other answer a player gives: not once it started, was cancelled or RSVPs closed.
      const block = ev ? selfRsvpBlock(ev, now) : "started";
      if (block) closed = describeSelfRsvpBlock(block);
      if (ev && !block) {
        const answers = await tx.select().from(s.rsvps).where(eq(s.rsvps.eventId, ev.id));
        const mine = answers.find((r) => r.personId === personId);
        const status = selfRsvpStatus("in", {
          capacity: ev.capacity,
          inCount: answers.filter((r) => r.status === "in").length,
          current: mine?.status ?? null,
        });
        await tx
          .insert(s.rsvps)
          .values({
            eventId: ev.id,
            personId,
            status,
            setBy: "player",
            updatedAt: now,
            waitlistedAt: nextWaitlistedAt(mine, status, now),
          })
          .onConflictDoUpdate({
            target: [s.rsvps.eventId, s.rsvps.personId],
            set: { status, setBy: "player", updatedAt: now, waitlistedAt: nextWaitlistedAt(mine, status, now) },
          });
        await tx
          .update(s.events)
          .set({ version: sql`${s.events.version} + 1` })
          .where(eq(s.events.id, ev.id));
        rsvp = status === "in" ? ` · in for ${ev.title}` : ` · on the waitlist for ${ev.title}`;
      }
    }
    await logAsPlayer(tx, {
      crewId: i.crewId,
      personId,
      userId,
      command: "answer_player_invite",
      summary: `${how}${rsvp}`,
      now,
    });
    return { crewId: i.crewId, personId, closed };
  });
}

// ── One calendar feed for the account (Part B) ───────────────────────────

/** The account's calendar subscribe link, or null until they make one. */
export async function accountCalendarFeed(
  db: Queryable,
  userId: string,
  secret = playerLinkSecret(),
): Promise<string | null> {
  const [row] = await db
    .select({ token: s.profiles.calendarToken })
    .from(s.profiles)
    .where(eq(s.profiles.userId, userId));
  return row?.token ? accountCalendarUrl(secret, row.token) : null;
}

/** Make (or, with reset, replace) the account's calendar feed: every crew's games, crews joined later too. */
export async function setAccountCalendarFeed(
  db: Queryable,
  userId: string,
  reset: boolean,
  secret = playerLinkSecret(),
  now = new Date(),
): Promise<string> {
  const current = await accountCalendarFeed(db, userId, secret);
  if (current && !reset) return current;
  const nonce = newLinkNonce();
  await db
    .insert(s.profiles)
    .values({ userId, calendarToken: nonce, createdAt: now, updatedAt: now })
    .onConflictDoUpdate({ target: s.profiles.userId, set: { calendarToken: nonce, updatedAt: now } });
  return accountCalendarUrl(secret, nonce);
}
