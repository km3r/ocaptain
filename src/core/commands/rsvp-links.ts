/**
 * Shared RSVP links (ADR 0013): one link per event or per series, and one for
 * the whole crew (ADR 0014: every upcoming game not hidden from it), made for
 * the group chat. Whoever opens it picks their name (or adds it) and answers
 * for the events on it, until each starts or its RSVP deadline passes. It's an
 * honor system on purpose: anyone holding the link can answer for anyone listed.
 * Personal player links (ADR 0008) stay the private option.
 *
 * Always on (ADR 0018): every event, series (unless archived) and crew has its
 * link; a row gets its nonce the first time the link is asked for. Not sharing
 * a link is how you don't use it. URLs carry a readable slug before the token.
 *
 * Organizer side (admin): get_rsvp_link, issue_rsvp_link (replaces),
 * revoke_rsvp_link (deprecated: replaces too). Both sides: get_rsvp_link_view
 * (an organizer previews the page). Link side only: answer_by_link, join_by_link.
 *
 * Privacy: the page shows names and counts, like a player link, and never
 * anyone's contact details, notes, lineup category or what they personally owe.
 */
import { and, eq, gte, inArray, isNull, max, ne } from "drizzle-orm";
import { z } from "zod";
import { crewLook, type CrewLook } from "@/domain/look";
import { crewLinkSlug, eventLinkSlug, seriesLinkSlug } from "@/domain/linkSlug";
import { describeSelfRsvpBlock, SELF_RSVP_CHOICES, selfRsvpBlock, selfRsvpStatus } from "@/domain/selfRsvp";
import * as s from "@/db/schema";
import {
  ensureRsvpLinkNonce,
  linkVersion,
  newLinkNonce,
  playerLinkSecret,
  rsvpLinkUrl,
  type RsvpLinkKind,
} from "../player-links";
import { dropSharedLinkSubscriptions, queueCaptains } from "../push";
import {
  CommandError,
  defineConsequential,
  defineRead,
  defineWrite,
  notFound,
  requireScope,
  type RunContext,
} from "./core";
import { createPerson } from "./people";
import { playerEvent, RECENT_MS, type PlayerEvent } from "./players";
import { loadEvent, loadSeries, type EventRow, type PersonRow } from "./resolve";
import { setRsvps } from "./rsvps";
import { optText } from "./schemas";
import { loadEventBundles, type EventBundle } from "./views";

/** A series link lists the whole rest of the series (review 2026-12-10), up to this many games. */
const SERIES_LINK_MAX_EVENTS = 100;
/** How far ahead the crew link lists games (ADR 0014), and how many at most. */
export const CREW_LINK_DAYS = 30;
const CREW_LINK_MAX_EVENTS = 30;

const target = {
  eventId: z.string().min(1).optional().describe("Event id (from list_events). Pass one of eventId, seriesId or crew."),
  seriesId: z
    .string()
    .min(1)
    .optional()
    .describe("Series id (from list_series). Pass one of eventId, seriesId or crew."),
  crew: z
    .boolean()
    .optional()
    .describe(
      "true: the crew's own link, which lists every upcoming game (next 30 days), except events and series hidden from it (hideFromCrewLink on update_event / update_series).",
    ),
};
type TargetInput = { eventId?: string | undefined; seriesId?: string | undefined; crew?: boolean | undefined };

interface Target {
  kind: RsvpLinkKind;
  id: string;
  /** The event's title or the series' name. */
  title: string;
  /** Null until the link is first asked for (ADR 0018: it's on all the same). */
  nonce: string | null;
  /** The readable name in its URL (ADR 0018). */
  slug: string;
  archived: boolean;
}

