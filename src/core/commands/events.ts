/** Events: one occurrence of a league night, tournament, pickup or open gym. */
import { and, count, eq } from "drizzle-orm";
import { z } from "zod";
import { getFormat, supportsSystem, type FormatId } from "@/domain/formats";
import { parseIsoDate, toIsoDate } from "@/domain/recurrence";
import { localDate, localTime as toLocalTime, zonedToUtc } from "@/domain/time";
import * as s from "@/db/schema";
import { CommandError, defineConsequential, defineRead, defineWrite, notFound, type RunContext } from "./core";
import { bumpEventVersion, loadEvent, loadSeries, resolveVenue, type EventRow } from "./resolve";
import {
  coverEmoji,
  eventId,
  expectedVersion,
  formatId,
  hideFromCrewLink,
  isoDate,
  localTime,
  optText,
  seriesKind,
  storedEmoji,
  url,
} from "./schemas";
import { eventDetail, eventSummary, loadEventBundles, type EventDetail, type EventSummary } from "./views";
import { describePromoted, promoteFromWaitlist, type PromotedRow } from "./waitlist";

const DAY = 86_400_000;
const MINUTE = 60_000;
export const DEFAULT_DURATION_MIN = 120;

export async function eventDetailById(ctx: RunContext, id: string): Promise<EventDetail> {
  const [b] = await loadEventBundles(ctx.db, ctx.crewId, { ids: [id], includeCancelled: true });
  if (!b) throw notFound("Event", "Use list_events to find event ids.");
  return eventDetail(b, ctx.crew);
}

export const listEvents = defineRead({
  name: "list_events",
  title: "List events",
  description:
    "Events in a date range (crew-local dates), soonest first, with RSVP counts, position coverage (what's short) and version. Defaults to today through the next 14 days.",
  scope: "read",
  input: z.object({
    from: isoDate.optional().describe("First local date to include (default today)"),
    to: isoDate.optional().describe("Last local date to include (default from + 14 days)"),
    seriesId: z.string().optional(),
    includeCancelled: z.boolean().default(false),
    limit: z.number().int().min(1).max(200).default(50),
  }),
  async run(ctx, input): Promise<EventSummary[]> {
    const tz = ctx.crew.timezone;
    const from = input.from ?? localDate(ctx.now, tz);
    const to = input.to ?? toIsoDate(parseIsoDate(from) + 14 * DAY);
    if (to < from) throw new CommandError("invalid_input", "`to` is before `from`.");
    const bundles = await loadEventBundles(ctx.db, ctx.crewId, {
      from: zonedToUtc(from, "00:00", tz),
      to: zonedToUtc(toIsoDate(parseIsoDate(to) + DAY), "00:00", tz),
      seriesId: input.seriesId,
      includeCancelled: input.includeCancelled,
      limit: input.limit,
    });
    return bundles.map((b) => eventSummary(b, ctx.crew));
  },
});

export const getEvent = defineRead({
  name: "get_event",
  title: "Get an event",
  description:
    "Everything about one event: when/where, chat link, RSVPs by status (roster regulars not yet asked count as invited), position coverage, lineups with who's in each spot, charges with who's unpaid, house rules, and `version` for expectedVersion.",
  scope: "read",
  input: z.object({ eventId }),
  run: (ctx, input) => eventDetailById(ctx, input.eventId),
});

const eventFields = {
  venue: z.string().nullable().optional().describe("Venue id or name; null clears"),
  court: optText(40),
  opponent: optText(80),
  notes: optText(2000),
  chatUrl: url.nullable().optional().describe("Overrides the series chat link"),
  chatLabel: optText(40).describe('e.g. "GroupMe"'),
  capacity: z.number().int().min(1).max(500).nullable().optional(),
  rsvpDeadline: z
    .object({ date: isoDate, time: localTime })
    .nullable()
    .optional()
    .describe("Local date and time RSVPs close"),
  coverEmoji,
  allowTypewriter: z
    .boolean()
    .nullable()
    .optional()
    .describe(
      "Allow middle typewriting (typewriter) lineups for this event. 6s 5-1 and 6-2 only. A series event follows its series' rule (update_series) unless set; null = the series' rule, or off for a one-off",
    ),
  hideFromCrewLink: hideFromCrewLink.optional(),
  albumUrl: url.nullable().optional().describe("A shared photo album link for recaps; overrides the series'"),
  albumLabel: optText(40).describe('e.g. "Photos"'),
};

