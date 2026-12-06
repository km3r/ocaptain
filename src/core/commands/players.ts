/**
 * Player links (DESIGN §4, ADR 0008): each person can get a private URL
 * that shows their games and what they owe, and, where the RSVP mode is
 * "players", lets them answer for themselves. No login.
 *
 * Organizer side (admin): issue_player_link (also rotates), revoke_player_link,
 * get_player_link. Both sides: get_player_view (an organizer previews exactly
 * what the player sees). Player side only: set_my_rsvp.
 *
 * Privacy: a player sees other people's names and RSVP counts, never their
 * contact details, notes, shares or lineup category. A collector's payment
 * handle shows only if they opted in (showPaymentHandle), even when an
 * organizer previews.
 */
import { and, eq, inArray, isNull } from "drizzle-orm";
import { z } from "zod";
import { describeNeeds } from "@/domain/chatUpdate";
import { crewLook, resolveCover, type CrewLook } from "@/domain/look";
import { formatCents, paymentLink } from "@/domain/money";
import {
  describeSelfRsvpBlock,
  resolveRsvpMode,
  SELF_RSVP_CHOICES,
  selfRsvpBlock,
  selfRsvpStatus,
  type RsvpMode,
} from "@/domain/selfRsvp";
import { formatWhen } from "@/domain/time";
import type { RsvpStatus } from "@/domain/types";
import * as s from "@/db/schema";
import { dropPushSubscriptions } from "../push";
import { calendarFeedUrl, linkVersion, newLinkNonce, playerLinkSecret, playerLinkUrl } from "../player-links";
import {
  CommandError,
  defineConsequential,
  defineRead,
  defineWrite,
  notFound,
  requireScope,
  type RunContext,
} from "./core";
import { chargeViews } from "./money";
import { resolvePerson, type PersonRow } from "./resolve";
import { setRsvps } from "./rsvps";
import { eventId, optText, personRef } from "./schemas";
import { coverageOf, loadEventBundles, type EventBundle } from "./views";

// ── Links ────────────────────────────────────────────────────────────────

export interface PlayerLink {
  personId: string;
  name: string;
  url: string;
}

const secretOf = (ctx: Pick<RunContext, "playerLinkSecret">) => playerLinkSecret(ctx.playerLinkSecret);

export const getPlayerLink = defineRead({
  name: "get_player_link",
  title: "Get player links",
  description:
    "The private player-link URL for one person, or for everyone who has one (omit person). Send each person only their own link: anyone holding it can see their games and answer for them. Needs the admin scope.",
  scope: "read",
  input: z.object({ person: personRef.optional() }),
  async run(ctx, input): Promise<{ links: PlayerLink[] }> {
    requireScope(ctx, "admin", "Reading player links");
    const secret = secretOf(ctx);
    const link = (p: PersonRow, nonce: string) => ({ personId: p.id, name: p.name, url: playerLinkUrl(secret, nonce) });
    if (input.person) {
      const p = await resolvePerson(ctx.db, ctx.crewId, input.person);
      if (!p.playerToken || p.archivedAt)
        throw new CommandError(
          "rejected",
          `${p.name} has no player link.`,
          undefined,
          `Create one with issue_player_link (person "${p.id}").`,
        );
      return { links: [link(p, p.playerToken)] };
    }
    const rows = await ctx.db
      .select()
      .from(s.people)
      .where(and(eq(s.people.crewId, ctx.crewId), isNull(s.people.archivedAt)));
    return {
      links: rows
        .flatMap((p) => (p.playerToken ? [link(p, p.playerToken)] : []))
        .sort((a, z) => a.name.localeCompare(z.name)),
    };
  },
});

interface LinkPlan {
  personId: string;
  name: string;
  /** issue: an existing link is replaced (the old URL stops working). */
  replaces: boolean;
  /** Also disconnect the account that signed in as them (claimed the link). */
  unlinkAccount: boolean;
}

/**
 * Replacing or turning off a link cuts everything that came from it (ADR 0008): the calendar feed
 * the link holder could see or make, and, if the organizer asks, the account that claimed it.
 * No undo: making a link again is one tap, and an undo would bring back a link turned off because
 * it leaked.
 */
