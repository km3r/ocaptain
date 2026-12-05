/**
 * Shared RSVP links (ADR 0013): one link per event or per series, made for
 * the group chat. Whoever opens it picks their name (or adds it) and answers
 * for the events on it, where the RSVP mode is "players". It's an honor
 * system on purpose: anyone holding the link can answer for anyone listed.
 * Personal player links (ADR 0008) stay the private option.
 *
 * Organizer side (admin): get_rsvp_link, issue_rsvp_link (also replaces),
 * revoke_rsvp_link. Both sides: get_rsvp_link_view (an organizer previews
 * the page). Link side only: answer_by_link, join_by_link.
 *
 * Privacy: the page shows names and counts, like a player link, and never
 * anyone's contact details, notes, lineup category or what they personally owe.
 */
import { and, eq, gte, inArray, isNull, max, ne } from "drizzle-orm";
import { z } from "zod";
import {
  describeSelfRsvpBlock,
  resolveRsvpMode,
  SELF_RSVP_CHOICES,
  selfRsvpBlock,
  selfRsvpStatus,
} from "@/domain/selfRsvp";
import * as s from "@/db/schema";
import { linkVersion, newLinkNonce, playerLinkSecret, rsvpLinkUrl, type RsvpLinkKind } from "../player-links";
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
import { loadEvent, loadSeries, type PersonRow } from "./resolve";
import { setRsvps } from "./rsvps";
import { optText } from "./schemas";
import { loadEventBundles, type EventBundle } from "./views";

/** How far ahead a series link lists events, and how many at most. */
export const SERIES_LINK_DAYS = 120;
const SERIES_LINK_MAX_EVENTS = 20;

const target = {
  eventId: z.string().min(1).optional().describe("Event id (from list_events). Pass this or seriesId."),
  seriesId: z.string().min(1).optional().describe("Series id (from list_series). Pass this or eventId."),
};

interface Target {
  kind: RsvpLinkKind;
  id: string;
  /** The event's title or the series' name. */
  title: string;
  nonce: string | null;
  /** Whether people can answer for themselves here (event → series → crew; a series' events may still override). */
  playersAnswer: boolean;
  archived: boolean;
}

/** The link's own event or series for a link actor; the one named in the input for organizers and agents. */
async function loadTarget(ctx: RunContext, input: { eventId?: string | undefined; seriesId?: string | undefined }) {
  let ref: { kind: RsvpLinkKind; id: string };
  if (ctx.actor.kind === "link") {
    ref = ctx.actor.link;
    const named = input.eventId ?? input.seriesId;
    if (named !== undefined && named !== ref.id)
      throw new CommandError("forbidden", "This link only shows its own event or series.");
  } else {
    if ((input.eventId === undefined) === (input.seriesId === undefined))
      throw new CommandError("invalid_input", "Pass eventId or seriesId (one of them).");
    ref =
      input.eventId !== undefined ? { kind: "event", id: input.eventId } : { kind: "series", id: input.seriesId ?? "" };
  }
  if (ref.kind === "event") {
    const ev = await loadEvent(ctx.db, ctx.crewId, ref.id);
    const series = ev.seriesId ? await loadSeries(ctx.db, ctx.crewId, ev.seriesId) : null;
    return {
      kind: "event",
      id: ev.id,
      title: ev.title,
      nonce: ev.rsvpLinkToken,
      playersAnswer: resolveRsvpMode(ev.rsvpMode, series?.rsvpMode, ctx.crew.rsvpMode) === "players",
      archived: false,
    } satisfies Target;
  }
  const row = await loadSeries(ctx.db, ctx.crewId, ref.id);
  return {
    kind: "series",
    id: row.id,
    title: row.name,
    nonce: row.rsvpLinkToken,
    playersAnswer: resolveRsvpMode(null, row.rsvpMode, ctx.crew.rsvpMode) === "players",
    archived: row.archivedAt !== null,
  } satisfies Target;
}

const secretOf = (ctx: Pick<RunContext, "playerLinkSecret">) => playerLinkSecret(ctx.playerLinkSecret);

// ── Organizer side ───────────────────────────────────────────────────────

export interface RsvpLinkInfo {
  kind: RsvpLinkKind;
  id: string;
  title: string;
  /** Null when there's no link. */
  url: string | null;
  /** People can answer through it. If false, the link only shows who's in until the RSVP mode is "players". */
  playersAnswer: boolean;
}