/**
 * The single-middle house rule (DESIGN §5.1): a one-off event carries its
 * own; a series event follows its series unless it says otherwise. Returns
 * the value to store: null means "off" for a one-off and "same as the
 * series" for a series event, so a value equal to the series' rule stays
 * null and keeps following it.
 */
function checkTypewriterRule(
  allow: boolean | null | undefined,
  /** The series' rule, or null for a one-off. */
  seriesRule: boolean | null,
  format: FormatId,
): boolean | null | undefined {
  if (allow === undefined) return undefined;
  if (allow === null || allow === seriesRule) return null;
  if (!allow) return seriesRule === null ? null : false;
  if (!supportsSystem(getFormat(format), "typewriter"))
    throw new CommandError("invalid_input", `${getFormat(format).label} doesn't support middle typewriting.`);
  return true;
}

export const createEvent = defineWrite({
  name: "create_event",
  title: "Create an event",
  description:
    "Create one event. With seriesId it inherits kind, format, venue, chat and house rules from the series (title defaults to the series name). One-off events need title, kind and format (e.g. 6s_5-1, 6s_6-2). allowTypewriter allows middle typewriting lineups (a series event can differ from its series). Times are crew-local.",
  scope: "schedule",
  idempotent: false,
  destructive: false,
  input: z.object({
    seriesId: z.string().optional(),
    title: z.string().trim().min(1).max(120).optional(),
    kind: seriesKind.optional(),
    format: formatId.optional(),
    date: isoDate,
    time: localTime,
    durationMinutes: z
      .number()
      .int()
      .min(15)
      .max(24 * 60)
      .default(DEFAULT_DURATION_MIN),
    ...eventFields,
  }),
  async run(ctx, input) {
    const series = input.seriesId ? await loadSeries(ctx.db, ctx.crewId, input.seriesId) : null;
    const title = input.title ?? series?.name;
    const kind = input.kind ?? series?.kind;
    const format = input.format ?? series?.format;
    if (!title || !kind || !format) {
      const missing = [!title && "a title", !kind && "a kind", !format && "a format"].filter(Boolean);
      throw new CommandError(
        "invalid_input",
        `A one-off event needs ${missing.join(", ").replace(/, ([^,]*)$/, " and $1")}, or pick a series for it.`,
        { missing: missing.map((m) => String(m).replace(/^an? /, "")) },
        "Pass seriesId to use a series' title, kind and format, or pass title, kind and format.",
      );
    }
    const allowTypewriter = checkTypewriterRule(input.allowTypewriter, series?.allowTypewriter ?? null, format);
    const venueId =
      input.venue === undefined
        ? (series?.defaultVenueId ?? null)
        : input.venue && (await resolveVenue(ctx.db, ctx.crewId, input.venue)).id;
    const startsAt = zonedToUtc(input.date, input.time, ctx.crew.timezone);
    const [ev] = await ctx.db
      .insert(s.events)
      .values({
        crewId: ctx.crewId,
        seriesId: series?.id ?? null,
        kind,
        title,
        format,
        venueId: venueId ?? null,
        court: input.court ?? null,
        opponent: input.opponent ?? null,
        startsAt,
        endsAt: new Date(startsAt.getTime() + input.durationMinutes * MINUTE),
        notes: input.notes ?? null,
        chatUrl: input.chatUrl ?? null,
        chatLabel: input.chatLabel ?? null,
        capacity: input.capacity ?? null,
        rsvpDeadline: input.rsvpDeadline
          ? zonedToUtc(input.rsvpDeadline.date, input.rsvpDeadline.time, ctx.crew.timezone)
          : null,
        coverEmoji: storedEmoji(input.coverEmoji) ?? null,
        allowTypewriter: allowTypewriter ?? null,
        hideFromCrewLink: input.hideFromCrewLink ?? false,
        albumUrl: input.albumUrl ?? null,
        albumLabel: input.albumLabel ?? null,
      })
      .returning();
    if (!ev) throw new Error("insert returned no row");
    const detail = await eventDetailById(ctx, ev.id);
    return {
      result: detail,
      summary: `Created ${ev.title} (${detail.when})`,
      undo: { eventId: ev.id, version: ev.version },
    };
  },
  async undo(ctx, data) {
    const { eventId: id, version } = z.object({ eventId: z.string(), version: z.number() }).parse(data);
    const ev = await loadEvent(ctx.db, ctx.crewId, id);
    await assertUntouched(ctx, ev, version);
    await ctx.db.delete(s.events).where(eq(s.events.id, ev.id));
    return { summary: `Deleted ${ev.title}` };
  },
});