async function setLinkNonce(
  ctx: RunContext,
  p: PersonRow,
  from: string | null,
  to: string | null,
  cut: { unlinkAccount: boolean },
) {
  const r = await ctx.db
    .update(s.people)
    .set({
      playerToken: to,
      ...(from !== null ? { calendarToken: null } : {}),
      ...(cut.unlinkAccount ? { userId: null } : {}),
    })
    .where(
      and(
        eq(s.people.id, p.id),
        eq(s.people.crewId, ctx.crewId),
        from === null ? isNull(s.people.playerToken) : eq(s.people.playerToken, from),
      ),
    )
    .returning({ id: s.people.id });
  if (!r.length) throw new CommandError("conflict", `${p.name}'s link changed just now. Reload and try again.`);
  // Notifications that came through the old link stop with it, like its calendar feed (ADR 0016).
  if (from !== null) await dropPushSubscriptions(ctx.db, p.id, "link");
  if (cut.unlinkAccount) await dropPushSubscriptions(ctx.db, p.id, "account");
}

/** What else stops (or doesn't) when an existing link goes, in words for the preview. */
function cutWords(p: PersonRow, unlinkAccount: boolean): string {
  const parts: string[] = [];
  if (p.calendarToken) parts.push(" Their calendar subscription from it stops too; they can make a new one.");
  if (p.userId)
    parts.push(
      unlinkAccount
        ? ` The account that signed in as ${p.name} is unlinked too.`
        : ` The account that signed in as ${p.name} keeps access (at /me). Unlink it too if that isn't really them.`,
    );
  return parts.join("");
}

const linkInput = z.object({
  person: personRef,
  unlinkAccount: z
    .boolean()
    .default(false)
    .describe("Also disconnect the account that signed in as this person (claimed the link). Ask the user first."),
});

export const issuePlayerLink = defineConsequential({
  name: "issue_player_link",
  title: "Create or replace a player link",
  description:
    "Give a person a private player link, or replace theirs (the old URL and the calendar feed made from it stop working at once, e.g. if it was shared by mistake). If someone signed in as the person with the old link, the preview says so: pass unlinkAccount to cut that too. Preview first, then confirm. Afterwards get the URL with get_player_link. Can't be undone; replace or turn off the link instead. Needs the admin scope.",
  scope: "admin",
  destructive: false,
  input: linkInput,
  async plan(ctx, input) {
    const p = await resolvePerson(ctx.db, ctx.crewId, input.person);
    if (p.archivedAt) throw new CommandError("rejected", `${p.name} is archived. Restore them first.`);
    const replaces = p.playerToken !== null;
    const unlinkAccount = replaces && input.unlinkAccount && p.userId !== null;
    return {
      targetVersion: `${linkVersion(p.playerToken)}:${p.userId ?? ""}`,
      changes: { personId: p.id, name: p.name, replaces, unlinkAccount } satisfies LinkPlan,
      summary: replaces
        ? `Replace ${p.name}'s player link. The old link stops working.${cutWords(p, unlinkAccount)}`
        : `Create a player link for ${p.name}.`,
    };
  },
  async apply(ctx, input, plan) {
    const p = await resolvePerson(ctx.db, ctx.crewId, input.person);
    await setLinkNonce(ctx, p, p.playerToken, newLinkNonce(), plan.changes);
    return {
      result: {
        personId: p.id,
        name: p.name,
        hasPlayerLink: true,
        replaced: plan.changes.replaces,
        accountUnlinked: plan.changes.unlinkAccount,
      },
      summary: plan.changes.replaces ? `Replaced ${p.name}'s player link` : `Created a player link for ${p.name}`,
    };
  },
});

