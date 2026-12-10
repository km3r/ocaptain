/**
 * Lineups (DESIGN §3, §5, §11.3): named options for an event ("Plan A",
 * "No Sam"), each with a system (standard or single-middle typewriter), the
 * rotation it starts in, and slot assignments. One option can be primary; coverage follows its system.
 * Checks come back in plain words with every result.
 */
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import {
  getFormat,
  LINEUP_SYSTEMS,
  lineupSlots,
  rotationCount,
  supportsSystem,
  type FormatDef,
  type LineupSystem,
} from "@/domain/formats";
import { clearSlot, placePlayer, switchLineupSystem } from "@/domain/lineup";
import { suggestLineup, suggestSystem } from "@/domain/suggest";
import * as s from "@/db/schema";
import { CommandError, defineRead, defineWrite, notFound, type Queryable, type RunContext } from "./core";
import { resolvePeople } from "./resolve";
import { eventId, personRef } from "./schemas";
import {
  allowsTypewriter,
  lineupChecks,
  lineupView,
  loadEventBundles,
  type EventBundle,
  type LineupView,
  type LineupWithSlots,
} from "./views";

export const lineupId = z.string().min(1).describe("Lineup id (from get_event's lineups, or upsert_lineup)");
const system = z
  .enum(LINEUP_SYSTEMS)
  .describe(
    '"standard", or "typewriter": one middle who stays at the net, and a libero (spot "L") who rotates in the second middle\'s spot (house rule)',
  );
const startRotation = z
  .number()
  .int()
  .min(1)
  .max(6)
  .describe(
    "Rotation the team starts in, 1-6. Rotation 1 has the first spot (the setter) right back (zone 1); each later rotation is one clockwise turn on (rotation 2: setter middle back)",
  );

const SYSTEM_WORDS: Record<LineupSystem, string> = { standard: "standard", typewriter: "middle typewriting" };

// ── Loading ──────────────────────────────────────────────────────────────

async function bundleFor(ctx: RunContext, eventIdValue: string): Promise<EventBundle> {
  const [b] = await loadEventBundles(ctx.db, ctx.crewId, { ids: [eventIdValue], includeCancelled: true });
  if (!b) throw notFound("Event", "Use list_events to find event ids.");
  return b;
}

/** A lineup in this crew, with its event's bundle. */
export async function loadLineup(ctx: RunContext, id: string): Promise<{ b: EventBundle; l: LineupWithSlots }> {
  const [row] = await ctx.db
    .select({ eventId: s.lineups.eventId })
    .from(s.lineups)
    .innerJoin(s.events, eq(s.events.id, s.lineups.eventId))
    .where(and(eq(s.lineups.id, id), eq(s.events.crewId, ctx.crewId)));
  if (!row?.eventId) throw notFound("Lineup", "get_event lists an event's lineups.");
  const b = await bundleFor(ctx, row.eventId);
  const l = b.lineups.find((x) => x.id === id);
  if (!l) throw notFound("Lineup");
  return { b, l };
}

function requireLineupFormat(b: EventBundle): FormatDef {
  const format = getFormat(b.ev.format);
  if (format.slots.length === 0)
    throw new CommandError(
      "rejected",
      `${b.ev.title} is ${format.label.toLowerCase()}: there are no positions to line up.`,
      { format: format.id },
    );
  return format;
}

// ── Writing helpers ──────────────────────────────────────────────────────

interface LineupState {
  name: string;
  system: LineupSystem;
  startRotation: number;
  slots: Record<string, string>;
}
const stateSchema = z.object({
  name: z.string(),
  system: z.enum(LINEUP_SYSTEMS),
  // Undo data written before start rotations existed has none: those lineups started in rotation 1.
  startRotation: z.number().int().default(1),
  slots: z.record(z.string(), z.string()),
});

async function writeSlots(db: Queryable, id: string, slots: Record<string, string>) {
  await db.delete(s.lineupSlots).where(eq(s.lineupSlots.lineupId, id));
  const rows = Object.entries(slots).map(([slotKey, personId]) => ({ lineupId: id, slotKey, personId }));
  if (rows.length) await db.insert(s.lineupSlots).values(rows);
}

