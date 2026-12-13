/**
 * Community, the crew side (ADR 0017, Part D): people the organizer has played with, people from their other
 * crews, and invites. Reading beyond this crew needs the opt-in `community` scope (agents get it only if the
 * organizer ticks it); organizers in the UI have it.
 *
 * Privacy: a suggestion carries a name, emoji, positions, "happy to sub" and the plain facts of games the
 * organizer was at themselves. Never contact details, `lineupCategory`, notes, other crews' RSVPs, or
 * crews the organizer isn't in. Who said "not now" is never shown: an invite is open, or it lapsed.
 */
import { and, asc, desc, eq, gt, inArray, isNull, ne } from "drizzle-orm";
import { z } from "zod";
import type { Position } from "@/domain/formats";
import * as s from "@/db/schema";
import { labelCrews } from "../account";
import { noteQueued } from "../push";
import {
  canReach,
  hiddenBetween,
  loadPlayedWith,
  MAX_OPEN_PLAYER_INVITES,
  PLAYER_INVITE_COOL_OFF_MS,
  PLAYER_INVITE_TTL_MS,
  playerInviteOpen,
  profileCards,
  type PlayerInviteRow,
} from "../community";
import { actorUserId, CommandError, defineRead, defineWrite, notFound, requireScope, type RunContext } from "./core";
import { coverageOf, loadEventBundles } from "./views";

/** The organizer behind the call: suggestions come from their own games. */
function organizer(ctx: RunContext, what: string): string {
  const userId = actorUserId(ctx.actor);
  if (!userId) throw new CommandError("forbidden", `${what} is for organizers and their agents.`);
  return userId;
}

export type InviteState =
  /** Invited and waiting: they haven't joined yet. */
  | { status: "invited"; inviteId: string; expiresAt: string; asName: string | null }
  /** The last invite lapsed: this crew can invite them again from `againFrom`. */
  | { status: "wait"; againFrom: string };

export interface PlayedWithSuggestion {
  /** What invite_player takes. */
  profileId: string;
  name: string;
  emoji: string | null;
  /** From their profile, best first. Empty = plays anywhere (or not said). */
  positions: Position[];
  openToSub: boolean;
  subNote: string | null;
  /** Games you were both in for, in the last 2 years. */
  playedTogether: number;
  /** e.g. "Oct 2026". */
  lastPlayed: string;
  /** The crews (yours) you played together in. */
  crews: string[];
  /** One line of facts: "Played together 9 times · last in Oct 2026 · Tuesday coed". */
  reason: string;
  /** Probably already on this crew's list without an account (same name, or the only one with that first name). */
  onList: OnList | null;
  invite: InviteState | null;
}

/** A person on this crew's list with no account: invite_player personId links the account to them on joining. */
export interface OnList {
  personId: string;
  name: string;
}

export interface CrewCopySuggestion {
  personId: string;
  name: string;
  positions: Position[];
  /** The other crew you organize that they're in. */
  crew: string;
  /** Set when they have a findable account: invite_player reaches their /me, which copying doesn't. */
  profileId: string | null;
  /** With profileId: probably already on this crew's list without an account. */
  onList: OnList | null;
  invite: InviteState | null;
}

export interface PeopleSuggestions {
  playedWith: PlayedWithSuggestion[];
  /** Without eventId only: people from the other crews you organize who aren't here (create_person copyFrom). */
  fromYourCrews: CrewCopySuggestion[];
  /** With eventId: what the game is short of; suggestions are only people happy to sub who'd fill it. */
  event?: { id: string; title: string; short: Position[]; needsPlayers: boolean };
  /** Active people on this crew's list without an account: who a suggestion might already be (invite_player personId). */
  unlinked: OnList[];
}

const firstWord = (name: string) => name.trim().split(/\s+/)[0]?.toLocaleLowerCase() ?? "";

/** Who on the list `name` probably is: exactly that name, else the only one with that first name. */
export function guessOnList(name: string, unlinked: readonly OnList[]): OnList | null {
  const lower = name.trim().toLocaleLowerCase();
  const exact = unlinked.find((p) => p.name.trim().toLocaleLowerCase() === lower);
  if (exact) return exact;
  const first = firstWord(name);
  const same = unlinked.filter((p) => firstWord(p.name) === first);
  return first && same.length === 1 ? (same[0] ?? null) : null;
}