/** The link's own event, series or crew for a link actor; the one named in the input for organizers and agents. */
async function loadTarget(ctx: RunContext, input: TargetInput): Promise<Target> {
  let ref: { kind: RsvpLinkKind; id: string };
  if (ctx.actor.kind === "link") {
    ref = ctx.actor.link;
    const named = input.eventId ?? input.seriesId;
    if ((named !== undefined && named !== ref.id) || (input.crew && ref.kind !== "crew"))
      throw new CommandError("forbidden", "This link only shows its own games.");
  } else {
    const given = [input.eventId !== undefined, input.seriesId !== undefined, !!input.crew].filter(Boolean).length;
    if (given !== 1) throw new CommandError("invalid_input", "Pass one of eventId, seriesId or crew: true.");
    ref =
      input.eventId !== undefined
        ? { kind: "event", id: input.eventId }
        : input.seriesId !== undefined
          ? { kind: "series", id: input.seriesId }
          : { kind: "crew", id: ctx.crewId };
  }
  if (ref.kind === "crew") {
    if (ref.id !== ctx.crewId) throw notFound("Crew");
    return {
      kind: "crew",
      id: ctx.crewId,
      title: ctx.crew.name,
      nonce: ctx.crew.rsvpLinkToken,
      slug: crewLinkSlug(ctx.crew.name),
      archived: false,
    };
  }
  if (ref.kind === "event") {
    const ev = await loadEvent(ctx.db, ctx.crewId, ref.id);
    return {
      kind: "event",
      id: ev.id,
      title: ev.title,
      nonce: ev.rsvpLinkToken,
      slug: eventLinkSlug(ev.title, ev.startsAt, ctx.crew.timezone),
      archived: false,
    } satisfies Target;
  }
  const row = await loadSeries(ctx.db, ctx.crewId, ref.id);
  return {
    kind: "series",
    id: row.id,
    title: row.name,
    nonce: row.rsvpLinkToken,
    slug: seriesLinkSlug(row.name, ctx.crew.name),
    archived: row.archivedAt !== null,
  } satisfies Target;
}

/** The link's URL, making its nonce first if it has none yet (ADR 0018). Null for an archived series. */
async function urlOf(ctx: RunContext, t: Target): Promise<string | null> {
  if (t.archived) return null;
  const nonce = await ensureRsvpLinkNonce(ctx.db, ctx.crewId, t.kind, t.id, t.nonce);
  return rsvpLinkUrl(secretOf(ctx), t.kind, nonce, t.slug);
}

/**
 * An event's own shared link (ADR 0018: every event has one), made now if it has none yet. For
 * draft_chat_update, repeat_event and push, which have the event row already.
 */
export async function eventRsvpUrl(
  ctx: RunContext,
  ev: Pick<EventRow, "id" | "title" | "startsAt" | "rsvpLinkToken">,
): Promise<string> {
  const nonce = await ensureRsvpLinkNonce(ctx.db, ctx.crewId, "event", ev.id, ev.rsvpLinkToken);
  return rsvpLinkUrl(secretOf(ctx), "event", nonce, eventLinkSlug(ev.title, ev.startsAt, ctx.crew.timezone));
}

const secretOf = (ctx: Pick<RunContext, "playerLinkSecret">) => playerLinkSecret(ctx.playerLinkSecret);

// ── Organizer side ───────────────────────────────────────────────────────

export interface RsvpLinkInfo {
  kind: RsvpLinkKind;
  id: string;
  title: string;
  /** Always there (ADR 0018), except for an archived series, whose link is off. */
  url: string | null;
}

export const getRsvpLink = defineRead({
  name: "get_rsvp_link",
  title: "Get a shared RSVP link",
  description:
    "The shared RSVP link for one event, one series, or the whole crew (crew: true; it lists every upcoming game except ones hidden from it). Every event, series and crew always has one (url is null only for an archived series); the URL names what it's for, e.g. /r/coed-6s-winter/<token>. Meant for the group chat: whoever opens it picks their name, or adds it, and answers until the game starts or RSVPs close. Unlike player links it isn't private to anyone; not sharing it is how you don't use it. Needs the admin scope.",
  scope: "read",
  input: z.object(target),
  async run(ctx, input): Promise<RsvpLinkInfo> {
    requireScope(ctx, "admin", "Reading RSVP links");
    const t = await loadTarget(ctx, input);
    return { kind: t.kind, id: t.id, title: t.title, url: await urlOf(ctx, t) };
  },
});