/** Undo of a create may only delete an event nobody has touched since. */
export async function assertUntouched(ctx: RunContext, ev: EventRow, version: number) {
  const [r] = await ctx.db.select({ n: count() }).from(s.rsvps).where(eq(s.rsvps.eventId, ev.id));
  const [l] = await ctx.db.select({ n: count() }).from(s.lineups).where(eq(s.lineups.eventId, ev.id));
  const [c] = await ctx.db.select({ n: count() }).from(s.charges).where(eq(s.charges.eventId, ev.id));
  if (ev.version !== version || (r?.n ?? 0) + (l?.n ?? 0) + (c?.n ?? 0) > 0)
    throw new CommandError(
      "conflict",
      `${ev.title} has RSVPs, lineups, charges or edits since it was created. Cancel it instead.`,
      undefined,
      "Use cancel_event.",
    );
}

/** Columns update_event may change; also what its undo restores. */
const EVENT_COLUMNS = [
  "title",
  "startsAt",
  "endsAt",
  "venueId",
  "court",
  "opponent",
  "notes",
  "chatUrl",
  "chatLabel",
  "capacity",
  "rsvpDeadline",
  "format",
  "allowTypewriter",
  "coverEmoji",
  "hideFromCrewLink",
  "albumUrl",
  "albumLabel",
] as const;
type EventColumn = (typeof EVENT_COLUMNS)[number];
type EventPatch = Partial<Pick<EventRow, EventColumn>>;

/** Dates don't survive JSON; the undo data stores them as ms. */
const toJsonPatch = (p: EventPatch) =>
  Object.fromEntries(Object.entries(p).map(([k, v]) => [k, v instanceof Date ? v.getTime() : v]));
const fromJsonPatch = (p: Record<string, unknown>): EventPatch =>
  Object.fromEntries(
    Object.entries(p).map(([k, v]) => [
      k,
      (k === "startsAt" || k === "endsAt" || k === "rsvpDeadline") && typeof v === "number" ? new Date(v) : v,
    ]),
  );

