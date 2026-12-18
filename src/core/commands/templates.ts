/**
 * Series lineup templates (DESIGN §3): a lineup saved on a series ("League
 * 5-1") and applied to any week as a new option. Templates are lineups rows
 * with series_id instead of event_id; event views never load them.
 */
import { and, asc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { getFormat, LINEUP_SYSTEMS, lineupSlots, supportsSystem, type LineupSystem } from "@/domain/formats";
import * as s from "@/db/schema";
import { CommandError, defineWrite, notFound, type Queryable, type RunContext } from "./core";
import { bumpLineupVersion, lineupId, loadLineup, upsertLineup } from "./lineups";
import { loadSeries } from "./resolve";
import { eventId } from "./schemas";

export interface LineupTemplateView {
  id: string;
  seriesId: string;
  name: string;
  system: LineupSystem;
  /** Rotation the team starts in. */
  startRotation: number;
  /** Spots in serve order; archived people show as empty (they're skipped when applied). */
  slots: { key: string; label: string; person: { id: string; name: string } | null }[];
  filled: number;
}

const templateId = z.string().min(1).describe("Template id (get_series lists a series' lineupTemplates)");

type Row = typeof s.lineups.$inferSelect & { slots: Record<string, string> };

async function loadTemplateRows(db: Queryable, seriesIds: string[]): Promise<Row[]> {
  if (!seriesIds.length) return [];
  const rows = await db
    .select()
    .from(s.lineups)
    .where(inArray(s.lineups.seriesId, seriesIds))
    .orderBy(asc(s.lineups.name));
  const slots = rows.length
    ? await db
        .select()
        .from(s.lineupSlots)
        .where(
          inArray(
            s.lineupSlots.lineupId,
            rows.map((r) => r.id),
          ),
        )
    : [];
  return rows.map((r) => ({
    ...r,
    slots: Object.fromEntries(slots.filter((x) => x.lineupId === r.id).map((x) => [x.slotKey, x.personId])),
  }));
}

/** A series' templates, for get_series and the pages. */
export async function templateViews(
  ctx: RunContext,
  series: Pick<typeof s.series.$inferSelect, "id" | "format">,
): Promise<LineupTemplateView[]> {
  const rows = await loadTemplateRows(ctx.db, [series.id]);
  const ids = [...new Set(rows.flatMap((r) => Object.values(r.slots)))];
  const people = ids.length
    ? await ctx.db
        .select({ id: s.people.id, name: s.people.name, archivedAt: s.people.archivedAt })
        .from(s.people)
        .where(and(eq(s.people.crewId, ctx.crewId), inArray(s.people.id, ids)))
    : [];
  const active = new Map(people.filter((p) => !p.archivedAt).map((p) => [p.id, p.name]));
  const format = getFormat(series.format);
  return rows.map((r) => {
    const system = supportsSystem(format, r.system) ? r.system : "standard";
    const slots = lineupSlots(format, system).map((sl) => {
      const pid = r.slots[sl.key];
      const name = pid ? active.get(pid) : undefined;
      return { key: sl.key, label: sl.label, person: pid && name ? { id: pid, name } : null };
    });
    return {
      id: r.id,
      seriesId: series.id,
      name: r.name,
      system: r.system,
      startRotation: r.startRotation,
      slots,
      filled: slots.filter((x) => x.person).length,
    };
  });
}

async function loadTemplate(ctx: RunContext, id: string) {
  const [row] = await ctx.db
    .select({ l: s.lineups, series: s.series })
    .from(s.lineups)
    .innerJoin(s.series, eq(s.series.id, s.lineups.seriesId))
    .where(and(eq(s.lineups.id, id), eq(s.series.crewId, ctx.crewId)));
  if (!row) throw notFound("Lineup template", "get_series lists a series' lineupTemplates.");
  const [withSlots] = await loadTemplateRows(ctx.db, [row.series.id]).then((rs) => rs.filter((r) => r.id === id));
  if (!withSlots) throw notFound("Lineup template");
  return { t: withSlots, series: row.series };
}

async function writeSlots(db: Queryable, id: string, slots: Record<string, string>) {
  await db.delete(s.lineupSlots).where(eq(s.lineupSlots.lineupId, id));
  const rows = Object.entries(slots).map(([slotKey, personId]) => ({ lineupId: id, slotKey, personId }));
  if (rows.length) await db.insert(s.lineupSlots).values(rows);
}

const slotsKey = (slots: Record<string, string>) => JSON.stringify(Object.entries(slots).sort());

const stateSchema = z.object({
  name: z.string(),
  system: z.enum(LINEUP_SYSTEMS),
  // Undo data written before start rotations existed has none: rotation 1.
  startRotation: z.number().int().default(1),
  slots: z.record(z.string(), z.string()),
});

export const saveLineupTemplate = defineWrite({
  name: "save_lineup_template",
  title: "Save a lineup as a series template",
  description:
    "Copy an event's lineup option (its system, starting rotation and who's in which spot) onto the event's series as a template, to apply to other weeks with apply_lineup_template. Saving under a name the series already has replaces that template.",
  scope: "lineup",
  idempotent: true,
  destructive: false,
  input: z.object({
    lineupId,
    name: z.string().trim().min(1).max(40).optional().describe("Template name; defaults to the lineup's name"),
  }),
  async run(ctx, input) {
    const { b, l } = await loadLineup(ctx, input.lineupId);
    if (!b.series)
      throw new CommandError(
        "rejected",
        `${b.ev.title} isn't part of a series, so there's nowhere to save a template.`,
      );
    const name = input.name ?? l.name;
    const [existing] = (await loadTemplateRows(ctx.db, [b.series.id])).filter((r) => r.name === name);
    let id: string;
    if (existing) {
      id = existing.id;
      await bumpLineupVersion(ctx.db, existing, { system: l.system, startRotation: l.startRotation });
    } else {
      const [row] = await ctx.db
        .insert(s.lineups)
        .values({ seriesId: b.series.id, name, system: l.system, startRotation: l.startRotation })
        .returning({ id: s.lineups.id });
      if (!row) throw new Error("insert returned no row");
      id = row.id;
    }
    await writeSlots(ctx.db, id, l.slots);
    const view = (await templateViews(ctx, b.series)).find((t) => t.id === id);
    return {
      result: view,
      summary: `${existing ? "Replaced" : "Saved"} the ${b.series.name} lineup template “${name}”`,
      undo: {
        templateId: id,
        after: { system: l.system, startRotation: l.startRotation, slots: l.slots },
        before: existing
          ? {
              name: existing.name,
              system: existing.system,
              startRotation: existing.startRotation,
              slots: existing.slots,
            }
          : null,
      },
    };
  },
  async undo(ctx, data) {
    const {
      templateId: id,
      after,
      before,
    } = z
      // `after` is missing from entries written before it was recorded; those undo unchecked, as they always did.
      .object({
        templateId: z.string(),
        after: stateSchema.omit({ name: true }).optional(),
        before: stateSchema.nullable(),
      })
      .parse(data);
    const { t } = await loadTemplate(ctx, id);
    if (
      after &&
      (t.system !== after.system ||
        t.startRotation !== after.startRotation ||
        slotsKey(t.slots) !== slotsKey(after.slots))
    )
      throw new CommandError("conflict", `The lineup template “${t.name}” was changed since. Save it again instead.`);
    if (!before) {
      await ctx.db.delete(s.lineups).where(eq(s.lineups.id, t.id));
      return { summary: `Removed the lineup template “${t.name}”` };
    }
    await bumpLineupVersion(ctx.db, t, { system: before.system, startRotation: before.startRotation });
    await writeSlots(ctx.db, t.id, before.slots);
    return { summary: `Restored the lineup template “${t.name}”` };
  },
});

export const applyLineupTemplate = defineWrite({
  name: "apply_lineup_template",
  title: "Apply a lineup template to an event",
  description:
    "Add a new lineup option to an event from one of its series' templates (same spots, same people, same starting rotation). People since archived are left out. The result's checks flag anyone who isn't in for this event. The event's lineups stay as they are.",
  scope: "lineup",
  idempotent: false,
  destructive: false,
  input: z.object({ eventId, templateId }),
  async run(ctx, input) {
    const { t, series } = await loadTemplate(ctx, input.templateId);
    const ev = await ctx.db.query.events.findFirst({
      where: and(eq(s.events.id, input.eventId), eq(s.events.crewId, ctx.crewId)),
    });
    if (!ev) throw notFound("Event", "Use list_events to find event ids.");
    if (ev.seriesId !== series.id)
      throw new CommandError("rejected", `“${t.name}” belongs to ${series.name}, and this event isn't in it.`);
    const ids = Object.values(t.slots);
    const active = new Set(
      ids.length
        ? (
            await ctx.db
              .select({ id: s.people.id, archivedAt: s.people.archivedAt })
              .from(s.people)
              .where(inArray(s.people.id, ids))
          )
            .filter((p) => !p.archivedAt)
            .map((p) => p.id)
        : [],
    );
    const slots = Object.fromEntries(Object.entries(t.slots).filter(([, pid]) => active.has(pid)));
    const taken = new Set(
      (await ctx.db.select({ name: s.lineups.name }).from(s.lineups).where(eq(s.lineups.eventId, ev.id))).map(
        (r) => r.name,
      ),
    );
    let name = t.name;
    for (let n = 2; taken.has(name); n++) name = `${t.name} (${n})`.slice(0, 40);
    const out = await upsertLineup.run(ctx, {
      eventId: ev.id,
      name,
      system: t.system,
      startRotation: t.startRotation,
      slots,
      replaceSlots: true,
    });
    const left = ids.length - Object.keys(slots).length;
    return {
      ...out,
      summary: `${ev.title}: new lineup “${name}” from the ${series.name} template${left ? ` (${left} archived ${left === 1 ? "person" : "people"} left out)` : ""}`,
    };
  },
  undo: (ctx, data) => {
    if (!upsertLineup.undo) throw new Error("upsert_lineup lost its undo");
    return upsertLineup.undo(ctx, data);
  },
});

export const deleteLineupTemplate = defineWrite({
  name: "delete_lineup_template",
  title: "Delete a lineup template",
  description: "Remove a series lineup template. Lineups already made from it stay. Undoable.",
  scope: "lineup",
  idempotent: true,
  destructive: true,
  input: z.object({ templateId }),
  async run(ctx, input) {
    const { t, series } = await loadTemplate(ctx, input.templateId);
    await ctx.db.delete(s.lineups).where(eq(s.lineups.id, t.id));
    return {
      result: { deleted: t.id },
      summary: `Deleted the ${series.name} lineup template “${t.name}”`,
      undo: {
        id: t.id,
        seriesId: series.id,
        state: { name: t.name, system: t.system, startRotation: t.startRotation, slots: t.slots },
        createdAt: t.createdAt.getTime(),
      },
    };
  },
  async undo(ctx, data) {
    const u = z
      .object({
        id: z.string(),
        seriesId: z.string(),
        state: stateSchema,
        /** ms; absent in undo data from before 2026-12-13 (the restored template is then dated now). */
        createdAt: z.number().optional(),
      })
      .parse(data);
    await loadSeries(ctx.db, ctx.crewId, u.seriesId);
    // Saving under a name replaces that template, so a series never has two of one name: keep it so.
    if ((await loadTemplateRows(ctx.db, [u.seriesId])).some((r) => r.id === u.id || r.name === u.state.name))
      throw new CommandError("conflict", `A template called “${u.state.name}” exists again. Leave it as it is.`);
    const people = Object.values(u.state.slots);
    const still = people.length
      ? await ctx.db
          .select({ id: s.people.id })
          .from(s.people)
          .where(and(eq(s.people.crewId, ctx.crewId), inArray(s.people.id, people)))
      : [];
    const keep = new Set(still.map((p) => p.id));
    await ctx.db.insert(s.lineups).values({
      id: u.id,
      seriesId: u.seriesId,
      name: u.state.name,
      system: u.state.system,
      startRotation: u.state.startRotation,
      ...(u.createdAt === undefined ? {} : { createdAt: new Date(u.createdAt) }),
    });
    await writeSlots(
      ctx.db,
      u.id,
      Object.fromEntries(Object.entries(u.state.slots).filter(([, pid]) => keep.has(pid))),
    );
    return { summary: `Restored the lineup template “${u.state.name}”` };
  },
});
