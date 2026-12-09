/**
 * Sample crews (ADR 0019): a new captain can look around a crew full of made-up people and games before
 * starting their own, and break anything in it. It's the demo seed's crew, made for one account (its owner)
 * with dates around now in the captain's time zone. Account-level, like starting a crew (account.ts), so
 * not a command: an agent can work in a sample crew, but making or deleting one happens on /welcome and in
 * the sample banner only.
 *
 * What it never makes: other accounts, played-with history, push subscriptions, or real contact details.
 * Its people have player links and its pickup a shared RSVP link, which work: there's nobody real behind them.
 */
import { and, eq, inArray, isNotNull, lt } from "drizzle-orm";
import type { Db } from "@/db/client";
import * as s from "@/db/schema";
import { seedDemo } from "@/db/seed";
import { AccountError, isTimeZone } from "./account";
import type { Queryable } from "./commands/core";

/** How long a sample crew lasts before maintenance deletes it. */
export const SAMPLE_DAYS = 14;
const DAY = 86_400_000;

/** The account's sample crew, if it has one: at most one per account. */
export async function mySample(db: Queryable, userId: string): Promise<{ crewId: string; until: Date } | null> {
  const [r] = await db
    .select({ crewId: s.crews.id, until: s.crews.sampleUntil })
    .from(s.crews)
    .innerJoin(s.crewMembers, eq(s.crewMembers.crewId, s.crews.id))
    .where(and(eq(s.crewMembers.userId, userId), eq(s.crewMembers.role, "owner"), isNotNull(s.crews.sampleUntil)))
    .limit(1);
  return r?.until ? { crewId: r.crewId, until: r.until } : null;
}

/**
 * Make this account's sample crew, or return the one it has. The account owns it, so it can try every
 * captain's action, including handing it over or inviting a co-captain (who then sees the banner too).
 */
export async function startSample(
  db: Db,
  userId: string,
  timezone: string,
  now = new Date(),
): Promise<{ crewId: string; created: boolean }> {
  if (!isTimeZone(timezone)) throw new AccountError("Pick a valid time zone");
  // A write transaction (libSQL's default), so two quick clicks can't make two samples.
  return db.transaction(async (tx) => {
    const had = await mySample(tx, userId);
    if (had) return { crewId: had.crewId, created: false };
    const demo = await seedDemo(tx, now, { timezone, sampleUntil: new Date(now.getTime() + SAMPLE_DAYS * DAY) });
    // Nothing in a sample buzzes a phone: its games are made up, and "Week 4 is short" would read as real.
    // Settings can turn them on, as in any crew, for a captain who wants to see what they look like.
    // Nor do its games count as having played with anyone (ADR 0017).
    await tx
      .update(s.crews)
      .set({ pushOff: [...s.PUSH_KINDS], playedWithSuggestions: false })
      .where(eq(s.crews.id, demo.crewId));
    await tx
      .insert(s.crewMembers)
      .values({ crewId: demo.crewId, userId, role: "owner", pushOff: [...s.CAPTAIN_PUSH_KINDS] });
    // A few lines in Activity, so that page isn't empty either. Not undoable: nothing real happened.
    const ago = (h: number) => new Date(now.getTime() - h * 3600_000);
    const entry = { crewId: demo.crewId, input: {}, undo: null };
    await tx.insert(s.activity).values([
      {
        ...entry,
        actorKind: "user",
        actorUserId: userId,
        command: "create_series",
        summary: "Created Coed 6s Winter",
        createdAt: ago(24 * 30),
      },
      {
        ...entry,
        actorKind: "user",
        actorUserId: userId,
        command: "finalize_charge",
        summary: "Snowball Classic: finalized entry fee, $40 each",
        createdAt: ago(26),
      },
      {
        ...entry,
        actorKind: "player",
        actorPersonId: demo.people.chloe,
        command: "set_rsvps",
        summary: "Saturday 4s: Chloe in",
        createdAt: ago(5),
      },
      {
        ...entry,
        actorKind: "player",
        actorPersonId: demo.people.jordan,
        command: "set_rsvps",
        summary: "Saturday 4s: Jordan in",
        createdAt: ago(2),
      },
    ]);
    return { crewId: demo.crewId, created: true };
  });
}

/**
 * Delete a sample crew and everything in it. Only its owner, and only a sample: a real crew is never deleted
 * here. False if there was nothing to delete.
 */
export async function deleteSample(db: Db, userId: string, crewId: string): Promise<boolean> {
  return db.transaction(async (tx) => {
    const [owned] = await tx
      .select({ id: s.crews.id })
      .from(s.crews)
      .innerJoin(s.crewMembers, eq(s.crewMembers.crewId, s.crews.id))
      .where(
        and(
          eq(s.crews.id, crewId),
          isNotNull(s.crews.sampleUntil),
          eq(s.crewMembers.userId, userId),
          eq(s.crewMembers.role, "owner"),
        ),
      );
    if (!owned) return false;
    await dropCrews(tx, [crewId]);
    return true;
  });
}

/** Delete sample crews whose time is up (maintenance). Returns how many. */
export async function pruneSamples(db: Queryable, now = new Date()): Promise<number> {
  const due = await db
    .select({ id: s.crews.id })
    .from(s.crews)
    .where(and(isNotNull(s.crews.sampleUntil), lt(s.crews.sampleUntil, now)));
  const ids = due.map((c) => c.id);
  if (ids.length) await dropCrews(db, ids);
  return ids.length;
}

/**
 * Charges first: a charge share holds on to its person (`restrict`, so a person with money history can't
 * vanish), and the crew's cascade doesn't promise to remove shares before people. Everything else goes with
 * the crew.
 */
async function dropCrews(db: Queryable, crewIds: string[]) {
  await db.delete(s.charges).where(inArray(s.charges.crewId, crewIds));
  await db.delete(s.crews).where(inArray(s.crews.id, crewIds));
}