export const updateEvent = defineWrite({
  name: "update_event",
  title: "Edit an event",
  description:
    "Change an event's title, cover emoji, time, venue, court, opponent, notes, chat link, capacity, RSVP deadline, whether it shows on the crew's RSVP link (hideFromCrewLink), its shared photo album link (albumUrl, albumLabel; for draft_recap), format (only while it has no lineups) or its middle typewriting house rule (allowTypewriter; null = follow the series). Pass only what changes; null clears. Moving the date or time keeps the duration. Raising or clearing the capacity while RSVPs are open moves people up from the waitlist into the new spots (the summary names them; undo puts them back).",
  scope: "schedule",
  idempotent: true,
  destructive: false,
  input: z.object({
    eventId,
    expectedVersion,
    title: z.string().trim().min(1).max(120).optional(),
    format: formatId.optional().describe("e.g. 6s_5-1 or 6s_6-2. Only while the event has no lineups"),
    date: isoDate.optional(),
    time: localTime.optional(),
    durationMinutes: z
      .number()
      .int()
      .min(15)
      .max(24 * 60)
      .optional(),
    ...eventFields,
  }),
  async run(ctx, input) {
    const ev = await loadEvent(ctx.db, ctx.crewId, input.eventId);
    const tz = ctx.crew.timezone;
    const patch: EventPatch = {};
    if (input.title !== undefined) patch.title = input.title;
    if (input.date !== undefined || input.time !== undefined || input.durationMinutes !== undefined) {
      const startsAt = zonedToUtc(
        input.date ?? localDate(ev.startsAt, tz),
        input.time ?? toLocalTime(ev.startsAt, tz),
        tz,
      );
      const duration =
        input.durationMinutes !== undefined
          ? input.durationMinutes * MINUTE
          : (ev.endsAt?.getTime() ?? ev.startsAt.getTime() + DEFAULT_DURATION_MIN * MINUTE) - ev.startsAt.getTime();
      patch.startsAt = startsAt;
      patch.endsAt = new Date(startsAt.getTime() + duration);
    }
    if (input.venue !== undefined)
      patch.venueId = input.venue && (await resolveVenue(ctx.db, ctx.crewId, input.venue)).id;
    for (const k of [
      "court",
      "opponent",
      "notes",
      "chatUrl",
      "chatLabel",
      "capacity",
      "hideFromCrewLink",
      "albumUrl",
      "albumLabel",
    ] as const)
      if (input[k] !== undefined) Object.assign(patch, { [k]: input[k] });
    if (input.coverEmoji !== undefined) patch.coverEmoji = storedEmoji(input.coverEmoji) ?? null;
    if (input.rsvpDeadline !== undefined)
      patch.rsvpDeadline = input.rsvpDeadline && zonedToUtc(input.rsvpDeadline.date, input.rsvpDeadline.time, tz);
    if (input.format !== undefined && input.format !== ev.format) {
      const [l] = await ctx.db.select({ n: count() }).from(s.lineups).where(eq(s.lineups.eventId, ev.id));
      if ((l?.n ?? 0) > 0)
        throw new CommandError(
          "conflict",
          `${ev.title} already has lineups for ${getFormat(ev.format).label}. Delete them to change the format.`,
          undefined,
          "Use delete_lineup on each of get_event's lineups first.",
        );
      patch.format = input.format;
    }
    const format = patch.format ?? ev.format;
    const seriesRule = ev.seriesId ? (await loadSeries(ctx.db, ctx.crewId, ev.seriesId)).allowTypewriter : null;
    const allow = checkTypewriterRule(input.allowTypewriter, seriesRule, format);
    if (allow !== undefined) patch.allowTypewriter = allow;
    // A format without single middle drops the event's own rule with it.
    else if (patch.format && ev.allowTypewriter && !supportsSystem(getFormat(format), "typewriter"))
      patch.allowTypewriter = null;

    const changed = Object.fromEntries(
      Object.entries(patch).filter(
        ([k, v]) => JSON.stringify(v ?? null) !== JSON.stringify(ev[k as keyof EventPatch] ?? null),
      ),
    ) as EventPatch;
    if (!Object.keys(changed).length) {
      if (input.expectedVersion !== undefined && input.expectedVersion !== ev.version)
        await bumpEventVersion(ctx.db, ev, input.expectedVersion); // throws the conflict
      return { result: await eventDetailById(ctx, ev.id), summary: `No changes to ${ev.title}`, noop: true };
    }
    const before = Object.fromEntries(Object.keys(changed).map((k) => [k, ev[k as keyof EventPatch]])) as EventPatch;
    const version = await bumpEventVersion(ctx.db, ev, input.expectedVersion);
    await ctx.db.update(s.events).set(changed).where(eq(s.events.id, ev.id));
    // More room: the waitlist moves up into it, in this same write (ADR 0022).
    let promoted: PromotedRow[] = [];
    if ("capacity" in changed) {
      const [n] = await ctx.db
        .select({ n: count() })
        .from(s.rsvps)
        .where(and(eq(s.rsvps.eventId, ev.id), eq(s.rsvps.status, "in")));
      promoted = await promoteFromWaitlist(ctx, { ...ev, ...changed }, { capacity: ev.capacity, inCount: n?.n ?? 0 });
    }
    const detail = await eventDetailById(ctx, ev.id);
    const moved = describePromoted(promoted);
    return {
      result: detail,
      summary: `Updated ${detail.title} (${Object.keys(changed).join(", ")})${moved ? `; ${moved}` : ""}`,
      undo: {
        eventId: ev.id,
        version,
        before: toJsonPatch(before),
        ...(promoted.length ? { promoted: promoted.map((p) => ({ personId: p.personId, ...p.before })) } : {}),
      },
    };
  },
  async undo(ctx, data) {
    const {
      eventId: id,
      version,
      before,
      promoted = [],
    } = z
      .object({
        eventId: z.string(),
        version: z.number(),
        before: z.partialRecord(z.enum(EVENT_COLUMNS), z.unknown()),
        promoted: z
          .array(
            z.object({
              personId: z.string(),
              note: z.string().nullable(),
              setBy: z.enum(["organizer", "player"]),
              waitlistedAt: z.number(),
            }),
          )
          .optional(),
      })
      .parse(data);
    const ev = await loadEvent(ctx.db, ctx.crewId, id);
    // Nothing changed since (RSVPs bump the version too), so whoever moved up is still in.
    await bumpEventVersion(ctx.db, ev, version);
    await ctx.db.update(s.events).set(fromJsonPatch(before)).where(eq(s.events.id, ev.id));
    // Whoever moved up goes back to the place they had on the waitlist.
    for (const p of promoted)
      await ctx.db
        .update(s.rsvps)
        .set({
          status: "waitlist",
          note: p.note,
          setBy: p.setBy,
          waitlistedAt: new Date(p.waitlistedAt),
          updatedAt: ctx.now,
        })
        .where(and(eq(s.rsvps.eventId, ev.id), eq(s.rsvps.personId, p.personId), eq(s.rsvps.status, "in")));
    return {
      summary: `Restored ${ev.title}'s previous details${promoted.length ? ` and its waitlist` : ""}`,
    };
  },
});