/**
 * Compare-and-set the link nonce, so two organizers replacing at once can't both win. The old link's
 * notification devices stop with it (ADR 0016 addendum 2026-12-07).
 */
async function setNonce(
  ctx: RunContext,
  t: Pick<Target, "kind" | "id" | "title">,
  from: string | null,
  to: string | null,
) {
  if (t.kind === "crew") {
    const r = await ctx.db
      .update(s.crews)
      .set({ rsvpLinkToken: to })
      .where(
        and(
          eq(s.crews.id, ctx.crewId),
          from === null ? isNull(s.crews.rsvpLinkToken) : eq(s.crews.rsvpLinkToken, from),
        ),
      )
      .returning({ id: s.crews.id });
    if (!r.length) throw new CommandError("conflict", "The crew's link changed just now. Reload and try again.");
    if (from !== null && from !== to) await dropSharedLinkSubscriptions(ctx.db, "crew", from);
    return;
  }
  const table = t.kind === "event" ? s.events : s.series;
  const r = await ctx.db
    .update(table)
    .set({ rsvpLinkToken: to })
    .where(
      and(
        eq(table.id, t.id),
        eq(table.crewId, ctx.crewId),
        from === null ? isNull(table.rsvpLinkToken) : eq(table.rsvpLinkToken, from),
      ),
    )
    .returning({ id: table.id });
  if (!r.length) throw new CommandError("conflict", `The link for ${t.title} changed just now. Reload and try again.`);
  if (from !== null && from !== to) await dropSharedLinkSubscriptions(ctx.db, t.kind, from);
}

const whereLinks = (t: Target) =>
  t.kind === "event"
    ? t.title
    : t.kind === "series"
      ? `every upcoming ${t.title} event`
      : `${t.title}: every game in the next ${CREW_LINK_DAYS} days, except ones hidden from it`;

export const issueRsvpLink = defineConsequential({
  name: "issue_rsvp_link",
  title: "Replace a shared RSVP link",
  description:
    "Replace the shared RSVP link of an event, a whole series, or the crew (crew: true), for a link that leaked: the old URL stops working at once. Links are always on (get_rsvp_link has the URL), so there's nothing to create. Whoever opens one picks their name, or adds it to the crew, and answers in / maybe / can't. Preview first, then confirm. Afterwards get the new URL with get_rsvp_link. Can't be undone. Needs the admin scope.",
  scope: "admin",
  destructive: false,
  input: z.object(target),
  async plan(ctx, input) {
    const t = await loadTarget(ctx, input);
    if (t.archived) throw new CommandError("rejected", `${t.title} is archived.`);
    const replaces = t.nonce !== null;
    return {
      targetVersion: `${t.kind}:${linkVersion(t.nonce)}`,
      changes: { kind: t.kind, id: t.id, title: t.title, replaces },
      summary: replaces
        ? `Replace the RSVP link for ${whereLinks(t)}. The old link stops working.`
        : `Make an RSVP link for ${whereLinks(t)}. Anyone with it can pick a name, or add theirs, and answer.`,
    };
  },
  async apply(ctx, input, plan) {
    const t = await loadTarget(ctx, input);
    const nonce = newLinkNonce();
    await setNonce(ctx, t, t.nonce, nonce);
    return {
      result: { kind: t.kind, id: t.id, title: t.title, hasRsvpLink: true, replaced: plan.changes.replaces },
      summary: plan.changes.replaces ? `Replaced the RSVP link for ${t.title}` : `Made an RSVP link for ${t.title}`,
    };
  },
});

/**
 * Deprecated (ADR 0018): links are always on, so "turning one off" now replaces it. The old URL stops working
 * at once, which is what someone turning off a leaked link wanted; the new one just isn't shared yet.
 */
