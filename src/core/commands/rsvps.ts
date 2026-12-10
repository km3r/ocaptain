/** RSVPs: who's in. Organizers set them for anyone; players (M4) only for themselves. */
import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import type { RsvpStatus } from "@/domain/types";
import { nextWaitlistedAt } from "@/domain/waitlist";
import * as s from "@/db/schema";
import { queueMovedUp } from "../push";
import { CommandError, defineWrite } from "./core";
import { eventDetailById } from "./events";
import { bumpEventVersion, loadEvent, resolvePeople } from "./resolve";
import { eventId, expectedVersion, personRef, rsvpStatus } from "./schemas";
import type { EventDetail } from "./views";
import { describePromoted, promoteFromWaitlist } from "./waitlist";

export interface RsvpChange {
  personId: string;
  name: string;
  from: RsvpStatus | null;
  to: RsvpStatus;
  /** True when they moved up from the waitlist by themselves, because this write opened a spot (ADR 0022). */
  promoted?: true;
}

const rowState = z.object({
  status: rsvpStatus,
  note: z.string().nullable(),
  setBy: z.enum(["organizer", "player"]),
  /** ms; absent in undo data from before ADR 0022. */
  waitlistedAt: z.number().nullable().optional(),
});

const undoSchema = z.object({
  eventId: z.string(),
  changes: z.array(
    z.object({
      personId: z.string(),
      before: rowState.nullable(),
      after: rowState.pick({ status: true, note: true }),
    }),
  ),
});