/**
 * Optimistic concurrency for lineups and templates (as bumpRowVersion is for
 * people and series): write only if the row is still at the version we read,
 * so two co-captains editing one lineup get a conflict, not a lost edit.
 */
export async function bumpLineupVersion(
  db: Queryable,
  row: { id: string; name: string; version: number },
  set: { name?: string; system?: LineupSystem; startRotation?: number } = {},
): Promise<number> {
  const next = row.version + 1;
  const updated = await db
    .update(s.lineups)
    .set({ ...set, version: next })
    .where(and(eq(s.lineups.id, row.id), eq(s.lineups.version, row.version)))
    .returning({ v: s.lineups.version });
  if (!updated.length)
    throw new CommandError(
      "conflict",
      `“${row.name}” was changed by someone else just now. Reload and try again.`,
      undefined,
      "Call get_lineup (or get_series for a template) and retry.",
    );
  return next;
}

/** Make one lineup the event's primary (or none). */
async function setPrimary(db: Queryable, eventIdValue: string, id: string | null) {
  await db.update(s.lineups).set({ isPrimary: false }).where(eq(s.lineups.eventId, eventIdValue));
  if (id) await db.update(s.lineups).set({ isPrimary: true }).where(eq(s.lineups.id, id));
}

const primaryOf = (b: EventBundle) => b.lineups.find((l) => l.isPrimary)?.id ?? null;

function nextPlanName(b: EventBundle): string {
  const taken = new Set(b.lineups.map((l) => l.name));
  for (let i = 0; i < 26; i++) {
    const name = `Plan ${String.fromCharCode(65 + i)}`;
    if (!taken.has(name)) return name;
  }
  return `Plan ${b.lineups.length + 1}`;
}

/** "Ren at MB2, OH1 cleared, single middle, starts in rotation 3" */
function describeChanges(b: EventBundle, format: FormatDef, before: LineupState | null, after: LineupState): string[] {
  const out: string[] = [];
  if (before && before.name !== after.name) out.push(`renamed “${after.name}”`);
  if (before && before.system !== after.system) out.push(SYSTEM_WORDS[after.system]);
  if (before && before.startRotation !== after.startRotation) out.push(`starts in rotation ${after.startRotation}`);
  const label = (k: string) => lineupSlots(format, after.system).find((x) => x.key === k)?.label ?? k;
  // A switch to single middle benches the second middle by itself: diff against that, not the raw slots.
  const was0 =
    before && before.system !== after.system
      ? switchLineupSystem(format, before.slots, after.system)
      : (before?.slots ?? {});
  const keys = [...new Set([...Object.keys(was0), ...Object.keys(after.slots)])];
  for (const k of keys) {
    const was = was0[k];
    const now = after.slots[k];
    if (now && now !== was) out.push(`${b.nameOf(now)} at ${label(k)}`);
    else if (!now && was) out.push(`${label(k)} cleared`);
  }
  return out;
}

const brief = (xs: string[], max = 4) =>
  xs.length > max ? `${xs.slice(0, max).join(", ")} +${xs.length - max} more` : xs.join(", ");

// ── Reads ────────────────────────────────────────────────────────────────

export const getLineup = defineRead({
  name: "get_lineup",
  title: "Get a lineup",
  description:
    "One lineup option: its system, the rotation it starts in, every spot in serve order (the libero box last) with who's in it, and its checks in plain words (maybes, off-position, empty spots, coed counts). Serve order is where everyone stands in rotation 1: the first spot right back (zone 1), then counter-clockwise (zones 2-6). Each rotation everyone moves one zone clockwise. With middle typewriting the middle and the libero trade places whenever the middle would be in the back row.",
  scope: "read",
  input: z.object({ lineupId }),
  async run(ctx, input): Promise<LineupView> {
    const { b, l } = await loadLineup(ctx, input.lineupId);
    return lineupView(b, l);
  },
});

export interface SuggestionView {
  eventId: string;
  system: LineupSystem;
  /** Why this system, when the caller didn't choose. */
  systemReason: string | null;
  slots: { key: string; label: string; person: { id: string; name: string } | null }[];
  bench: { id: string; name: string }[];
  checks: string[];
  /** Pass this to upsert_lineup as `slots` to save it. */
  saveAs: Record<string, string>;
}