export const revokeRsvpLink = defineConsequential({
  name: "revoke_rsvp_link",
  title: "Turn off a shared RSVP link (deprecated: replaces it)",
  description:
    "Deprecated: links are always on now, so this replaces the link of an event, a series or the crew (crew: true), exactly like issue_rsvp_link. The old URL stops working at once; the new one does nothing until someone shares it. Answers already given stay. Preview first, then confirm. Can't be undone. Needs the admin scope.",
  scope: "admin",
  destructive: true,
  input: z.object(target),
  async plan(ctx, input) {
    const t = await loadTarget(ctx, input);
    if (t.archived) throw new CommandError("rejected", `${t.title} is archived, so its link is already off.`);
    if (!t.nonce) throw new CommandError("rejected", `Nobody has the RSVP link for ${t.title} yet.`);
    return {
      targetVersion: `${t.kind}:${linkVersion(t.nonce)}`,
      changes: { kind: t.kind, id: t.id, title: t.title, replaces: true },
      summary: `Replace the RSVP link for ${t.title}. The old link stops working at once; answers already given stay.`,
    };
  },
  async apply(ctx, input) {
    const t = await loadTarget(ctx, input);
    await setNonce(ctx, t, t.nonce, newLinkNonce());
    return {
      result: { kind: t.kind, id: t.id, title: t.title, hasRsvpLink: true, replaced: true },
      summary: `Replaced the RSVP link for ${t.title}`,
    };
  },
});

// ── What the link shows ──────────────────────────────────────────────────

export interface RsvpLinkView {
  crewName: string;
  /** The crew's emoji and decorative colour, defaults filled in (ADR 0015). */
  look: CrewLook;
  link: { kind: RsvpLinkKind; id: string; title: string };
  /**
   * The event; the rest of the series' events; or, on the crew link, its games in the
   * next CREW_LINK_DAYS days (once a name is picked, the ones that person can answer: like their player link).
   * `my*` fields are for `me`.
   */
  events: PlayerEvent[];
  /**
   * Names to pick from: the roster and anyone who answered, or the whole crew when there's no roster.
   * People who answered anything in this crew lately come first (`recent`, most recent first), then the rest
   * by name (ideation review Q9).
   */
  people: { id: string; name: string; recent: boolean }[];
  /** Who's answering, once they've picked a name. */
  me: { id: string; name: string; greeting: string } | null;
  /** Someone can answer at least one event here right now (so a name can be added). */
  open: boolean;
  /**
   * Push notification kinds the crew allows (ADR 0016): whoever picked a name can turn them on for this device,
   * for that name.
   */
  pushKinds: s.PushKind[];
}

/**
 * On the crew's link (ADR 0014): a game not hidden from it (itself or through its series), not in an archived
 * series. The time window is the caller's.
 */
export function onCrewList(b: EventBundle): boolean {
  return !(b.ev.hideFromCrewLink || b.series?.hideFromCrewLink || b.series?.archivedAt);
}

/** A person's games among the crew link's: like a player link, they answered, are on the roster, or there's none. */
function crewLinkFor(
  b: EventBundle,
  me: PersonRow,
  roster: readonly { seriesId: string; personId: string }[],
): boolean {
  if (b.rsvps.some((r) => r.personId === me.id)) return true;
  const seriesRoster = roster.filter((r) => r.seriesId === b.ev.seriesId);
  return seriesRoster.length === 0 || seriesRoster.some((r) => r.personId === me.id);
}