export const setRsvps = defineWrite({
  name: "set_rsvps",
  title: "Set RSVPs",
  description:
    'Set several people\'s RSVP for one event in one call, e.g. from the group chat: [{person: "Diego", status: "in"}, {person: "Sam", status: "out", note: "knee"}]. Names are resolved; ambiguous names fail with candidates and nothing is saved. Sending the same statuses again changes nothing. When someone in drops on a full event while RSVPs are still open (before the start and the deadline), the first on the waitlist moves up to in, in the same write: they appear in changes with promoted: true, get "you moved up" if they turned notifications on, and undo puts them back in their place. Returns the updated event (with coverage).',
  scope: "rsvp",
  idempotent: true,
  destructive: false,
  input: z.object({
    eventId,
    expectedVersion,
    rsvps: z
      .array(
        z.object({
          person: personRef,
          status: rsvpStatus,
          note: z.string().trim().max(200).nullable().optional().describe('e.g. "late, 7:30"; null clears'),
        }),
      )
      .min(1)
      .max(60),
  }),
  async run(ctx, input) {
    const ev = await loadEvent(ctx.db, ctx.crewId, input.eventId);
    if (ev.status === "cancelled")
      throw new CommandError("rejected", `${ev.title} is cancelled. Restore it before changing RSVPs.`);
    const people = await resolvePeople(
      ctx.db,
      ctx.crewId,
      input.rsvps.map((r) => r.person),
    );
    const seen = new Set<string>();
    for (const p of people) {
      if (seen.has(p.id)) throw new CommandError("invalid_input", `${p.name} is listed twice. Send one status each.`);
      seen.add(p.id);
    }
    const actor = ctx.actor;
    if (actor.kind === "player" && people.some((p) => p.id !== actor.personId))
      throw new CommandError("forbidden", "Players can only set their own RSVP.");

    const existing = await ctx.db.select().from(s.rsvps).where(eq(s.rsvps.eventId, ev.id));
    const inBefore = existing.filter((r) => r.status === "in").length;
    // A shared link's answers are the players' own, like a player link's.
    const setBy = actor.kind === "player" || actor.kind === "link" ? ("player" as const) : ("organizer" as const);
    const changes: RsvpChange[] = [];
    const undo: z.infer<typeof undoSchema>["changes"] = [];

    for (const [i, p] of people.entries()) {
      const want = input.rsvps[i];
      if (!want) continue;
      const cur = existing.find((r) => r.personId === p.id);
      const note = want.note === undefined ? (cur?.note ?? null) : want.note;
      if (cur && cur.status === want.status && cur.note === note) continue;
      // The line's order: a new note keeps your place (ADR 0022).
      const waitlistedAt = nextWaitlistedAt(cur, want.status, ctx.now);
      if (cur) {
        await ctx.db
          .update(s.rsvps)
          .set({ status: want.status, note, setBy, updatedAt: ctx.now, waitlistedAt })
          .where(and(eq(s.rsvps.eventId, ev.id), eq(s.rsvps.personId, p.id)));
      } else {
        await ctx.db.insert(s.rsvps).values({
          eventId: ev.id,
          personId: p.id,
          status: want.status,
          note,
          setBy,
          updatedAt: ctx.now,
          waitlistedAt,
        });
      }
      if (cur?.status !== want.status)
        changes.push({ personId: p.id, name: p.name, from: cur?.status ?? null, to: want.status });
      // An organizer (or their agent) moved someone up: tell them, if they turned notifications on (ADR 0016).
      if (cur?.status === "waitlist" && want.status === "in" && (actor.kind === "user" || actor.kind === "agent"))
        await queueMovedUp(ctx.db, ctx.crew, ev, p.id, ctx.now);
      undo.push({
        personId: p.id,
        before: cur
          ? {
              status: cur.status,
              note: cur.note,
              setBy: cur.setBy,
              waitlistedAt: (cur.waitlistedAt ?? (cur.status === "waitlist" ? cur.updatedAt : null))?.getTime() ?? null,
            }
          : null,
        after: { status: want.status, note },
      });
    }

    // Someone in dropped: the first in line moves up, in this same write (ADR 0022).
    if (undo.length) {
      const promoted = await promoteFromWaitlist(
        ctx,
        ev,
        { capacity: ev.capacity, inCount: inBefore },
        new Set(people.map((p) => p.id)),
      );
      for (const p of promoted) {
        changes.push({ personId: p.personId, name: p.name, from: "waitlist", to: "in", promoted: true });
        undo.push({ personId: p.personId, before: p.before, after: { status: "in", note: p.before.note } });
      }
    }

    if (!undo.length) {
      if (input.expectedVersion !== undefined) await bumpEventVersion(ctx.db, ev, input.expectedVersion);
      return {
        result: { event: await eventDetailById(ctx, ev.id), changes },
        summary: `No RSVP changes for ${ev.title}`,
        noop: true,
      };
    }
    await bumpEventVersion(ctx.db, ev, input.expectedVersion);
    const event: EventDetail = await eventDetailById(ctx, ev.id);
    const set = changes.filter((c) => !c.promoted);
    const moved = describePromoted(changes.filter((c) => c.promoted));
    const described =
      set.length && set.length <= 4
        ? set.map((c) => `${c.name} ${c.to}`).join(", ")
        : `${undo.length - (changes.length - set.length)} RSVPs`;
    return {
      result: { event, changes },
      summary: `${ev.title}: ${set.length ? described : `updated ${undo.length} note${undo.length === 1 ? "" : "s"}`}${moved ? `; ${moved}` : ""}`,
      undo: { eventId: ev.id, changes: undo },
    };
  },
  async undo(ctx, data) {
    const { eventId: id, changes } = undoSchema.parse(data);
    const ev = await loadEvent(ctx.db, ctx.crewId, id);
    const rows = await ctx.db.select().from(s.rsvps).where(eq(s.rsvps.eventId, ev.id));
    const moved = changes.filter((c) => {
      const r = rows.find((x) => x.personId === c.personId);
      return !r || r.status !== c.after.status || r.note !== c.after.note;
    });
    if (moved.length)
      throw new CommandError(
        "conflict",
        `Some of these RSVPs were changed again since (${moved.length}). Set them directly instead.`,
      );
    for (const c of changes) {
      const where = and(eq(s.rsvps.eventId, ev.id), eq(s.rsvps.personId, c.personId));
      if (c.before) {
        const { waitlistedAt, ...state } = c.before;
        await ctx.db
          .update(s.rsvps)
          .set({
            ...state,
            updatedAt: ctx.now,
            // Back on the waitlist in the place they had.
            waitlistedAt:
              state.status !== "waitlist" ? null : typeof waitlistedAt === "number" ? new Date(waitlistedAt) : ctx.now,
          })
          .where(where);
      } else await ctx.db.delete(s.rsvps).where(where);
    }
    await bumpEventVersion(ctx.db, ev);
    return { summary: `${ev.title}: restored ${changes.length} RSVP${changes.length === 1 ? "" : "s"}` };
  },
});