export const suggestLineupCommand = defineRead({
  name: "suggest_lineup",
  title: "Suggest a lineup",
  description:
    "Proposes a lineup from who's in, using each person's ranked positions (best overall fit; first choices before second choices before off-position). Doesn't save anything: show it to the user, then save with upsert_lineup using `saveAs` as `slots`. Without `system`, picks middle typewriting when the house rule (series, or a one-off event's own) allows it and exactly one middle is in.",
  scope: "read",
  input: z.object({ eventId, system: system.optional() }),
  async run(ctx, input): Promise<SuggestionView> {
    const b = await bundleFor(ctx, input.eventId);
    const format = requireLineupFormat(b);
    const allow = allowsTypewriter(b);
    const attendees = b.rsvps.map((r) => ({
      id: r.person.id,
      name: r.person.name,
      positions: r.person.positions,
      status: r.status,
    }));
    const chosen = input.system ?? suggestSystem(format, attendees, allow);
    if (!supportsSystem(format, chosen))
      throw new CommandError("invalid_input", `${format.label} doesn't support middle typewriting.`);
    const { assignments, bench } = suggestLineup(format, attendees, chosen);
    return {
      eventId: b.ev.id,
      system: chosen,
      systemReason:
        input.system || chosen === "standard"
          ? null
          : "Only one middle is in, and the house rule allows middle typewriting: the middle stays at the net, with a libero in the second middle's spot.",
      slots: lineupSlots(format, chosen).map((sl) => {
        const pid = assignments[sl.key];
        return { key: sl.key, label: sl.label, person: pid ? { id: pid, name: b.nameOf(pid) } : null };
      }),
      bench: bench.map((id) => ({ id, name: b.nameOf(id) })),
      checks: lineupChecks(b, chosen, assignments),
      saveAs: assignments,
    };
  },
});

// ── Writes ───────────────────────────────────────────────────────────────

const upsertUndo = z.object({
  lineupId: z.string(),
  eventId: z.string(),
  created: z.boolean(),
  before: stateSchema.nullable(),
  version: z.number(),
  primaryBefore: z.string().nullable(),
});