export const getRsvpLink = defineRead({
  name: "get_rsvp_link",
  title: "Get a shared RSVP link",
  description:
    "The shared RSVP link for one event or one series (url is null if there's none; make one with issue_rsvp_link). Meant for the group chat: whoever opens it picks their name, or adds it, and answers. Unlike player links it isn't private to anyone. Needs the admin scope.",
  scope: "read",
  input: z.object(target),
  async run(ctx, input): Promise<RsvpLinkInfo> {
    requireScope(ctx, "admin", "Reading RSVP links");
    const t = await loadTarget(ctx, input);
    return {
      kind: t.kind,
      id: t.id,
      title: t.title,
      url: t.nonce && !t.archived ? rsvpLinkUrl(secretOf(ctx), t.kind, t.nonce) : null,
      playersAnswer: t.playersAnswer,
    };
  },
});

/** Compare-and-set the link nonce, so two organizers replacing at once can't both win. */
async function setNonce(
  ctx: RunContext,
  t: Pick<Target, "kind" | "id" | "title">,
  from: string | null,
  to: string | null,
) {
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
}

const whereLinks = (t: Target) => (t.kind === "event" ? t.title : `every upcoming ${t.title} event`);

export const issueRsvpLink = defineConsequential({
  name: "issue_rsvp_link",
  title: "Create or replace a shared RSVP link",
  description:
    "Make a shared RSVP link for an event or a whole series, or replace it (the old URL stops working at once). Whoever opens it picks their name, or adds it to the crew, and answers in / maybe / can't where the RSVP mode is players. Preview first, then confirm. Afterwards get the URL with get_rsvp_link. Can't be undone; replace or turn off the link instead. Needs the admin scope.",
  scope: "admin",
  destructive: false,
  input: z.object(target),
  async plan(ctx, input) {
    const t = await loadTarget(ctx, input);
    if (t.archived) throw new CommandError("rejected", `${t.title} is archived.`);
    const replaces = t.nonce !== null;
    const mode = t.playersAnswer
      ? ""
      : ` Organizers record RSVPs for ${t.title}, so people can only see who's in until you set its RSVP mode to players.`;
    return {
      targetVersion: `${t.kind}:${linkVersion(t.nonce)}`,
      changes: { kind: t.kind, id: t.id, title: t.title, replaces, playersAnswer: t.playersAnswer },
      summary:
        (replaces
          ? `Replace the RSVP link for ${whereLinks(t)}. The old link stops working.`
          : `Make an RSVP link for ${whereLinks(t)}. Anyone with it can pick a name, or add theirs, and answer.`) +
        mode,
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

export const revokeRsvpLink = defineConsequential({
  name: "revoke_rsvp_link",
  title: "Turn off a shared RSVP link",
  description:
    "Turn off the shared RSVP link of an event or series: the URL stops working at once. Answers already given stay. Preview first, then confirm. Can't be undone; make a new link instead. Needs the admin scope.",
  scope: "admin",
  destructive: true,
  input: z.object(target),
  async plan(ctx, input) {
    const t = await loadTarget(ctx, input);
    if (!t.nonce) throw new CommandError("rejected", `${t.title} has no RSVP link.`);
    return {
      targetVersion: `${t.kind}:${linkVersion(t.nonce)}`,
      changes: { kind: t.kind, id: t.id, title: t.title, replaces: false, playersAnswer: t.playersAnswer },
      summary: `Turn off the RSVP link for ${t.title}. It stops working at once; answers already given stay.`,
    };
  },
  async apply(ctx, input) {
    const t = await loadTarget(ctx, input);
    await setNonce(ctx, t, t.nonce, null);
    return {
      result: { kind: t.kind, id: t.id, title: t.title, hasRsvpLink: false },
      summary: `Turned off the RSVP link for ${t.title}`,
    };
  },
});

// ── What the link shows ──────────────────────────────────────────────────

export interface RsvpLinkView {
  crewName: string;
  link: { kind: RsvpLinkKind; id: string; title: string };
  /** The event, or the series' events in the next SERIES_LINK_DAYS days. `my*` fields are for `me`. */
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
}

async function linkBundles(ctx: RunContext, t: Target): Promise<EventBundle[]> {
  if (t.kind === "event") return loadEventBundles(ctx.db, ctx.crewId, { ids: [t.id], includeCancelled: true });
  if (t.archived) return [];
  return loadEventBundles(ctx.db, ctx.crewId, {
    seriesId: t.id,
    from: new Date(ctx.now.getTime() - RECENT_MS),
    to: new Date(ctx.now.getTime() + SERIES_LINK_DAYS * 86_400_000),
    includeCancelled: true,
    limit: SERIES_LINK_MAX_EVENTS,
  });
}

async function buildView(ctx: RunContext, t: Target, me: PersonRow | null): Promise<RsvpLinkView> {
  const bundles = await linkBundles(ctx, t);
  const seriesIds = [
    ...new Set([
      ...(t.kind === "series" ? [t.id] : []),
      ...bundles.flatMap((b) => (b.ev.seriesId ? [b.ev.seriesId] : [])),
    ]),
  ];
  const [roster, crewPeople] = await Promise.all([
    seriesIds.length ? ctx.db.select().from(s.seriesRoster).where(inArray(s.seriesRoster.seriesId, seriesIds)) : [],
    ctx.db
      .select()
      .from(s.people)
      .where(and(eq(s.people.crewId, ctx.crewId), isNull(s.people.archivedAt))),
  ]);

  const events = bundles.map((b) => {
    const mode = resolveRsvpMode(b.ev.rsvpMode, b.series?.rsvpMode, ctx.crew.rsvpMode);
    const mine = me ? b.rsvps.find((r) => r.personId === me.id) : undefined;
    const role = me ? roster.find((r) => r.seriesId === b.ev.seriesId && r.personId === me.id)?.role : undefined;
    return playerEvent(ctx, b, me, mode, mine, role, { ownShares: false });
  });

  // The roster and anyone who answered; with no roster, everyone (pickup, open gym).
  const listed = new Set([...roster.map((r) => r.personId), ...bundles.flatMap((b) => b.rsvps.map((r) => r.personId))]);
  const lastAnswered = await recentAnswers(ctx);
  const people = (roster.length ? crewPeople.filter((p) => listed.has(p.id)) : crewPeople)
    .map((p) => ({ id: p.id, name: p.name, recent: lastAnswered.has(p.id) }))
    .sort((a, z) => (lastAnswered.get(z.id) ?? 0) - (lastAnswered.get(a.id) ?? 0) || a.name.localeCompare(z.name));

  return {
    crewName: ctx.crew.name,
    link: { kind: t.kind, id: t.id, title: t.title },
    events,
    people,
    me: me ? { id: me.id, name: me.name, greeting: me.nickname ?? me.name.split(/\s+/)[0] ?? me.name } : null,
    open: events.some((e) => e.canRsvp),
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
    "Exactly what a shared RSVP link shows for an event or series: its events (whether people can answer there), who's in by name, and the names to pick from. Pass person to see it as that person after they pick their name.",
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
    const onLink = b && (link.kind === "event" ? b.ev.id === link.id : b.ev.seriesId === link.id);
    if (!b || !onLink) throw notFound("Event");
    const mode = resolveRsvpMode(b.ev.rsvpMode, b.series?.rsvpMode, ctx.crew.rsvpMode);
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

/** Names that look like links or handles are spam, not people. */
const SPAMMY = /:\/\/|www\.|@|<|>/i;

export const joinByLink = defineWrite({
  name: "join_by_link",
  title: "Add my name on a shared link",
  description:
    "Someone on a shared RSVP link who isn't on its list adds their name. If an active person in the crew already has that name (or nickname), that person is picked instead of adding a duplicate. Only while someone can answer on the link. Shared links only.",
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
    const [same] = (
      await ctx.db
        .select()
        .from(s.people)
        .where(and(eq(s.people.crewId, ctx.crewId), isNull(s.people.archivedAt)))
    ).filter((p) => p.name.toLocaleLowerCase() === lower || p.nickname?.toLocaleLowerCase() === lower);
    if (same)
      return {
        result: { person: { id: same.id, name: same.name }, created: false },
        summary: `${same.name} picked their name on the ${t.title} link`,
        noop: true,
      };

    const [p] = await ctx.db.insert(s.people).values({ crewId: ctx.crewId, name, positions: [] }).returning();
    if (!p) throw new Error("insert returned no row");
    return {
      result: { person: { id: p.id, name: p.name }, created: true },
      summary: `${p.name} added their name on the ${link.kind === "event" ? "" : "series "}link for ${t.title}`,
      undo: { personId: p.id },
    };
  },
  undo: (ctx, data) => {
    // Same as undoing create_person: archive them (their answers stay in history).
    if (!createPerson.undo) throw new Error("create_person lost its undo");
    return createPerson.undo(ctx, data);
  },
});
