/** RSVPs: who's in. Organizers set them for anyone; players (M4) only for themselves. */
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import type { RsvpStatus } from "@/domain/types";
import * as s from "@/db/schema";
import { queueMovedUp } from "../push";
import { CommandError, defineWrite } from "./core";
import { eventDetailById } from "./events";
import { bumpEventVersion, loadEvent, resolvePeople } from "./resolve";
import { eventId, expectedVersion, personRef, rsvpStatus } from "./schemas";
import type { EventDetail } from "./views";

export interface RsvpChange {
  personId: string;
  name: string;
  from: RsvpStatus | null;
  to: RsvpStatus;
}

const rowState = z.object({ status: rsvpStatus, note: z.string().nullable(), setBy: z.enum(["organizer", "player"]) });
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
    'Set several people\'s RSVP for one event in one call, e.g. from the group chat: [{person: "Diego", status: "in"}, {person: "Sam", status: "out", note: "knee"}]. Names are resolved; ambiguous names fail with candidates and nothing is saved. Sending the same statuses again changes nothing. Returns the updated event (with coverage).',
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
      if (cur) {
        await ctx.db
          .update(s.rsvps)
          .set({ status: want.status, note, setBy, updatedAt: ctx.now })
          .where(and(eq(s.rsvps.eventId, ev.id), eq(s.rsvps.personId, p.id)));
      } else {
        await ctx.db
          .insert(s.rsvps)
          .values({ eventId: ev.id, personId: p.id, status: want.status, note, setBy, updatedAt: ctx.now });
      }
      if (cur?.status !== want.status)
        changes.push({ personId: p.id, name: p.name, from: cur?.status ?? null, to: want.status });
      // An organizer (or their agent) moved someone up: tell them, if they turned notifications on (ADR 0016).
      if (cur?.status === "waitlist" && want.status === "in" && (actor.kind === "user" || actor.kind === "agent"))
        await queueMovedUp(ctx.db, ctx.crew, ev, p.id, ctx.now);
      undo.push({
        personId: p.id,
        before: cur ? { status: cur.status, note: cur.note, setBy: cur.setBy } : null,
        after: { status: want.status, note },
      });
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
    const described =
      changes.length && changes.length <= 4
        ? changes.map((c) => `${c.name} ${c.to}`).join(", ")
        : `${undo.length} RSVP${undo.length === 1 ? "" : "s"}`;
    return {
      result: { event, changes },
      summary: `${ev.title}: ${changes.length ? described : `updated ${undo.length} note${undo.length === 1 ? "" : "s"}`}`,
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
      if (c.before)
        await ctx.db
          .update(s.rsvps)
          .set({ ...c.before, updatedAt: ctx.now })
          .where(where);
      else await ctx.db.delete(s.rsvps).where(where);
    }
    await bumpEventVersion(ctx.db, ev);
    return { summary: `${ev.title}: restored ${changes.length} RSVP${changes.length === 1 ? "" : "s"}` };
  },
});