export const revokePlayerLink = defineConsequential({
  name: "revoke_player_link",
  title: "Turn off a player link",
  description:
    "Turn off a person's player link: the URL and the calendar feed made from it stop working at once. Their RSVPs and money stay. If someone signed in as the person with the link, the preview says so: pass unlinkAccount to cut that too. Preview first, then confirm. Can't be undone; issue a new link instead. Needs the admin scope.",
  scope: "admin",
  destructive: true,
  input: linkInput,
  async plan(ctx, input) {
    const p = await resolvePerson(ctx.db, ctx.crewId, input.person);
    if (!p.playerToken) throw new CommandError("rejected", `${p.name} has no player link.`);
    const unlinkAccount = input.unlinkAccount && p.userId !== null;
    return {
      targetVersion: `${linkVersion(p.playerToken)}:${p.userId ?? ""}`,
      changes: { personId: p.id, name: p.name, replaces: false, unlinkAccount } satisfies LinkPlan,
      summary: `Turn off ${p.name}'s player link. It stops working at once; RSVPs and money stay.${cutWords(p, unlinkAccount)}`,
    };
  },
  async apply(ctx, input, plan) {
    const p = await resolvePerson(ctx.db, ctx.crewId, input.person);
    await setLinkNonce(ctx, p, p.playerToken, null, plan.changes);
    return {
      result: { personId: p.id, name: p.name, hasPlayerLink: false, accountUnlinked: plan.changes.unlinkAccount },
      summary: `Turned off ${p.name}'s player link`,
    };
  },
});

// ── What a player sees ───────────────────────────────────────────────────

export interface PlayerEvent {
  id: string;
  title: string;
  /** Cover emoji: the event's, its series', or the crew's (ADR 0015). */
  cover: string;
  kind: s.SeriesKind;
  series: string | null;
  /** Crew-local, e.g. "Sat 12/5 · 10:00 am". */
  when: string;
  startsAt: string;
  endsAt: string | null;
  /** "Rec Center · Court 2" */
  where: string | null;
  address: string | null;
  mapUrl: string | null;
  opponent: string | null;
  chat: { url: string; label: string } | null;
  cancelled: boolean;
  rsvpMode: RsvpMode;
  /** The player can answer here. */
  canRsvp: boolean;
  /** Why not, in words (null when they can). */
  blocked: string | null;
  /** "invited" = on the roster, not answered yet. Null = not asked. */
  myStatus: RsvpStatus | null;
  myNote: string | null;
  counts: { in: number; maybe: number; waitlist: number };
  capacity: number | null;
  /** Open spots under the capacity (0 = full, so "in" joins the waitlist); null without a capacity. */
  spotsLeft: number | null;
  /** What the court still needs from who's in, e.g. ["1 S", "1 MB"] (counts only). Empty when covered, over, or nobody's in yet. */
  needs: string[];
  /** `me`'s place on the waitlist (1 = next in), or null. */
  waitlistPlace: number | null;
  /** Names only, never contact details or notes. */
  whoIsIn: string[];
  /** Crew-local close time for self-RSVP, if set. */
  rsvpCloses: string | null;
  /** This player's cost for the event: "$12 · paid", "$12 to pay", "Est. $12". */
  cost: string | null;
  version: number;
}

export interface PlayerMoneyLine {
  chargeId: string;
  kind: "owed" | "estimate";
  /** "Saturday 4s · court rental" */
  title: string;
  amountCents: number;
  /** Estimates carry "Est." in `amount`. */
  amount: string;
  /** Payment handle only if the collector opted in. */
  collector: { name: string; paymentHandle: string | null } | null;
  /** "Pay Maya", or when an estimate becomes final. */
  note: string;
  /** Owed lines with a Venmo collector who shows their handle: Venmo's pay screen, amount filled in (Q8). */
  payUrl: string | null;
  /** The player said "I sent it" (claim_paid, M7); still owed until the organizer marks it paid. */
  claimedAt: string | null;
  chat: { url: string; label: string } | null;
}

export interface PlayerView {
  crewName: string;
  /** The crew's emoji and decorative colour, defaults filled in (ADR 0015). */
  look: CrewLook;
  /** `hasAccount`: someone signed in as this person (ADR 0011). */
  person: { id: string; name: string; greeting: string; hasAccount: boolean };
  days: number;
  events: PlayerEvent[];
  money: { owedCents: number; owed: string; lines: PlayerMoneyLine[] };
  /** Push notification kinds the crew allows (ADR 0016); the player turns them on per device. */
  pushKinds: s.PushKind[];
  /**
   * The person's read-only calendar subscribe link, null until they make one.
   * Only when the player is asking (a link or their account), never to organizers or agents.
   */
  calendarFeed?: CalendarFeed | null;
}