export const upsertLineup = defineWrite({
  name: "upsert_lineup",
  title: "Create or edit a lineup",
  description:
    'Create a lineup option for an event (omit lineupId), or edit one. `slots` maps spot keys to a person (id or name) or null to clear, e.g. {"MB2": "Ren", "OH1": null}; only the spots you pass change, unless replaceSlots is true. Spots in serve order (5-1): S, OH1, MB1, OPP, OH2, MB2, plus the libero box L; middle typewriting (typewriter) has S, OH1, MB1, OPP, OH2, L, with the libero rotating. Putting someone in a spot takes them out of any other spot. Changing `system` to typewriter benches whoever is in MB2. The first lineup for an event becomes primary. Returns the lineup with its checks.',
  scope: "lineup",
  idempotent: true,
  destructive: false,
  input: z.object({
    eventId: eventId.optional().describe("Required to create; ignored when lineupId is given"),
    lineupId: lineupId.optional(),
    name: z.string().trim().min(1).max(40).optional().describe('e.g. "Plan B · no Sam". Default: the next "Plan X"'),
    system: system.optional(),
    startRotation: startRotation.optional().describe("Rotation the team starts in, 1-6 (default 1)"),
    slots: z
      .record(z.string(), personRef.nullable())
      .optional()
      .describe("Spot key → person (id or name), or null to clear the spot"),
    replaceSlots: z.boolean().default(false).describe("Clear every spot not in `slots`"),
    makePrimary: z.boolean().optional().describe("Make this the event's primary lineup"),
    expectedVersion: z
      .number()
      .int()
      .positive()
      .optional()
      .describe("The lineup version you read; fails with `conflict` if it changed since"),
  }),
  async run(ctx, input) {
    if (!input.eventId && !input.lineupId)
      throw new CommandError("invalid_input", "Pass eventId to create a lineup, or lineupId to edit one.");
    const existing = input.lineupId ? await loadLineup(ctx, input.lineupId) : null;
    const b = existing?.b ?? (await bundleFor(ctx, input.eventId ?? ""));
    const format = requireLineupFormat(b);
    if (b.ev.status === "cancelled") throw new CommandError("rejected", `${b.ev.title} is cancelled.`);
    const l = existing?.l ?? null;
    if (l && input.expectedVersion !== undefined && input.expectedVersion !== l.version)
      throw new CommandError(
        "conflict",
        `“${l.name}” changed since you opened it. Reload and try again.`,
        { currentVersion: l.version },
        `Version is ${l.version}, you had ${input.expectedVersion}. Call get_lineup and retry.`,
      );

    const before: LineupState | null = l
      ? { name: l.name, system: l.system, startRotation: l.startRotation, slots: { ...l.slots } }
      : null;
    const nextSystem = input.system ?? l?.system ?? "standard";
    if (!supportsSystem(format, nextSystem))
      throw new CommandError("invalid_input", `${format.label} doesn't support middle typewriting.`);

    let slots: Record<string, string> = before ? { ...before.slots } : {};
    if (before && before.system !== nextSystem) slots = switchLineupSystem(format, slots, nextSystem);
    if (input.replaceSlots) slots = {};

    const patch = Object.entries(input.slots ?? {});
    const valid = lineupSlots(format, nextSystem).map((x) => x.key);
    const bad = patch.filter(([k]) => !valid.includes(k)).map(([k]) => k);
    if (bad.length)
      throw new CommandError(
        "invalid_input",
        `${bad.join(", ")} ${bad.length === 1 ? "isn't a spot" : "aren't spots"} in this lineup. Spots: ${valid.join(", ")}.`,
        { validSlots: valid },
      );
    const refs = patch.flatMap(([, v]) => (v ? [v] : []));
    const people = refs.length ? await resolvePeople(ctx.db, ctx.crewId, refs) : [];
    let i = 0;
    for (const [key, ref] of patch) {
      if (!ref) {
        slots = clearSlot(slots, key);
        continue;
      }
      const person = people[i++];
      if (person) slots = placePlayer(slots, key, person.id);
    }

    const rotations = rotationCount(format, nextSystem);
    const nextStart = input.startRotation ?? l?.startRotation ?? 1;
    if (nextStart > rotations)
      throw new CommandError("invalid_input", `${format.label} has ${rotations} rotations: pick 1-${rotations}.`);
    const after: LineupState = {
      name: input.name ?? l?.name ?? nextPlanName(b),
      system: nextSystem,
      startRotation: nextStart,
      slots,
    };
    const primaryBefore = primaryOf(b);
    const wantPrimary = input.makePrimary === true || (!l && b.lineups.length === 0);
    const changes = describeChanges(b, format, before, after);
    const primaryChange = wantPrimary && primaryBefore !== l?.id;

    if (l && !changes.length && !primaryChange)
      return { result: lineupView(b, l), summary: `No changes to “${l.name}”`, noop: true };

    let id: string;
    let version: number;
    if (l) {
      id = l.id;
      version = await bumpLineupVersion(ctx.db, l, {
        name: after.name,
        system: after.system,
        startRotation: after.startRotation,
      });
    } else {
      const [row] = await ctx.db
        .insert(s.lineups)
        .values({ eventId: b.ev.id, name: after.name, system: after.system, startRotation: after.startRotation })
        .returning();
      if (!row) throw new Error("insert returned no row");
      id = row.id;
      version = row.version;
    }
    await writeSlots(ctx.db, id, after.slots);
    if (wantPrimary) await setPrimary(ctx.db, b.ev.id, id);

    const fresh = await loadLineup(ctx, id);
    const what = [...changes, ...(primaryChange && l ? ["made primary"] : [])];
    return {
      result: lineupView(fresh.b, fresh.l),
      summary: l
        ? `${b.ev.title}: “${after.name}” ${brief(what)}`
        : `${b.ev.title}: new lineup “${after.name}”${after.system === "typewriter" ? " (middle typewriting)" : ""}`,
      undo: { lineupId: id, eventId: b.ev.id, created: !l, before, version, primaryBefore },
    };
  },
  async undo(ctx, data) {
    const u = upsertUndo.parse(data);
    const { b, l } = await loadLineup(ctx, u.lineupId);
    if (l.version !== u.version)
      throw new CommandError("conflict", `“${l.name}” was edited again since. Change it directly instead.`);
    if (u.created || !u.before) {
      await ctx.db.delete(s.lineups).where(eq(s.lineups.id, l.id));
      if (l.isPrimary) await setPrimary(ctx.db, b.ev.id, u.primaryBefore);
      return { summary: `Removed “${l.name}” from ${b.ev.title}` };
    }
    await bumpLineupVersion(ctx.db, l, {
      name: u.before.name,
      system: u.before.system,
      startRotation: u.before.startRotation,
    });
    await writeSlots(ctx.db, l.id, u.before.slots);
    if (primaryOf(b) !== u.primaryBefore) await setPrimary(ctx.db, b.ev.id, u.primaryBefore);
    return { summary: `Restored “${u.before.name}” for ${b.ev.title}` };
  },
});

