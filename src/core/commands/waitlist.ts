/** Waitlist auto-promote (ADR 0022): the write side, shared by set_rsvps and update_event. */
import { and, eq, inArray } from "drizzle-orm";
import { promotions } from "@/domain/waitlist";
import * as s from "@/db/schema";
import { queueMovedUp } from "../push";
import type { RunContext } from "./core";

/** A promoted person's row as it was, for undo: back on the waitlist in the same place. */
export interface PromotedRow {
  personId: string;
  name: string;
  before: { status: "waitlist"; note: string | null; setBy: "organizer" | "player"; waitlistedAt: number };
}

/**
 * After a write that may have opened a spot: move the first in line up (ADR 0022), in the same
 * transaction, and queue their "you moved up" (delivered after the response; commands never send).
 * `before` is the event's capacity and number in before the write; `touched` the people it set.
 */
export async function promoteFromWaitlist(
  ctx: RunContext,
  ev: typeof s.events.$inferSelect,
  before: { capacity: number | null; inCount: number },
  touched?: ReadonlySet<string>,
): Promise<PromotedRow[]> {
  const rows = await ctx.db
    .select({ r: s.rsvps, name: s.people.name })
    .from(s.rsvps)
    .innerJoin(s.people, eq(s.people.id, s.rsvps.personId))
    .where(eq(s.rsvps.eventId, ev.id));
  const ids = promotions({
    event: ev,
    before,
    rows: rows.map(({ r, name }) => ({ ...r, name })),
    ...(touched ? { touched } : {}),
    now: ctx.now,
  });
  if (!ids.length) return [];
  await ctx.db
    .update(s.rsvps)
    .set({ status: "in", waitlistedAt: null, updatedAt: ctx.now })
    .where(and(eq(s.rsvps.eventId, ev.id), inArray(s.rsvps.personId, ids)));
  const promoted: PromotedRow[] = [];
  for (const id of ids) {
    const hit = rows.find((x) => x.r.personId === id);
    if (!hit) continue;
    await queueMovedUp(ctx.db, ctx.crew, ev, id, ctx.now);
    promoted.push({
      personId: id,
      name: hit.name,
      before: {
        status: "waitlist",
        note: hit.r.note,
        setBy: hit.r.setBy,
        waitlistedAt: (hit.r.waitlistedAt ?? hit.r.updatedAt).getTime(),
      },
    });
  }
  return promoted;
}

/** "Sam moved up from the waitlist", for summaries. */
export function describePromoted(promoted: readonly { name: string }[]): string {
  if (!promoted.length) return "";
  const names = promoted.map((p) => p.name);
  const list = names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
  return `${list} moved up from the waitlist`;
}