export interface CalendarFeed {
  /** https URL, for "add calendar from URL" (Google Calendar). */
  url: string;
  /** The same as webcal://, which opens Apple Calendar and Outlook directly. */
  webcal: string;
}

function calendarFeed(ctx: Pick<RunContext, "playerLinkSecret">, nonce: string): CalendarFeed {
  const url = calendarFeedUrl(secretOf(ctx), nonce);
  return { url, webcal: url.replace(/^https?:/, "webcal:") };
}

/** How far back an event still shows (it's probably still on). */
export const RECENT_MS = 3 * 3600_000;

/** Upcoming events for a person, with what decides whether each one is theirs. */
async function candidateEvents(ctx: RunContext, me: PersonRow, q: { days: number } | { eventId: string }) {
  const bundles =
    "eventId" in q
      ? await loadEventBundles(ctx.db, ctx.crewId, { ids: [q.eventId], includeCancelled: true })
      : await loadEventBundles(ctx.db, ctx.crewId, {
          from: new Date(ctx.now.getTime() - RECENT_MS),
          to: new Date(ctx.now.getTime() + q.days * 86_400_000),
          includeCancelled: true,
        });
  const seriesIds = [...new Set(bundles.flatMap((b) => (b.ev.seriesId ? [b.ev.seriesId] : [])))];
  const roster = seriesIds.length
    ? await ctx.db.select().from(s.seriesRoster).where(inArray(s.seriesRoster.seriesId, seriesIds))
    : [];
  return bundles.flatMap((b) => {
    const mine = b.rsvps.find((r) => r.personId === me.id);
    const seriesRoster = roster.filter((r) => r.seriesId === b.ev.seriesId);
    const rosterRole = seriesRoster.find((r) => r.personId === me.id)?.role;
    const mode = resolveRsvpMode(b.ev.rsvpMode, b.series?.rsvpMode, ctx.crew.rsvpMode);
    // Theirs if they answered, they're on the roster, or it's a players-mode event with no roster (open to the crew).
    const openToAll = mode === "players" && seriesRoster.length === 0;
    if (!mine && !rosterRole && !openToAll) return [];
    if (b.ev.status === "cancelled" && !(mine && mine.status !== "out")) return [];
    return [{ b, mine, rosterRole, mode }];
  });
}