async function linkBundles(ctx: RunContext, t: Target): Promise<EventBundle[]> {
  if (t.kind === "event") return loadEventBundles(ctx.db, ctx.crewId, { ids: [t.id], includeCancelled: true });
  if (t.kind === "crew")
    return (
      await loadEventBundles(ctx.db, ctx.crewId, {
        from: new Date(ctx.now.getTime() - RECENT_MS),
        to: new Date(ctx.now.getTime() + CREW_LINK_DAYS * 86_400_000),
        includeCancelled: true,
      })
    )
      .filter((b) => onCrewList(b))
      .slice(0, CREW_LINK_MAX_EVENTS);
  if (t.archived) return [];
  return loadEventBundles(ctx.db, ctx.crewId, {
    seriesId: t.id,
    from: new Date(ctx.now.getTime() - RECENT_MS),
    includeCancelled: true,
    limit: SERIES_LINK_MAX_EVENTS,
  });
}

async function buildView(ctx: RunContext, t: Target, me: PersonRow | null): Promise<RsvpLinkView> {
  const all = await linkBundles(ctx, t);
  const seriesIds = [
    ...new Set([...(t.kind === "series" ? [t.id] : []), ...all.flatMap((b) => (b.ev.seriesId ? [b.ev.seriesId] : []))]),
  ];
  const [roster, crewPeople] = await Promise.all([
    seriesIds.length ? ctx.db.select().from(s.seriesRoster).where(inArray(s.seriesRoster.seriesId, seriesIds)) : [],
    ctx.db
      .select()
      .from(s.people)
      .where(and(eq(s.people.crewId, ctx.crewId), isNull(s.people.archivedAt))),
  ]);

  // The crew link shows a picked person their own games, as their player link would.
  const bundles = t.kind === "crew" && me ? all.filter((b) => crewLinkFor(b, me, roster)) : all;
  const events = bundles.map((b) => {
    const mine = me ? b.rsvps.find((r) => r.personId === me.id) : undefined;
    const role = me ? roster.find((r) => r.seriesId === b.ev.seriesId && r.personId === me.id)?.role : undefined;
    return playerEvent(ctx, b, me, mine, role, { ownShares: false });
  });

  // The roster and anyone who answered; with no roster, or on the crew link, everyone.
  const listed = new Set([...roster.map((r) => r.personId), ...all.flatMap((b) => b.rsvps.map((r) => r.personId))]);
  const lastAnswered = await recentAnswers(ctx);
  const people = (roster.length && t.kind !== "crew" ? crewPeople.filter((p) => listed.has(p.id)) : crewPeople)
    .map((p) => ({ id: p.id, name: p.name, recent: lastAnswered.has(p.id) }))
    .sort((a, z) => (lastAnswered.get(z.id) ?? 0) - (lastAnswered.get(a.id) ?? 0) || a.name.localeCompare(z.name));

  return {
    crewName: ctx.crew.name,
    look: crewLook(ctx.crew),
    link: { kind: t.kind, id: t.id, title: t.title },
    events,
    people,
    me: me ? { id: me.id, name: me.name, greeting: me.nickname ?? me.name.split(/\s+/)[0] ?? me.name } : null,
    open: events.some((e) => e.canRsvp),
    pushKinds: s.PUSH_KINDS.filter((k) => !ctx.crew.pushOff.includes(k)),
  };
}

/** How far back "answered lately" looks for the name picker. */
const RECENT_ANSWER_DAYS = 30;

/** When each person of the crew last answered anything (in, maybe, out, waitlist), within the last 30 days. */
async function recentAnswers(ctx: RunContext): Promise<Map<string, number>> {
  const rows = await ctx.db
    .select({ personId: s.rsvps.personId, at: max(s.rsvps.updatedAt) })
    .from(s.rsvps)
    .innerJoin(s.events, eq(s.events.id, s.rsvps.eventId))
    .where(
      and(
        eq(s.events.crewId, ctx.crewId),
        ne(s.rsvps.status, "invited"),
        gte(s.rsvps.updatedAt, new Date(ctx.now.getTime() - RECENT_ANSWER_DAYS * 86_400_000)),
      ),
    )
    .groupBy(s.rsvps.personId);
  return new Map(rows.flatMap((r) => (r.at ? [[r.personId, r.at.getTime()] as const] : [])));
}

