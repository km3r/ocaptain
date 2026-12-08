/**
 * Captains' "Needs attention" notifications (ADR 0016 addendum 2026-12-08). Planned from the same brief as
 * Home's attention card and get_attention, for crews where at least one captain has a device: an item that
 * turned urgent, or a spot that opened on a full game, goes to each captain once (queueCaptains dedupes).
 * New names on shared links are queued by join_by_link itself. Separate from push.ts because it reads
 * through the command layer, which push.ts sits under.
 */
import { eq } from "drizzle-orm";
import { attentionPath, type AttentionKind } from "@/domain/attention";
import * as s from "@/db/schema";
import type { Db } from "@/db/client";
import { ALL_SCOPES } from "./commands/core";
import { execute } from "./commands/execute";
import { getAttention } from "./commands/feed";
import { queueCaptains } from "./push";

/** Urgent items worth a captain's phone buzzing: all about a game that's still ahead. */
export const URGENT_ATTENTION: readonly AttentionKind[] = [
  "short_positions",
  "rsvp_deadline",
  "no_lineup",
  "maybes_pending",
];

/** How far ahead to look: urgent items are within 2 days anyway. */
const HORIZON_DAYS = 3;

/** Queue captains' attention notifications for every crew with a captain's device (or just one crew). */
export async function planCaptainNotices(db: Db, now: Date, { crewId }: { crewId?: string } = {}): Promise<number> {
  const watched = await db
    .selectDistinct({ crewId: s.crewMembers.crewId, userId: s.crewMembers.userId })
    .from(s.crewMembers)
    .innerJoin(s.accountPushSubscriptions, eq(s.accountPushSubscriptions.userId, s.crewMembers.userId))
    .where(crewId ? eq(s.crewMembers.crewId, crewId) : undefined);
  const crews = new Map<string, string>();
  for (const w of watched) if (!crews.has(w.crewId)) crews.set(w.crewId, w.userId);

  let queued = 0;
  for (const [id, userId] of crews) {
    // Read as one of its captains: exactly what their Home shows.
    const r = await execute(
      { db, crewId: id, actor: { kind: "user", userId }, scopes: ALL_SCOPES, now },
      getAttention,
      { horizonDays: HORIZON_DAYS },
    );
    if (!r.ok || r.status !== "done") continue;
    for (const item of r.result.items) {
      if (!item.eventId) continue;
      const spot = item.kind === "waitlist_spot";
      if (!spot && !(item.severity === "high" && URGENT_ATTENTION.includes(item.kind))) continue;
      queued += await queueCaptains(
        db,
        id,
        {
          kind: spot ? "waitlist_spot" : "attention_urgent",
          // Once per item; a spot opening again with different numbers is news again.
          key: spot ? `waitlist_spot:${item.eventId}:${item.title}` : `${item.kind}:${item.eventId}`,
          title: item.title,
          body: `${item.when}. ${item.detail}`,
          url: attentionPath(item),
          eventId: item.eventId,
        },
        now,
      );
    }
  }
  return queued;
}