async function playerView(
  ctx: RunContext,
  me: PersonRow,
  q: { days: number } | { eventId: string },
): Promise<PlayerView> {
  const tz = ctx.crew.timezone;
  const money = (n: number) => formatCents(n, ctx.crew.currency);
  const [candidates, myRoster, people, unpaid, drafts] = await Promise.all([
    candidateEvents(ctx, me, q),
    ctx.db.select().from(s.seriesRoster).where(eq(s.seriesRoster.personId, me.id)),
    ctx.db.select().from(s.people).where(eq(s.people.crewId, ctx.crewId)),
    ctx.db
      .select({ chargeId: s.chargeShares.chargeId })
      .from(s.chargeShares)
      .where(and(eq(s.chargeShares.personId, me.id), isNull(s.chargeShares.paidAt))),
    ctx.db
      .select()
      .from(s.charges)
      .where(and(eq(s.charges.crewId, ctx.crewId), eq(s.charges.status, "draft"))),
  ]);
  const onRoster = new Map(myRoster.map((r) => [r.seriesId, r.role]));
  const personById = new Map(people.map((p) => [p.id, p]));

  // Charges that matter to this person: their unpaid shares, and drafts they'd be part of.
  const draftEvents = drafts.flatMap((c) => (c.eventId ? [c.eventId] : []));
  const [myRsvps, draftEventRows] = await Promise.all([
    ctx.db.select().from(s.rsvps).where(eq(s.rsvps.personId, me.id)),
    draftEvents.length ? ctx.db.select().from(s.events).where(inArray(s.events.id, draftEvents)) : [],
  ]);
  const myStatusAt = new Map(myRsvps.map((r) => [r.eventId, r.status]));
  const evById = new Map(draftEventRows.map((e) => [e.id, e]));
  const inDraft = (c: (typeof drafts)[number]): boolean => {
    if (c.collectorPersonId === me.id || c.splitKind === "custom") return false;
    const ev = c.eventId ? evById.get(c.eventId) : undefined;
    if (c.splitOver === "attendees") return !!ev && ev.status === "scheduled" && myStatusAt.get(ev.id) === "in";
    const seriesId = c.seriesId ?? ev?.seriesId;
    return c.splitOver === "roster" && !!seriesId && onRoster.get(seriesId) === "regular";
  };
  const draftIds = drafts.filter(inDraft).map((c) => c.id);
  const ids = [...new Set([...unpaid.map((u) => u.chargeId), ...draftIds])];
  const views = ids.length ? await chargeViews(ctx, { ids }) : [];

  const collectorOf = (id: string | undefined) => {
    const p = id ? personById.get(id) : undefined;
    return p ? { name: p.name, paymentHandle: p.showPaymentHandle ? p.paymentHandle : null } : null;
  };
  const lines: PlayerMoneyLine[] = views.flatMap((v): PlayerMoneyLine[] => {
    const collector = collectorOf(v.collector?.id);
    const title = `${v.owner.title} · ${v.label.toLowerCase()}`;
    if (v.status === "final") {
      const share = v.shares.find((x) => x.personId === me.id && !x.paid);
      if (!share || share.collector) return [];
      return [
        {
          chargeId: v.id,
          kind: "owed",
          title,
          amountCents: share.amountCents,
          amount: share.amount,
          collector,
          note: collector ? `Pay ${collector.name}` : "Pay the organizer",
          payUrl: paymentLink(collector?.paymentHandle, share.amountCents, title, ctx.crew.currency),
          claimedAt: share.claimedAt,
          chat: v.chat,
        },
      ];
    }
    const each = v.estimate?.eachCents;
    if (each === null || each === undefined) return [];
    const ev = v.owner.kind === "event" ? evById.get(v.owner.id) : undefined;
    const closes = ev?.rsvpDeadline && ev.rsvpDeadline > ctx.now ? formatWhen(ev.rsvpDeadline, tz) : null;
    return [
      {
        chargeId: v.id,
        kind: "estimate",
        title,
        amountCents: each,
        amount: `Est. ${money(each)}`,
        collector,
        note: closes ? `Final when RSVPs close ${closes}` : "Final once the organizer locks it in",
        payUrl: null,
        claimedAt: null,
        chat: v.chat,
      },
    ];
  });
  const owedCents = lines.filter((l) => l.kind === "owed").reduce((n, l) => n + l.amountCents, 0);

  const events = candidates.map((c) => playerEvent(ctx, c.b, me, c.mode, c.mine, c.rosterRole));

  return {
    crewName: ctx.crew.name,
    look: crewLook(ctx.crew),
    person: {
      id: me.id,
      name: me.name,
      greeting: me.nickname ?? me.name.split(/\s+/)[0] ?? me.name,
      hasAccount: me.userId !== null,
    },
    days: "days" in q ? q.days : 0,
    pushKinds: s.PUSH_KINDS.filter((k) => !ctx.crew.pushOff.includes(k)),
    events,
    money: { owedCents, owed: money(owedCents), lines },
    ...(ctx.actor.kind === "player"
      ? { calendarFeed: me.calendarToken ? calendarFeed(ctx, me.calendarToken) : null }
      : {}),
  };
}

/**
 * One event as a player sees it. `me` is who's answering: null on a shared
 * RSVP link before anyone picks a name. `ownShares: false` leaves out what
 * `me` personally owes and their RSVP notes (a shared link isn't private to
 * them, and whoever picked the name is often someone else, ADR 0013).
 */