/** An active person of this crew by id, or null. A link only picks by id (from its own list or a join). */
async function activePerson(ctx: RunContext, id: string): Promise<PersonRow | null> {
  const [p] = await ctx.db
    .select()
    .from(s.people)
    .where(and(eq(s.people.id, id), eq(s.people.crewId, ctx.crewId), isNull(s.people.archivedAt)));
  return p ?? null;
}

export const getRsvpLinkView = defineRead({
  name: "get_rsvp_link_view",
  title: "See a shared RSVP link",
  description:
    "Exactly what a shared RSVP link shows for an event, a series or the crew (crew: true): its events (whether people can answer there), who's in by name, and the names to pick from. Pass person to see it as that person after they pick their name.",
  scope: "read",
  forLinks: true,
  input: z.object({
    ...target,
    person: z.string().min(1).optional().describe("Person id: show the page as they see it after picking their name"),
  }),
  async run(ctx, input): Promise<RsvpLinkView> {
    const t = await loadTarget(ctx, input);
    const me = input.person ? await activePerson(ctx, input.person) : null;
    if (input.person && !me && ctx.actor.kind !== "link")
      throw notFound("Person", "Use list_people to find person ids.");
    return buildView(ctx, t, me);
  },
});

// ── Link side ────────────────────────────────────────────────────────────

function linkActor(ctx: RunContext) {
  const a = ctx.actor;
  if (a.kind !== "link")
    throw new CommandError("forbidden", "This is for shared RSVP links.", undefined, "Use set_rsvps instead.");
  return a.link;
}