/** Active people here without an account, by name. */
async function unlinkedHere(ctx: RunContext): Promise<OnList[]> {
  const rows = await ctx.db
    .select({ personId: s.people.id, name: s.people.name })
    .from(s.people)
    .where(and(eq(s.people.crewId, ctx.crewId), isNull(s.people.userId), isNull(s.people.archivedAt)))
    .orderBy(asc(s.people.name));
  return rows;
}

const month = (d: Date, tz: string) =>
  new Intl.DateTimeFormat("en-US", { month: "short", year: "numeric", timeZone: tz }).format(d);
const times = (n: number) => (n === 1 ? "once" : n === 2 ? "twice" : `${n} times`);

/** The state of this crew's invites to each account: open, or lapsed and cooling off. */
async function inviteStates(ctx: RunContext, userIds: readonly string[]): Promise<Map<string, InviteState>> {
  if (!userIds.length) return new Map();
  const rows = await ctx.db
    .select({ i: s.crewPlayerInvites, asName: s.people.name })
    .from(s.crewPlayerInvites)
    .leftJoin(s.people, eq(s.people.id, s.crewPlayerInvites.personId))
    .where(and(eq(s.crewPlayerInvites.crewId, ctx.crewId), inArray(s.crewPlayerInvites.userId, [...userIds])))
    .orderBy(desc(s.crewPlayerInvites.createdAt));
  const out = new Map<string, InviteState>();
  for (const { i, asName } of rows) {
    if (out.has(i.userId)) continue;
    const state = inviteState(i, ctx.now, asName);
    if (state) out.set(i.userId, state);
  }
  return out;
}

function inviteState(i: PlayerInviteRow, now: Date, asName: string | null): InviteState | null {
  if (playerInviteOpen(i, now))
    return { status: "invited", inviteId: i.id, expiresAt: i.expiresAt.toISOString(), asName };
  if (i.revokedAt || i.accepted) return null;
  // Lapsed or "not now": the same to the captain.
  const ended = i.answeredAt && i.answeredAt < i.expiresAt ? i.answeredAt : i.expiresAt;
  const again = new Date(ended.getTime() + PLAYER_INVITE_COOL_OFF_MS);
  return again > now ? { status: "wait", againFrom: again.toISOString() } : null;
}

/** Accounts already on this crew's list (archived people too: inviting them would bring them back). */
async function accountsHere(ctx: RunContext): Promise<Map<string, { archived: boolean }>> {
  const rows = await ctx.db
    .select({ userId: s.people.userId, archivedAt: s.people.archivedAt })
    .from(s.people)
    .where(eq(s.people.crewId, ctx.crewId));
  return new Map(rows.flatMap((r) => (r.userId ? [[r.userId, { archived: r.archivedAt !== null }] as const] : [])));
}