export interface CancelPreview {
  eventId: string;
  title: string;
  when: string;
  /** People who said they're in: they need telling. */
  peopleIn: string[];
  chat: { url: string; label: string } | null;
}

export const cancelEvent = defineConsequential({
  name: "cancel_event",
  title: "Cancel an event",
  description:
    "Cancel an event. Without confirmToken this previews (who's in and needs telling, the chat link) and returns a confirmToken; call again with it to cancel. ocaptain doesn't notify anyone: use draft_chat_update and your own messaging.",
  scope: "schedule",
  destructive: true,
  input: z.object({ eventId, reason: optText(200) }),
  async plan(ctx, input) {
    const d = await eventDetailById(ctx, input.eventId);
    if (d.status === "cancelled")
      throw new CommandError(
        "rejected",
        `${d.title} is already cancelled. Use undo on the cancellation to restore it.`,
      );
    const peopleIn = d.rsvps.filter((r) => r.status === "in").map((r) => r.name);
    const changes: CancelPreview = { eventId: d.id, title: d.title, when: d.when, peopleIn, chat: d.chat };
    return {
      targetVersion: d.version,
      changes,
      summary: `Cancel ${d.title} (${d.when}). ${peopleIn.length} ${peopleIn.length === 1 ? "person is" : "people are"} in${
        d.chat ? ` — tell them in ${d.chat.label}` : ""
      }.`,
    };
  },
  async apply(ctx, input, plan) {
    const ev = await loadEvent(ctx.db, ctx.crewId, input.eventId);
    const version = await bumpEventVersion(ctx.db, ev);
    const notes = input.reason ? [ev.notes, `Cancelled: ${input.reason}`].filter(Boolean).join("\n") : ev.notes;
    await ctx.db.update(s.events).set({ status: "cancelled", notes }).where(eq(s.events.id, ev.id));
    return {
      result: await eventDetailById(ctx, ev.id),
      summary: `Cancelled ${plan.changes.title} (${plan.changes.when})`,
      undo: { eventId: ev.id, version, notes: ev.notes },
    };
  },
  async undo(ctx, data) {
    const {
      eventId: id,
      version,
      notes,
    } = z.object({ eventId: z.string(), version: z.number(), notes: z.string().nullable() }).parse(data);
    const ev = await loadEvent(ctx.db, ctx.crewId, id);
    await bumpEventVersion(ctx.db, ev, version);
    await ctx.db
      .update(s.events)
      .set({ status: "scheduled", notes })
      .where(and(eq(s.events.id, ev.id), eq(s.events.crewId, ctx.crewId)));
    return { summary: `Restored ${ev.title}` };
  },
});