export function playerEvent(
  ctx: RunContext,
  b: EventBundle,
  me: PersonRow | null,
  mode: RsvpMode,
  mine: EventBundle["rsvps"][number] | undefined,
  rosterRole: "regular" | "sub" | undefined,
  { ownShares = true }: { ownShares?: boolean } = {},
): PlayerEvent {
  const { ev } = b;
  const money = (n: number) => formatCents(n, ctx.crew.currency);
  const block = selfRsvpBlock(
    { mode, status: ev.status, startsAt: ev.startsAt, rsvpDeadline: ev.rsvpDeadline },
    ctx.now,
  );
  const count = (st: RsvpStatus) => b.rsvps.filter((r) => r.status === st).length;
  const chatUrl = ev.chatUrl ?? b.series?.chatUrl ?? null;

  let cost: string | null = null;
  for (const c of b.charges) {
    const share = me && ownShares ? c.shares.find((x) => x.personId === me.id) : undefined;
    if (c.status === "final" && share) cost = `${money(share.amountCents)} · ${share.paidAt ? "paid" : "to pay"}`;
    else if (c.status === "draft" && !cost && c.splitKind === "per_head" && c.perHeadCents !== null)
      cost = `${money(c.perHeadCents)} each`;
    else if (c.status === "draft" && !cost && c.splitKind === "even" && c.splitOver === "attendees") {
      const n = count("in") + (mine?.status === "in" ? 0 : 1);
      // What one more player would pay; exact once finalized.
      cost = `Est. ${money(Math.ceil(c.totalCents / Math.max(n, 1)))} each`;
    }
  }

  return {
    id: ev.id,
    title: ev.title,
    cover: resolveCover(ev.coverEmoji, b.series?.coverEmoji, ctx.crew.emoji),
    kind: ev.kind,
    series: b.series?.name ?? null,
    when: formatWhen(ev.startsAt, ctx.crew.timezone),
    startsAt: ev.startsAt.toISOString(),
    endsAt: ev.endsAt?.toISOString() ?? null,
    where: [b.venue?.name, ev.court].filter(Boolean).join(" · ") || null,
    address: b.venue?.address ?? null,
    mapUrl: b.venue?.mapUrl ?? null,
    opponent: ev.opponent,
    chat: chatUrl ? { url: chatUrl, label: ev.chatLabel ?? b.series?.chatLabel ?? "Chat" } : null,
    cancelled: ev.status === "cancelled",
    rsvpMode: mode,
    canRsvp: block === null,
    blocked: block ? describeSelfRsvpBlock(block) : null,
    myStatus: mine?.status ?? (rosterRole === "regular" ? "invited" : null),
    myNote: ownShares ? (mine?.note ?? null) : null,
    counts: { in: count("in"), maybe: count("maybe"), waitlist: count("waitlist") },
    capacity: ev.capacity,
    spotsLeft: ev.capacity === null ? null : Math.max(0, ev.capacity - count("in")),
    needs: (() => {
      const cov = ev.status === "scheduled" && ev.startsAt.getTime() > ctx.now.getTime() ? coverageOf(b) : null;
      // With nobody in yet, "need everyone" says nothing.
      return cov && cov.inCount > 0 ? describeNeeds(cov) : [];
    })(),
    waitlistPlace:
      mine?.status === "waitlist"
        ? b.rsvps
            .filter((r) => r.status === "waitlist")
            .sort((a, z) => a.updatedAt.getTime() - z.updatedAt.getTime())
            .findIndex((r) => r.personId === mine.personId) + 1
        : null,
    whoIsIn: b.rsvps
      .filter((r) => r.status === "in")
      .map((r) => r.person.name)
      .sort((a, z) => a.localeCompare(z)),
    rsvpCloses: ev.rsvpDeadline ? formatWhen(ev.rsvpDeadline, ctx.crew.timezone) : null,
    cost,
    version: ev.version,
  };
}

/** The person a call is about: a player only ever gets themselves. */
async function subject(ctx: RunContext, ref: string | undefined): Promise<PersonRow> {
  const actor = ctx.actor;
  if (actor.kind === "player") {
    const me = await resolvePerson(ctx.db, ctx.crewId, actor.personId);
    if (ref !== undefined && ref !== me.id)
      throw new CommandError("forbidden", "A player link only shows its own person.");
    return me;
  }
  if (!ref) throw new CommandError("invalid_input", "Pass person: whose player view to show.");
  return resolvePerson(ctx.db, ctx.crewId, ref);
}