export const suggestPeople = defineRead({
  name: "suggest_people",
  title: "Suggest people to invite",
  description:
    "People the organizer you act for has played with in their own crews (both in for the same game, last 2 years) who chose to be findable and aren't in this crew, plus people from the other crews they organize. With eventId: only people happy to sub who play what the game is short of. Each has a plain reason (\"Played together 9 times · last in Oct 2026 · Tuesday coed\") and any open invite. onList is a guess that they're already on this crew's list without an account (a manual duplicate; unlinked lists everyone who could be): ask the user, then invite_player with that personId so joining links them instead of adding a second person. Invite with invite_player; copy someone from another crew with create_person copyFrom. Needs the community scope.",
  scope: "read",
  input: z.object({
    eventId: z
      .string()
      .optional()
      .describe("A game in this crew: suggest subs for what it's short of, instead of people to add"),
  }),
  async run(ctx, input): Promise<PeopleSuggestions> {
    requireScope(ctx, "community", "Suggesting people from beyond this crew");
    const me = organizer(ctx, "Suggestions");
    let event: PeopleSuggestions["event"];
    if (input.eventId) {
      const [b] = await loadEventBundles(ctx.db, ctx.crewId, { ids: [input.eventId] });
      if (!b) throw notFound("Event", "Use list_events to find upcoming games.");
      const cov = coverageOf(b);
      event = {
        id: b.ev.id,
        title: b.ev.title,
        short: (cov?.positions ?? []).filter((p) => p.short).map((p) => p.position),
        needsPlayers: !!cov && (cov.anySlots?.short === true || cov.inCount < cov.onCourt),
      };
    }

    const [played, here, unlinked] = await Promise.all([
      loadPlayedWith(ctx.db, me, ctx.now),
      accountsHere(ctx),
      unlinkedHere(ctx),
    ]);
    const fresh = played.filter((p) => !here.get(p.userId) || here.get(p.userId)?.archived);
    const cards = await profileCards(
      ctx.db,
      fresh.map((p) => p.userId),
    );
    const crewIds = [...new Set(fresh.flatMap((p) => p.crewIds))];
    const crewRows = crewIds.length
      ? await ctx.db.select({ id: s.crews.id, name: s.crews.name }).from(s.crews).where(inArray(s.crews.id, crewIds))
      : [];
    const labels = await labelCrews(
      ctx.db,
      me,
      crewRows.map((c) => ({ crewId: c.id, name: c.name })),
    );

    let playedWith: PlayedWithSuggestion[] = fresh.flatMap((p) => {
      const c = cards.get(p.userId);
      if (!c) return [];
      const crews = p.crewIds.map((id) => labels.get(id) ?? "").filter(Boolean);
      const lastPlayed = month(p.last, ctx.crew.timezone);
      return [
        {
          profileId: p.userId,
          name: c.name,
          emoji: c.emoji,
          positions: c.positions,
          openToSub: c.openToSub,
          subNote: c.subNote,
          playedTogether: p.count,
          lastPlayed,
          crews,
          reason: [`Played together ${times(p.count)}`, `last in ${lastPlayed}`, crews.join(", ")]
            .filter(Boolean)
            .join(" · "),
          onList: guessOnList(c.name, unlinked),
          invite: null,
        },
      ];
    });
    if (event) {
      const short = event.short;
      playedWith = playedWith.filter(
        (p) =>
          p.openToSub &&
          (short.length ? p.positions.length === 0 || p.positions.some((x) => short.includes(x)) : event.needsPlayers),
      );
      // Someone who plays the short position first comes first.
      playedWith.sort((a, z) => rank(a.positions, short) - rank(z.positions, short));
    }
    playedWith = playedWith.slice(0, 20);

    let fromYourCrews: CrewCopySuggestion[] = [];
    if (!event) fromYourCrews = await otherCrewPeople(ctx, me, here, unlinked);

    const states = await inviteStates(ctx, [
      ...playedWith.map((p) => p.profileId),
      ...fromYourCrews.flatMap((p) => (p.profileId ? [p.profileId] : [])),
    ]);
    for (const p of playedWith) p.invite = states.get(p.profileId) ?? null;
    for (const p of fromYourCrews) p.invite = p.profileId ? (states.get(p.profileId) ?? null) : null;
    return { playedWith, fromYourCrews, ...(event ? { event } : {}), unlinked };
  },
});

/** Where the first of `positions` that fills `short` sits (lower is better); people who play anywhere after. */
function rank(positions: readonly Position[], short: readonly Position[]): number {
  const i = positions.findIndex((p) => short.includes(p));
  return i === -1 ? 99 : i;
}

