/** Series: a league season, tournament, recurring pickup or open gym (DESIGN §3, flow 6). */
import { and, asc, count, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { getFormat, supportsSystem } from "@/domain/formats";
import { weeklyDates } from "@/domain/recurrence";
import { zonedToUtc } from "@/domain/time";
import * as s from "@/db/schema";
import { CommandError, defineRead, defineWrite, type RunContext } from "./core";
import { assertUntouched, DEFAULT_DURATION_MIN } from "./events";
import { templateViews, type LineupTemplateView } from "./templates";
import { bumpRowVersion, loadEvent, loadSeries, resolvePeople, resolveVenue } from "./resolve";
import {
  coverEmoji,
  expectedVersion,
  formatId,
  hideFromCrewLink,
  isoDate,
  localTime,
  optText,
  personRef,
  rsvpMode,
  seriesKind,
  storedEmoji,
  url,
} from "./schemas";
import { eventSummary, loadEventBundles, personView, type EventSummary, type PersonView } from "./views";

type SeriesRow = typeof s.series.$inferSelect;

export interface SeriesSummary {
  id: string;
  kind: s.SeriesKind;
  name: string;
  format: string;
  venue: { id: string; name: string } | null;
  chat: { url: string; label: string } | null;
  /** Cover emoji its events show unless they set their own. Null = the crew emoji (ADR 0015). */
  coverEmoji: string | null;
  allowTypewriter: boolean;
  coed: { category: string; minOnCourt: number } | null;
  /** @deprecated Always null (ADR 0018: anyone can answer on a link). Dropped in a later release. */
  rsvpMode: s.RsvpMode | null;
  /** Its events stay off the crew's RSVP link (ADR 0014). */
  hideFromCrewLink: boolean;
  /** A shared photo album for recaps (draft_recap); events can override it. */
  album: { url: string; label: string } | null;
  archived: boolean;
  regulars: number;
  subs: number;
  /** Pass back as update_series's expectedVersion. */
  version: number;
}

export interface SeriesDetail extends SeriesSummary {
  roster: (PersonView & { role: "regular" | "sub" })[];
  upcoming: EventSummary[];
  /** Saved lineups to apply to any week (apply_lineup_template). */
  lineupTemplates: LineupTemplateView[];
}

async function summaries(ctx: RunContext, rows: SeriesRow[]): Promise<SeriesSummary[]> {
  if (!rows.length) return [];
  const ids = rows.map((r) => r.id);
  const [roster, venues] = await Promise.all([
    ctx.db.select().from(s.seriesRoster).where(inArray(s.seriesRoster.seriesId, ids)),
    ctx.db.select().from(s.venues).where(eq(s.venues.crewId, ctx.crewId)),
  ]);
  return rows.map((r) => {
    const v = venues.find((x) => x.id === r.defaultVenueId);
    const mine = roster.filter((x) => x.seriesId === r.id);
    return {
      id: r.id,
      kind: r.kind,
      name: r.name,
      format: r.format,
      venue: v ? { id: v.id, name: v.name } : null,
      chat: r.chatUrl ? { url: r.chatUrl, label: r.chatLabel ?? "Chat" } : null,
      coverEmoji: r.coverEmoji,
      allowTypewriter: r.allowTypewriter,
      coed: r.coedCategory && r.coedMinOnCourt ? { category: r.coedCategory, minOnCourt: r.coedMinOnCourt } : null,
      rsvpMode: null,
      hideFromCrewLink: r.hideFromCrewLink,
      album: r.albumUrl ? { url: r.albumUrl, label: r.albumLabel ?? "Photos" } : null,
      archived: r.archivedAt !== null,
      regulars: mine.filter((x) => x.role === "regular").length,
      subs: mine.filter((x) => x.role === "sub").length,
      version: r.version,
    };
  });
}

export async function seriesDetail(ctx: RunContext, id: string): Promise<SeriesDetail> {
  const row = await loadSeries(ctx.db, ctx.crewId, id);
  const [summary] = await summaries(ctx, [row]);
  if (!summary) throw new Error("summary missing");
  const roster = await ctx.db
    .select({ role: s.seriesRoster.role, person: s.people })
    .from(s.seriesRoster)
    .innerJoin(s.people, eq(s.people.id, s.seriesRoster.personId))
    .where(eq(s.seriesRoster.seriesId, id))
    .orderBy(asc(s.people.name));
  const upcoming = await loadEventBundles(ctx.db, ctx.crewId, { seriesId: id, from: ctx.now, limit: 20 });
  const lineupTemplates = await templateViews(ctx, row);
  return {
    ...summary,
    lineupTemplates,
    roster: roster.map((r) => ({ ...personView(r.person, ctx), role: r.role })),
    upcoming: upcoming.map((b) => eventSummary(b, ctx.crew)),
  };
}

export const listSeries = defineRead({
  name: "list_series",
  title: "List series",
  description: "Leagues, tournaments, recurring pickup and open gyms, with format, venue, chat link and roster size.",
  scope: "read",
  input: z.object({ includeArchived: z.boolean().default(false) }),
  async run(ctx, input): Promise<SeriesSummary[]> {
    const rows = await ctx.db
      .select()
      .from(s.series)
      .where(eq(s.series.crewId, ctx.crewId))
      .orderBy(asc(s.series.name));
    return summaries(
      ctx,
      rows.filter((r) => input.includeArchived || !r.archivedAt),
    );
  },
});

export const getSeries = defineRead({
  name: "get_series",
  title: "Get a series",
  description: "One series with its roster (regulars and subs) and upcoming events.",
  scope: "read",
  input: z.object({ seriesId: z.string().min(1) }),
  run: (ctx, input) => seriesDetail(ctx, input.seriesId),
});

const rosterEntry = z.object({ person: personRef, role: z.enum(["regular", "sub"]).default("regular") });

export const createSeries = defineWrite({
  name: "create_series",
  title: "Create a series",
  description:
    'Create a league/tournament/pickup/open-gym series with optional roster and a weekly schedule that generates its events (skip dates push the season out by default). League events are titled "Week N"; others use the series name.',
  scope: "schedule",
  idempotent: false,
  destructive: false,
  input: z.object({
    kind: seriesKind,
    name: z.string().trim().min(1).max(80),
    format: formatId,
    venue: z.string().optional().describe("Default venue id or name"),
    chatUrl: url.optional(),
    chatLabel: optText(40),
    rsvpMode: rsvpMode.optional(),
    coverEmoji,
    allowTypewriter: z.boolean().default(false).describe("House rule: allow middle typewriting (typewriter) lineups"),
    hideFromCrewLink: hideFromCrewLink.default(false),
    albumUrl: url.optional().describe("A shared photo album link, for recaps"),
    albumLabel: optText(40),
    coed: z
      .object({ category: z.string().trim().min(1).max(20), minOnCourt: z.number().int().min(1).max(6) })
      .optional()
      .describe("Coed rule: at least minOnCourt players of this lineup category on court"),
    roster: z.array(rosterEntry).max(60).default([]),
    schedule: z
      .object({
        firstDate: isoDate,
        time: localTime,
        weeks: z.number().int().min(1).max(52),
        durationMinutes: z
          .number()
          .int()
          .min(15)
          .max(24 * 60)
          .default(DEFAULT_DURATION_MIN),
        skipDates: z.array(isoDate).max(52).default([]),
        extendOnSkip: z.boolean().default(true),
      })
      .optional(),
  }),
  async run(ctx, input) {
    const format = getFormat(input.format);
    if (input.allowTypewriter && !supportsSystem(format, "typewriter"))
      throw new CommandError("invalid_input", `${format.label} has no typewriter system; only 6s 5-1 and 6-2 do.`);
    const venue = input.venue ? await resolveVenue(ctx.db, ctx.crewId, input.venue) : null;
    const people = await resolvePeople(
      ctx.db,
      ctx.crewId,
      input.roster.map((r) => r.person),
    );
    const twice = people.filter((p, i) => people.findIndex((q) => q.id === p.id) !== i);
    if (twice.length)
      throw new CommandError(
        "invalid_input",
        `The roster lists ${[...new Set(twice.map((p) => p.name))].join(", ")} twice. Make each person a regular or a sub, not both.`,
      );

    const [row] = await ctx.db
      .insert(s.series)
      .values({
        crewId: ctx.crewId,
        kind: input.kind,
        name: input.name,
        format: input.format,
        defaultVenueId: venue?.id ?? null,
        chatUrl: input.chatUrl ?? null,
        chatLabel: input.chatLabel ?? null,
        coverEmoji: storedEmoji(input.coverEmoji) ?? null,
        allowTypewriter: input.allowTypewriter,
        hideFromCrewLink: input.hideFromCrewLink,
        albumUrl: input.albumUrl ?? null,
        albumLabel: input.albumLabel ?? null,
        coedCategory: input.coed?.category ?? null,
        coedMinOnCourt: input.coed?.minOnCourt ?? null,
      })
      .returning();
    if (!row) throw new Error("insert returned no row");
    if (people.length)
      await ctx.db
        .insert(s.seriesRoster)
        .values(people.map((p, i) => ({ seriesId: row.id, personId: p.id, role: input.roster[i]?.role ?? "regular" })));

    let eventIds: string[] = [];
    const sch = input.schedule;
    if (sch) {
      const dates = weeklyDates(sch.firstDate, sch.weeks, sch.skipDates, { extendOnSkip: sch.extendOnSkip });
      const inserted = await ctx.db
        .insert(s.events)
        .values(
          dates.map((d, i) => {
            const startsAt = zonedToUtc(d, sch.time, ctx.crew.timezone);
            return {
              crewId: ctx.crewId,
              seriesId: row.id,
              kind: input.kind,
              title: input.kind === "league" ? `Week ${i + 1}` : input.name,
              format: input.format,
              venueId: venue?.id ?? null,
              startsAt,
              endsAt: new Date(startsAt.getTime() + sch.durationMinutes * 60_000),
            };
          }),
        )
        .returning({ id: s.events.id });
      eventIds = inserted.map((e) => e.id);
    }
    const detail = await seriesDetail(ctx, row.id);
    return {
      result: detail,
      summary: `Created ${row.name}${eventIds.length ? ` with ${eventIds.length} events` : ""}${
        people.length ? ` and ${people.length} on the roster` : ""
      }`,
      undo: { seriesId: row.id, eventIds },
    };
  },
  async undo(ctx, data) {
    const { seriesId, eventIds } = z.object({ seriesId: z.string(), eventIds: z.array(z.string()) }).parse(data);
    const row = await loadSeries(ctx.db, ctx.crewId, seriesId);
    const refuse = (what: string) =>
      new CommandError(
        "conflict",
        `${row.name} has ${what} since it was created, so undo can't delete it. Archive it instead.`,
        undefined,
        `Use archive_series with seriesId ${row.id}.`,
      );
    // Deleting the series cascades to everything hanging off it, so only a series nobody has built on goes.
    const [charges, templates] = await Promise.all([
      ctx.db.select({ n: count() }).from(s.charges).where(eq(s.charges.seriesId, seriesId)),
      ctx.db.select({ n: count() }).from(s.lineups).where(eq(s.lineups.seriesId, seriesId)),
    ]);
    if (row.version !== 1 || (charges[0]?.n ?? 0) + (templates[0]?.n ?? 0) > 0)
      throw refuse("charges, lineup templates or edits");
    for (const id of eventIds) {
      const ev = await loadEvent(ctx.db, ctx.crewId, id);
      try {
        await assertUntouched(ctx, ev, 1);
      } catch (e) {
        if (e instanceof CommandError && e.code === "conflict") throw refuse("RSVPs, lineups, charges or edits");
        throw e;
      }
    }
    const extra = await ctx.db.select({ id: s.events.id }).from(s.events).where(eq(s.events.seriesId, seriesId));
    if (extra.some((e) => !eventIds.includes(e.id))) throw refuse("events added");
    if (eventIds.length) await ctx.db.delete(s.events).where(inArray(s.events.id, eventIds));
    await ctx.db.delete(s.series).where(eq(s.series.id, seriesId));
    return { summary: `Deleted ${row.name}` };
  },
});

export const setSeriesRoster = defineWrite({
  name: "set_series_roster",
  title: "Change a series roster",
  description:
    "Add people to a series roster (as regular or sub) or remove them. Regulars without an RSVP show as invited on each event.",
  scope: "schedule",
  idempotent: true,
  destructive: false,
  input: z.object({
    seriesId: z.string().min(1),
    add: z.array(rosterEntry).max(60).default([]),
    remove: z.array(personRef).max(60).default([]),
  }),
  async run(ctx, input) {
    const row = await loadSeries(ctx.db, ctx.crewId, input.seriesId);
    const toAdd = await resolvePeople(
      ctx.db,
      ctx.crewId,
      input.add.map((a) => a.person),
    );
    const toRemove = await resolvePeople(ctx.db, ctx.crewId, input.remove);
    const current = await ctx.db.select().from(s.seriesRoster).where(eq(s.seriesRoster.seriesId, row.id));
    const before = current.map((r) => ({ personId: r.personId, role: r.role }));

    const changes: string[] = [];
    for (const [i, p] of toAdd.entries()) {
      const role = input.add[i]?.role ?? "regular";
      const was = current.find((r) => r.personId === p.id);
      if (was?.role === role) continue;
      await ctx.db
        .insert(s.seriesRoster)
        .values({ seriesId: row.id, personId: p.id, role })
        .onConflictDoUpdate({ target: [s.seriesRoster.seriesId, s.seriesRoster.personId], set: { role } });
      changes.push(`+${p.name}${role === "sub" ? " (sub)" : ""}`);
    }
    for (const p of toRemove) {
      if (!current.some((r) => r.personId === p.id)) continue;
      await ctx.db
        .delete(s.seriesRoster)
        .where(and(eq(s.seriesRoster.seriesId, row.id), eq(s.seriesRoster.personId, p.id)));
      changes.push(`−${p.name}`);
    }
    const detail = await seriesDetail(ctx, row.id);
    if (!changes.length) return { result: detail, summary: `No roster changes for ${row.name}`, noop: true };
    const after = detail.roster.map((r) => ({ personId: r.id, role: r.role }));
    return {
      result: detail,
      summary: `${row.name} roster: ${changes.join(", ")}`,
      undo: { seriesId: row.id, before, after },
    };
  },
  async undo(ctx, data) {
    const entries = z.array(z.object({ personId: z.string(), role: z.enum(["regular", "sub"]) }));
    const { seriesId, before, after } = z.object({ seriesId: z.string(), before: entries, after: entries }).parse(data);
    const row = await loadSeries(ctx.db, ctx.crewId, seriesId);
    const key = (xs: { personId: string; role: string }[]) =>
      xs
        .map((x) => `${x.personId}:${x.role}`)
        .sort()
        .join();
    const now = await ctx.db.select().from(s.seriesRoster).where(eq(s.seriesRoster.seriesId, row.id));
    if (key(now) !== key(after))
      throw new CommandError("conflict", `${row.name}'s roster changed again since. Edit it directly instead.`);
    await ctx.db.delete(s.seriesRoster).where(eq(s.seriesRoster.seriesId, row.id));
    if (before.length) await ctx.db.insert(s.seriesRoster).values(before.map((b) => ({ ...b, seriesId: row.id })));
    return { summary: `Restored ${row.name}'s previous roster` };
  },
});

export const archiveSeries = defineWrite({
  name: "archive_series",
  title: "Archive or restore a series",
  description:
    "Archive a finished or abandoned series: it leaves list_series (unless includeArchived) and its shared RSVP link stops working, but its events, RSVPs, lineups and charges stay. Its upcoming events are left as they are; cancel any that won't happen with cancel_event. archived=false restores it (and its RSVP link).",
  scope: "schedule",
  idempotent: true,
  destructive: false,
  input: z.object({
    seriesId: z.string().min(1),
    archived: z.boolean().default(true),
    expectedVersion: expectedVersion.describe("The series version you read; fails with `conflict` if it changed"),
  }),
  async run(ctx, input) {
    const row = await loadSeries(ctx.db, ctx.crewId, input.seriesId);
    const what = { label: row.name, reread: "get_series" };
    const was = row.archivedAt !== null;
    if (was === input.archived) {
      if (input.expectedVersion !== undefined && input.expectedVersion !== row.version)
        await bumpRowVersion(ctx.db, s.series, row, what, input.expectedVersion);
      return {
        result: await seriesDetail(ctx, row.id),
        summary: `${row.name} is already ${was ? "archived" : "active"}`,
        noop: true,
      };
    }
    await bumpRowVersion(ctx.db, s.series, row, what, input.expectedVersion);
    await ctx.db
      .update(s.series)
      .set({ archivedAt: input.archived ? ctx.now : null })
      .where(and(eq(s.series.id, row.id), eq(s.series.crewId, ctx.crewId)));
    const detail = await seriesDetail(ctx, row.id);
    const left = detail.upcoming.filter((e) => e.status === "scheduled").length;
    return {
      result: detail,
      summary: input.archived
        ? `Archived ${row.name}${left ? ` (${left} upcoming ${left === 1 ? "event is" : "events are"} still scheduled)` : ""}`
        : `Restored ${row.name}`,
      undo: { seriesId: row.id, archived: was },
    };
  },
  async undo(ctx, data) {
    const { seriesId, archived } = z.object({ seriesId: z.string(), archived: z.boolean() }).parse(data);
    const row = await loadSeries(ctx.db, ctx.crewId, seriesId);
    if ((row.archivedAt !== null) === archived)
      return { summary: `${row.name} is already ${archived ? "archived" : "active"}` };
    await bumpRowVersion(ctx.db, s.series, row, { label: row.name, reread: "get_series" });
    await ctx.db
      .update(s.series)
      .set({ archivedAt: archived ? ctx.now : null })
      .where(and(eq(s.series.id, row.id), eq(s.series.crewId, ctx.crewId)));
    return { summary: `${archived ? "Archived" : "Restored"} ${row.name}` };
  },
});

type SeriesPatch = Partial<
  Pick<
    SeriesRow,
    "name" | "chatUrl" | "chatLabel" | "allowTypewriter" | "coverEmoji" | "hideFromCrewLink" | "albumUrl" | "albumLabel"
  >
>;
const SERIES_FIELD_LABELS: Record<keyof SeriesPatch, string> = {
  name: "name",
  chatUrl: "chat link",
  chatLabel: "chat label",
  allowTypewriter: "middle typewriting rule",
  coverEmoji: "cover",
  hideFromCrewLink: "crew link",
  albumUrl: "album link",
  albumLabel: "album label",
};
const sameValue = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

export const updateSeries = defineWrite({
  name: "update_series",
  title: "Edit a series",
  description: `Rename a series or change its chat link, cover emoji, middle typewriting house rule, its shared photo album link (albumUrl, for draft_recap), or whether its events show on the crew's RSVP link (hideFromCrewLink). rsvpMode is deprecated and ignored: anyone can answer on a link. Existing events keep their own format and venue.`,
  scope: "schedule",
  idempotent: true,
  destructive: false,
  input: z.object({
    seriesId: z.string().min(1),
    name: z.string().trim().min(1).max(80).optional(),
    chatUrl: url.nullable().optional(),
    chatLabel: optText(40),
    rsvpMode: rsvpMode.nullable().optional(),
    allowTypewriter: z.boolean().optional(),
    coverEmoji,
    hideFromCrewLink: hideFromCrewLink.optional(),
    albumUrl: url.nullable().optional().describe("A shared photo album link, for recaps (draft_recap); null clears"),
    albumLabel: optText(40),
    expectedVersion: expectedVersion.describe("The series version you read; fails with `conflict` if it changed"),
  }),
  async run(ctx, { seriesId, expectedVersion: expected, coverEmoji: cover, ...rest }) {
    // Only the fields a series still has: rsvpMode is accepted and ignored (ADR 0018).
    const patch: SeriesPatch = Object.fromEntries(
      Object.entries({ ...rest, coverEmoji: storedEmoji(cover) }).filter(([k]) => k in SERIES_FIELD_LABELS),
    );
    const row = await loadSeries(ctx.db, ctx.crewId, seriesId);
    const what = { label: row.name, reread: "get_series" };
    if (expected !== undefined && expected !== row.version) await bumpRowVersion(ctx.db, s.series, row, what, expected);
    if (patch.allowTypewriter && !supportsSystem(getFormat(row.format), "typewriter"))
      throw new CommandError("invalid_input", `${getFormat(row.format).label} has no typewriter system.`);
    const changes = Object.fromEntries(
      Object.entries(patch).filter(([k, v]) => v !== undefined && !sameValue(row[k as keyof SeriesPatch], v)),
    ) as SeriesPatch;
    const keys = Object.keys(changes) as (keyof SeriesPatch)[];
    if (!keys.length)
      return { result: await seriesDetail(ctx, row.id), summary: `No changes to ${row.name}`, noop: true };
    const before = Object.fromEntries(keys.map((k) => [k, row[k]])) as SeriesPatch;
    await bumpRowVersion(ctx.db, s.series, row, what, expected);
    await ctx.db.update(s.series).set(changes).where(eq(s.series.id, row.id));
    return {
      result: await seriesDetail(ctx, row.id),
      summary: `Updated ${changes.name ?? row.name} (${keys.map((k) => SERIES_FIELD_LABELS[k]).join(", ")})`,
      undo: { seriesId: row.id, before, after: changes },
    };
  },
  async undo(ctx, data) {
    const patch = z.record(z.string(), z.unknown());
    const { seriesId, before, after } = z.object({ seriesId: z.string(), before: patch, after: patch }).parse(data);
    const row = await loadSeries(ctx.db, ctx.crewId, seriesId);
    if (Object.entries(after).some(([k, v]) => !sameValue(row[k as keyof SeriesPatch], v)))
      throw new CommandError("conflict", `${row.name} was edited again since. Edit it directly instead.`);
    await bumpRowVersion(ctx.db, s.series, row, { label: row.name, reread: "get_series" });
    await ctx.db
      .update(s.series)
      .set(before as SeriesPatch)
      .where(and(eq(s.series.id, row.id), eq(s.series.crewId, ctx.crewId)));
    return { summary: `Restored ${row.name}'s previous settings` };
  },
});