const removedRow = rowState.extend({ personId: z.string(), updatedAt: z.number() });
const removeUndoSchema = z.object({
  eventId: z.string(),
  removed: z.array(removedRow),
  /** People the removal moved up from the waitlist, as they were (ADR 0022). */
  promoted: z.array(rowState.extend({ personId: z.string() })).default([]),
});

export interface RemovedRsvp {
  personId: string;
  name: string;
  /** Their answer before they came off the list. */
  was: RsvpStatus;
}

export const removeRsvps = defineWrite({
  name: "remove_rsvps",
  title: "Remove people from an event",
  description:
    "Take people off one event's list altogether, e.g. to clean up invites nobody answered once the game has enough: `unanswered: true` removes everyone still invited with no answer, or name them in `people`. Unlike set_rsvps \"out\", they don't show as \"can't\" and aren't nudged; like anyone in the crew, they can still answer on a link while RSVPs are open. Series regulars who haven't answered come from the roster, so they can't be removed one game at a time: set them out, or change the roster with set_series_roster (with unanswered they're skipped and listed in keptRegulars). Removing someone who was in moves the first on the waitlist up. Undo puts everyone back as they were.",
  scope: "rsvp",
  idempotent: true,
  destructive: false,
  input: z
    .object({
      eventId,
      expectedVersion,
      people: z.array(personRef).max(60).optional().describe("Who to take off the list"),
      unanswered: z.boolean().optional().describe("Remove everyone still invited who hasn't answered"),
    })
    .refine((x) => (x.people?.length ?? 0) > 0 || x.unanswered === true, {
      message: "Name people to remove, or pass unanswered: true.",
    }),
  async run(ctx, input) {
    const ev = await loadEvent(ctx.db, ctx.crewId, input.eventId);
    if (ev.status === "cancelled")
      throw new CommandError("rejected", `${ev.title} is cancelled. Restore it before changing RSVPs.`);
    const named = input.people?.length ? await resolvePeople(ctx.db, ctx.crewId, input.people) : [];
    const existing = await ctx.db.select().from(s.rsvps).where(eq(s.rsvps.eventId, ev.id));
    const rowOf = new Map(existing.map((r) => [r.personId, r]));
    const before = await eventDetailById(ctx, ev.id);
    // Regulars with no answer are on the list through the series roster, not a row of their own.
    const regulars = before.rsvps.filter((r) => r.fromRoster);
    const regular = (id: string) => regulars.some((r) => r.personId === id);

    const blocked = named.filter((p) => regular(p.id));
    if (blocked.length)
      throw new CommandError(
        "rejected",
        `${listOf(blocked.map((p) => p.name))} ${blocked.length === 1 ? "is a regular" : "are regulars"} on the ${before.series?.name ?? "series"} roster, so they show on every game. Set them out for this one, or change the roster.`,
      );

    const targets = new Map<string, string>();
    for (const p of named) if (rowOf.has(p.id)) targets.set(p.id, p.name);
    if (input.unanswered)
      for (const r of before.rsvps)
        if (r.status === "invited" && rowOf.has(r.personId)) targets.set(r.personId, r.name);
    const keptRegulars = input.unanswered ? regulars.map((r) => r.name) : [];

    const removed: RemovedRsvp[] = [];
    const undoRows: z.infer<typeof removedRow>[] = [];
    for (const [personId, name] of targets) {
      const cur = rowOf.get(personId);
      if (!cur) continue;
      removed.push({ personId, name, was: cur.status });
      undoRows.push({
        personId,
        status: cur.status,
        note: cur.note,
        setBy: cur.setBy,
        updatedAt: cur.updatedAt.getTime(),
        waitlistedAt: (cur.waitlistedAt ?? (cur.status === "waitlist" ? cur.updatedAt : null))?.getTime() ?? null,
      });
    }

    if (!removed.length) {
      if (input.expectedVersion !== undefined) await bumpEventVersion(ctx.db, ev, input.expectedVersion);
      return {
        result: { event: before, removed, promoted: [] as RsvpChange[], keptRegulars },
        summary: `No one to remove from ${ev.title}`,
        noop: true,
      };
    }

    const inBefore = existing.filter((r) => r.status === "in").length;
    await ctx.db.delete(s.rsvps).where(
      and(
        eq(s.rsvps.eventId, ev.id),
        inArray(
          s.rsvps.personId,
          removed.map((r) => r.personId),
        ),
      ),
    );
    // Someone in came off the list: the first in line moves up, in this same write (ADR 0022).
    const moved = await promoteFromWaitlist(ctx, ev, { capacity: ev.capacity, inCount: inBefore });
    await bumpEventVersion(ctx.db, ev, input.expectedVersion);

    const allUnanswered = removed.every((r) => r.was === "invited");
    const what =
      removed.length <= 4
        ? listOf(removed.map((r) => r.name))
        : `${removed.length} ${allUnanswered ? "invites with no answer" : "people"}`;
    const up = describePromoted(moved);
    return {
      result: {
        event: await eventDetailById(ctx, ev.id),
        removed,
        promoted: moved.map((p): RsvpChange => ({
          personId: p.personId,
          name: p.name,
          from: "waitlist",
          to: "in",
          promoted: true,
        })),
        keptRegulars,
      },
      summary: `${ev.title}: removed ${what}${up ? `; ${up}` : ""}`,
      undo: {
        eventId: ev.id,
        removed: undoRows,
        promoted: moved.map((p) => ({ personId: p.personId, ...p.before })),
      } satisfies z.infer<typeof removeUndoSchema>,
    };
  },
  async undo(ctx, data) {
    const { eventId: id, removed, promoted } = removeUndoSchema.parse(data);
    const ev = await loadEvent(ctx.db, ctx.crewId, id);
    const rows = await ctx.db.select().from(s.rsvps).where(eq(s.rsvps.eventId, ev.id));
    const back = rows.filter((r) => removed.some((x) => x.personId === r.personId));
    const movedAgain = promoted.filter((p) => rows.find((r) => r.personId === p.personId)?.status !== "in");
    if (back.length || movedAgain.length)
      throw new CommandError(
        "conflict",
        `Some of these RSVPs were changed again since (${back.length + movedAgain.length}). Set them directly instead.`,
      );
    for (const p of promoted) {
      await ctx.db
        .update(s.rsvps)
        .set({
          status: "waitlist",
          note: p.note,
          setBy: p.setBy,
          updatedAt: ctx.now,
          waitlistedAt: typeof p.waitlistedAt === "number" ? new Date(p.waitlistedAt) : ctx.now,
        })
        .where(and(eq(s.rsvps.eventId, ev.id), eq(s.rsvps.personId, p.personId)));
    }
    await ctx.db.insert(s.rsvps).values(
      removed.map((r) => ({
        eventId: ev.id,
        personId: r.personId,
        status: r.status,
        note: r.note,
        setBy: r.setBy,
        updatedAt: new Date(r.updatedAt),
        waitlistedAt: typeof r.waitlistedAt === "number" ? new Date(r.waitlistedAt) : null,
      })),
    );
    await bumpEventVersion(ctx.db, ev);
    return { summary: `${ev.title}: put back ${removed.length} RSVP${removed.length === 1 ? "" : "s"}` };
  },
});

function listOf(names: readonly string[]): string {
  return names.length <= 1 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}