/** Active people in the other crews `me` organizes who aren't in this one (by account or by name). */
async function otherCrewPeople(
  ctx: RunContext,
  me: string,
  here: Map<string, { archived: boolean }>,
  unlinked: readonly OnList[],
): Promise<CrewCopySuggestion[]> {
  const rows = await ctx.db
    .select({ p: s.people, crewName: s.crews.name })
    .from(s.people)
    .innerJoin(s.crews, eq(s.crews.id, s.people.crewId))
    .innerJoin(s.crewMembers, and(eq(s.crewMembers.crewId, s.people.crewId), eq(s.crewMembers.userId, me)))
    .where(and(ne(s.people.crewId, ctx.crewId), isNull(s.people.archivedAt)));
  if (!rows.length) return [];
  const names = new Set(
    (
      await ctx.db
        .select({ name: s.people.name })
        .from(s.people)
        .where(and(eq(s.people.crewId, ctx.crewId), isNull(s.people.archivedAt)))
    ).map((p) => p.name.toLocaleLowerCase()),
  );
  const accounts = [...new Set(rows.flatMap((r) => (r.p.userId ? [r.p.userId] : [])))];
  const [cards, labels] = await Promise.all([
    profileCards(ctx.db, accounts),
    labelCrews(
      ctx.db,
      me,
      [...new Map(rows.map((r) => [r.p.crewId, r.crewName])).entries()].map(([crewId, name]) => ({ crewId, name })),
    ),
  ]);
  const hidden = accounts.length ? await hiddenBetween(ctx.db, me) : new Set<string>();
  const seen = new Set<string>();
  return rows
    .filter(({ p }) => {
      if (p.userId && (here.has(p.userId) || p.userId === me)) return false;
      const key = p.userId ?? `name:${p.name.toLocaleLowerCase()}`;
      if (names.has(p.name.toLocaleLowerCase()) || seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .map(({ p, crewName }) => {
      const card = p.userId ? cards.get(p.userId) : undefined;
      const invitable = !!p.userId && card?.findable !== "off" && !hidden.has(p.userId);
      return {
        personId: p.id,
        name: p.name,
        positions: p.positions,
        crew: labels.get(p.crewId) ?? crewName,
        profileId: invitable ? p.userId : null,
        onList: invitable ? guessOnList(p.name, unlinked) : null,
        invite: null,
      };
    })
    .sort((a, z) => a.name.localeCompare(z.name))
    .slice(0, 100);
}

export interface PlayerInviteView {
  inviteId: string;
  profileId: string;
  name: string;
  event: { id: string; title: string } | null;
  /** The person on the list they'll be linked to when they join (a manual duplicate), if the captain said so. */
  asName: string | null;
  expiresAt: string;
}

export const invitePlayer = defineWrite({
  name: "invite_player",
  title: "Invite someone to the crew",
  description:
    "Invite someone from suggest_people to this crew, optionally for one game (eventId). They see it at their My games (and get a notification if they turned those on) and choose to join or not; joining adds them to People, linked to their account, and with eventId says they're in. If they're already on the list without an account (suggest_people onList, or the user says so), pass that personId: joining links that person to their account, games and money kept, instead of adding a second one. You'll see \"invited\" until they join or it lapses (30 days, or when the game starts); a lapsed invite can't be repeated for 60 days. At most 10 open invites per organizer. Undo takes it back while unanswered. Needs the community and schedule scopes.",
  scope: "community",
  idempotent: false,
  destructive: false,
  input: z.object({
    profileId: z.string().min(1).describe("profileId from suggest_people"),
    eventId: z.string().optional().describe("An upcoming game in this crew they're invited to"),
    personId: z
      .string()
      .optional()
      .describe(
        "The person already on this crew's list (no account yet) who this is: joining links them instead of adding someone new",
      ),
  }),
  async run(ctx, input) {
    requireScope(ctx, "schedule", "Inviting people");
    const me = organizer(ctx, "Inviting people");
    const target = input.profileId;
    const [card] = [...(await profileCards(ctx.db, [target])).values()];
    // Unknown, unreachable and unfindable look the same: no account is confirmed to exist.
    if (!card || !(await canReach(ctx.db, me, target, ctx.now)))
      throw new CommandError(
        "not_found",
        "You can only invite people you've played with, or from your other crews, who can be found.",
        undefined,
        "Use suggest_people.",
      );
    const here = (await accountsHere(ctx)).get(target);
    if (here && !here.archived) throw new CommandError("rejected", `${card.name} is already in ${ctx.crew.name}.`);
    const state = (await inviteStates(ctx, [target])).get(target);
    if (state?.status === "invited")
      throw new CommandError("rejected", `${card.name} is already invited. It's waiting for them at My games.`);
    if (state?.status === "wait")
      throw new CommandError(
        "rejected",
        `You can invite ${card.name} again from ${new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: ctx.crew.timezone }).format(new Date(state.againFrom))}.`,
      );
    const open = await ctx.db
      .select({ id: s.crewPlayerInvites.id })
      .from(s.crewPlayerInvites)
      .where(
        and(
          eq(s.crewPlayerInvites.invitedBy, me),
          isNull(s.crewPlayerInvites.answeredAt),
          isNull(s.crewPlayerInvites.revokedAt),
          gt(s.crewPlayerInvites.expiresAt, ctx.now),
        ),
      );
    if (open.length >= MAX_OPEN_PLAYER_INVITES)
      throw new CommandError(
        "rejected",
        `You have ${MAX_OPEN_PLAYER_INVITES} invites waiting. Take one back, or wait for answers.`,
      );
    let asPerson: { id: string; name: string } | null = null;
    if (input.personId) {
      const [p] = await ctx.db
        .select()
        .from(s.people)
        .where(and(eq(s.people.id, input.personId), eq(s.people.crewId, ctx.crewId)));
      if (!p || p.archivedAt) throw notFound("Person", "Use list_people, or suggest_people unlinked.");
      if (p.userId) throw new CommandError("rejected", `${p.name} is already linked to an account.`);
      asPerson = { id: p.id, name: p.name };
    }
    let event: { id: string; title: string; startsAt: Date } | null = null;
    if (input.eventId) {
      const [ev] = await ctx.db
        .select()
        .from(s.events)
        .where(and(eq(s.events.id, input.eventId), eq(s.events.crewId, ctx.crewId)));
      if (!ev) throw notFound("Event");
      if (ev.status !== "scheduled" || ev.startsAt <= ctx.now)
        throw new CommandError("rejected", `${ev.title} isn't coming up anymore. Invite them to the crew instead.`);
      event = ev;
    }
    const ttl = new Date(ctx.now.getTime() + PLAYER_INVITE_TTL_MS);
    const expiresAt = event && event.startsAt < ttl ? event.startsAt : ttl;
    const [row] = await ctx.db
      .insert(s.crewPlayerInvites)
      .values({
        crewId: ctx.crewId,
        userId: target,
        invitedBy: me,
        eventId: event?.id ?? null,
        personId: asPerson?.id ?? null,
        createdAt: ctx.now,
        expiresAt,
      })
      .returning();
    if (!row) throw new Error("insert returned no row");
    // The invite row is its own notice queue (deliverInviteNotices).
    noteQueued(ctx.db);
    const result: PlayerInviteView = {
      inviteId: row.id,
      profileId: target,
      name: card.name,
      event: event ? { id: event.id, title: event.title } : null,
      asName: asPerson?.name ?? null,
      expiresAt: expiresAt.toISOString(),
    };
    const as = asPerson && asPerson.name !== card.name ? ` (as ${asPerson.name})` : "";
    return {
      result,
      summary: event ? `Invited ${card.name}${as} to ${event.title}` : `Invited ${card.name}${as} to the crew`,
      undo: { inviteId: row.id },
    };
  },
  async undo(ctx, data) {
    const { inviteId } = z.object({ inviteId: z.string() }).parse(data);
    return { summary: await revoke(ctx, inviteId) };
  },
});

async function revoke(ctx: RunContext, inviteId: string): Promise<string> {
  const [i] = await ctx.db
    .select()
    .from(s.crewPlayerInvites)
    .where(and(eq(s.crewPlayerInvites.id, inviteId), eq(s.crewPlayerInvites.crewId, ctx.crewId)));
  if (!i) throw notFound("Invite");
  const name = (await profileCards(ctx.db, [i.userId])).get(i.userId)?.name ?? "them";
  if (i.accepted) throw new CommandError("conflict", `${name} already joined. Archive them on People instead.`);
  if (!playerInviteOpen(i, ctx.now)) throw new CommandError("rejected", `The invite to ${name} isn't open anymore.`);
  await ctx.db
    .update(s.crewPlayerInvites)
    .set({ revokedAt: ctx.now })
    .where(and(eq(s.crewPlayerInvites.id, i.id), isNull(s.crewPlayerInvites.answeredAt)));
  return `Took back the invite to ${name}`;
}

export const revokePlayerInvite = defineWrite({
  name: "revoke_player_invite",
  title: "Take back an invite",
  description:
    "Take back an invite to someone who hasn't answered (inviteId from suggest_people or get_crew playerInvites). It disappears from their My games. You can invite them again any time.",
  scope: "schedule",
  idempotent: false,
  destructive: false,
  input: z.object({ inviteId: z.string().min(1) }),
  async run(ctx, input) {
    const summary = await revoke(ctx, input.inviteId);
    return { result: { inviteId: input.inviteId, revoked: true }, summary };
  },
});

/** Open invites from this crew (get_crew), names only. */
export async function openPlayerInvites(ctx: RunContext): Promise<PlayerInviteView[]> {
  const rows = await ctx.db
    .select({ i: s.crewPlayerInvites, title: s.events.title, asName: s.people.name })
    .from(s.crewPlayerInvites)
    .leftJoin(s.events, eq(s.events.id, s.crewPlayerInvites.eventId))
    .leftJoin(s.people, eq(s.people.id, s.crewPlayerInvites.personId))
    .where(
      and(
        eq(s.crewPlayerInvites.crewId, ctx.crewId),
        isNull(s.crewPlayerInvites.answeredAt),
        isNull(s.crewPlayerInvites.revokedAt),
        gt(s.crewPlayerInvites.expiresAt, ctx.now),
      ),
    )
    .orderBy(desc(s.crewPlayerInvites.createdAt));
  const cards = await profileCards(
    ctx.db,
    rows.map((r) => r.i.userId),
  );
  return rows.map(({ i, title, asName }) => ({
    inviteId: i.id,
    profileId: i.userId,
    name: cards.get(i.userId)?.name ?? "Someone",
    event: i.eventId && title ? { id: i.eventId, title } : null,
    asName: asName ?? null,
    expiresAt: i.expiresAt.toISOString(),
  }));
}