export const getPlayerView = defineRead({
  name: "get_player_view",
  title: "See a player's view",
  description:
    "Exactly what a person sees on their player link: their games in the next `days` (whether they can RSVP there, or the organizer tracks it), who's in by name, and what they owe or will owe (estimates say 'Est.'). Use it to answer \"what does Jordan see?\" or to check before sending someone their link.",
  scope: "read",
  forPlayers: true,
  input: z.object({
    person: personRef
      .optional()
      .describe("Required for organizers and agents; a player link always shows its own person"),
    days: z.number().int().min(1).max(60).default(14),
  }),
  async run(ctx, input): Promise<PlayerView> {
    return playerView(ctx, await subject(ctx, input.person), { days: input.days });
  },
});

export const setMyRsvp = defineWrite({
  name: "set_my_rsvp",
  title: "Answer for myself",
  description:
    "A player answers in, maybe or out for one event on their own link, where the RSVP mode is players. 'In' on a full event joins the waitlist. Player links only; organizers and agents use set_rsvps.",
  scope: "rsvp",
  forPlayers: true,
  idempotent: true,
  destructive: false,
  input: z.object({
    eventId,
    status: z.enum(SELF_RSVP_CHOICES),
    note: optText(200).describe('e.g. "late, 7:30"; null clears'),
  }),
  async run(ctx, input) {
    const actor = ctx.actor;
    if (actor.kind !== "player")
      throw new CommandError("forbidden", "set_my_rsvp is for player links.", undefined, "Use set_rsvps instead.");
    const me = await resolvePerson(ctx.db, ctx.crewId, actor.personId);
    const [c] = await candidateEvents(ctx, me, { eventId: input.eventId });
    if (!c) throw notFound("Event");
    const { b, mode } = c;
    const block = selfRsvpBlock(
      { mode, status: b.ev.status, startsAt: b.ev.startsAt, rsvpDeadline: b.ev.rsvpDeadline },
      ctx.now,
    );
    if (block) throw new CommandError("rejected", describeSelfRsvpBlock(block));
    const mine = b.rsvps.find((r) => r.personId === me.id);
    const status = selfRsvpStatus(input.status, {
      capacity: b.ev.capacity,
      inCount: b.rsvps.filter((r) => r.status === "in").length,
      current: mine?.status ?? null,
    });
    const out = await setRsvps.run(ctx, {
      eventId: b.ev.id,
      rsvps: [{ person: me.id, status, ...(input.note === undefined ? {} : { note: input.note }) }],
    });
    const event = (await playerView(ctx, me, { eventId: b.ev.id })).events[0];
    return {
      result: { event: event ?? null, status, waitlisted: input.status === "in" && status === "waitlist" },
      summary: out.summary,
      ...(out.undo === undefined ? {} : { undo: out.undo }),
      ...(out.noop ? { noop: true } : {}),
    };
  },
  undo: (ctx, data) => {
    if (!setRsvps.undo) throw new Error("set_rsvps lost its undo");
    return setRsvps.undo(ctx, data);
  },
});

export const setMyCalendarFeed = defineWrite({
  name: "set_my_calendar_feed",
  title: "My calendar subscribe link",
  description:
    "A player makes (or, with reset, replaces) a read-only link their calendar app subscribes to: their games for the next 60 days. It can't RSVP. Player links and accounts only.",
  scope: "rsvp",
  forPlayers: true,
  idempotent: false,
  destructive: false,
  input: z.object({ reset: z.boolean().default(false) }),
  async run(ctx, input) {
    const actor = ctx.actor;
    if (actor.kind !== "player") throw new CommandError("forbidden", "Calendar links are made by the player.");
    const me = await resolvePerson(ctx.db, ctx.crewId, actor.personId);
    if (me.calendarToken && !input.reset)
      return { result: calendarFeed(ctx, me.calendarToken), summary: "Calendar link unchanged", noop: true };
    const nonce = newLinkNonce();
    await ctx.db.update(s.people).set({ calendarToken: nonce }).where(eq(s.people.id, me.id));
    return {
      result: calendarFeed(ctx, nonce),
      summary: me.calendarToken ? "Reset their calendar subscribe link" : "Made a calendar subscribe link",
      secret: true,
    };
  },
});