export const setPrimaryLineup = defineWrite({
  name: "set_primary_lineup",
  title: "Make a lineup primary",
  description:
    "Mark one lineup option as the event's primary (the plan). Coverage follows the primary's system: middle typewriting needs one MB plus anyone.",
  scope: "lineup",
  idempotent: true,
  destructive: false,
  input: z.object({ lineupId }),
  async run(ctx, input) {
    const { b, l } = await loadLineup(ctx, input.lineupId);
    const previous = primaryOf(b);
    if (previous === l.id) return { result: lineupView(b, l), summary: `“${l.name}” is already primary`, noop: true };
    await setPrimary(ctx.db, b.ev.id, l.id);
    const fresh = await loadLineup(ctx, l.id);
    return {
      result: lineupView(fresh.b, fresh.l),
      summary: `${b.ev.title}: “${l.name}” is the primary lineup`,
      undo: { eventId: b.ev.id, lineupId: l.id, previous },
    };
  },
  async undo(ctx, data) {
    const u = z.object({ eventId: z.string(), lineupId: z.string(), previous: z.string().nullable() }).parse(data);
    const { b } = await loadLineup(ctx, u.lineupId);
    if (primaryOf(b) !== u.lineupId)
      throw new CommandError("conflict", "The primary lineup changed again since. Pick it directly instead.");
    await setPrimary(ctx.db, u.eventId, u.previous);
    return { summary: `${b.ev.title}: primary lineup restored` };
  },
});

const deletedSchema = stateSchema.extend({
  lineupId: z.string(),
  eventId: z.string(),
  isPrimary: z.boolean(),
  createdAt: z.number(),
});

export const deleteLineup = defineWrite({
  name: "delete_lineup",
  title: "Delete a lineup",
  description:
    "Remove a lineup option. If it was primary, the oldest remaining option becomes primary. Undoable with undo.",
  scope: "lineup",
  idempotent: false,
  destructive: true,
  input: z.object({ lineupId }),
  async run(ctx, input) {
    const { b, l } = await loadLineup(ctx, input.lineupId);
    await ctx.db.delete(s.lineups).where(eq(s.lineups.id, l.id));
    const rest = b.lineups.filter((x) => x.id !== l.id);
    if (l.isPrimary && rest[0]) await setPrimary(ctx.db, b.ev.id, rest[0].id);
    return {
      result: { deleted: l.id, eventId: b.ev.id, remaining: rest.map((x) => ({ id: x.id, name: x.name })) },
      summary: `${b.ev.title}: deleted lineup “${l.name}”`,
      undo: {
        lineupId: l.id,
        eventId: b.ev.id,
        name: l.name,
        system: l.system,
        startRotation: l.startRotation,
        slots: l.slots,
        isPrimary: l.isPrimary,
        createdAt: l.createdAt.getTime(),
      },
    };
  },
  async undo(ctx, data) {
    const u = deletedSchema.parse(data);
    const b = await bundleFor(ctx, u.eventId);
    if (b.lineups.some((x) => x.id === u.lineupId))
      throw new CommandError("conflict", `“${u.name}” already exists again.`);
    await ctx.db.insert(s.lineups).values({
      id: u.lineupId,
      eventId: u.eventId,
      name: u.name,
      system: u.system,
      startRotation: u.startRotation,
      createdAt: new Date(u.createdAt),
    });
    await writeSlots(ctx.db, u.lineupId, u.slots);
    if (u.isPrimary) await setPrimary(ctx.db, u.eventId, u.lineupId);
    return { summary: `${b.ev.title}: restored lineup “${u.name}”` };
  },
});