export const answerByLink = defineWrite({
  name: "answer_by_link",
  title: "Answer on a shared link",
  description:
    "Someone on a shared RSVP link answers in, maybe or out for one of its events, as the person they picked. 'In' on a full event joins the waitlist. Shared links only; organizers and agents use set_rsvps.",
  scope: "rsvp",
  forLinks: true,
  idempotent: true,
  destructive: false,
  input: z.object({
    person: z.string().min(1).describe("Person id picked on the link"),
    eventId: z.string().min(1),
    status: z.enum(SELF_RSVP_CHOICES),
    note: optText(200).describe('e.g. "late, 7:30"; null clears'),
  }),
  async run(ctx, input) {
    const link = linkActor(ctx);
    const me = await activePerson(ctx, input.person);
    if (!me) throw new CommandError("rejected", "That name isn't in the crew anymore. Pick your name again.");
    const [b] = await loadEventBundles(ctx.db, ctx.crewId, { ids: [input.eventId], includeCancelled: true });
    if (!b || !(await isOnLink(ctx, link, b, me))) throw notFound("Event");
    const block = selfRsvpBlock(
      { status: b.ev.status, startsAt: b.ev.startsAt, rsvpDeadline: b.ev.rsvpDeadline },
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
    return {
      result: { status, waitlisted: input.status === "in" && status === "waitlist" },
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

/** Whether a link may answer this event for `me`: its own event, its series' event, or one of `me`'s crew-link games. */
async function isOnLink(
  ctx: RunContext,
  link: { kind: RsvpLinkKind; id: string },
  b: EventBundle,
  me: PersonRow,
): Promise<boolean> {
  if (link.kind === "event") return b.ev.id === link.id;
  if (link.kind === "series") return b.ev.seriesId === link.id;
  const t = ctx.now.getTime();
  const start = b.ev.startsAt.getTime();
  if (link.id !== ctx.crewId || !onCrewList(b) || start < t - RECENT_MS || start >= t + CREW_LINK_DAYS * 86_400_000)
    return false;
  const roster = b.ev.seriesId
    ? await ctx.db.select().from(s.seriesRoster).where(eq(s.seriesRoster.seriesId, b.ev.seriesId))
    : [];
  return crewLinkFor(b, me, roster);
}

/** Names that look like links or handles are spam, not people. */
const SPAMMY = /:\/\/|www\.|@|<|>/i;

export const joinByLink = defineWrite({
  name: "join_by_link",
  title: "Add my name on a shared link",
  description:
    "Someone on a shared RSVP link who isn't on its list adds their name. If an active person in the crew already has that name (or nickname), that person is picked instead of adding a duplicate; if an archived one does, they're brought back (restored: true). Only while someone can answer on the link. Shared links only.",
  scope: "rsvp",
  forLinks: true,
  idempotent: false,
  destructive: false,
  input: z.object({ name: z.string().trim().min(2, "Enter your name").max(60) }),
  async run(ctx, input) {
    const link = linkActor(ctx);
    const t = await loadTarget(ctx, {});
    const name = input.name.replace(/\s+/g, " ");
    if (SPAMMY.test(name)) throw new CommandError("invalid_input", "Enter just your name.");
    if (!(await buildView(ctx, t, null)).open)
      throw new CommandError("rejected", "Nobody can answer here right now, so there's nothing to add your name to.");

    const lower = name.toLocaleLowerCase();
    const named = (p: PersonRow) => p.name.toLocaleLowerCase() === lower || p.nickname?.toLocaleLowerCase() === lower;
    const crewPeople = await ctx.db.select().from(s.people).where(eq(s.people.crewId, ctx.crewId));
    const same = crewPeople.find((p) => !p.archivedAt && named(p));
    if (same)
      return {
        result: { person: { id: same.id, name: same.name }, created: false, restored: false },
        summary: `${same.name} picked their name on the ${t.title} link`,
        noop: true,
      };

    // Someone the captain archived comes back as themselves, history and all, not as a second person
    // (review 2026-12-10 #7). The most recently archived, if two had the name.
    const gone = crewPeople
      .filter((p) => p.archivedAt && named(p))
      .sort((a, z) => (z.archivedAt?.getTime() ?? 0) - (a.archivedAt?.getTime() ?? 0))[0];
    if (gone) {
      await ctx.db.update(s.people).set({ archivedAt: null }).where(eq(s.people.id, gone.id));
      await queueCaptains(
        ctx.db,
        ctx.crewId,
        {
          kind: "new_name",
          key: `new_name:${gone.id}:${ctx.now.getTime()}`,
          title: `${gone.name} is back`,
          body: `They added their name on ${link.kind === "crew" ? "the crew’s RSVP link" : `the link for ${t.title}`}, so they’re on your list again.`,
          url: `/people/${gone.id}`,
          eventId: null,
        },
        ctx.now,
      );
      return {
        result: { person: { id: gone.id, name: gone.name }, created: false, restored: true },
        summary: `${gone.name} came back on the ${t.title} link`,
        // Undo archives them again, as undoing an added name does.
        undo: { personId: gone.id },
      };
    }

    const [p] = await ctx.db.insert(s.people).values({ crewId: ctx.crewId, name, positions: [] }).returning();
    if (!p) throw new Error("insert returned no row");
    // Captains who turned it on hear about a newcomer (ADR 0016 addendum 2026-12-08); sent after the response.
    await queueCaptains(
      ctx.db,
      ctx.crewId,
      {
        kind: "new_name",
        key: `new_name:${p.id}`,
        title: `${p.name} added their name`,
        body: `On ${link.kind === "crew" ? "the crew’s RSVP link" : `the link for ${t.title}`}. Check it’s someone you know.`,
        url: `/people/${p.id}`,
        eventId: null,
      },
      ctx.now,
    );
    return {
      result: { person: { id: p.id, name: p.name }, created: true, restored: false },
      summary:
        link.kind === "crew"
          ? `${p.name} added their name on the crew's RSVP link`
          : `${p.name} added their name on the ${link.kind === "event" ? "" : "series "}link for ${t.title}`,
      undo: { personId: p.id },
    };
  },
  undo: (ctx, data) => {
    // Same as undoing create_person: archive them (their answers stay in history).
    if (!createPerson.undo) throw new Error("create_person lost its undo");
    return createPerson.undo(ctx, data);
  },
});
