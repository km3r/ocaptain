/**
 * Opt-in push notifications for players (ADR 0016; ideation review B2, approved by the owner). The one
 * place where ocaptain sends anything itself, and only to people who turned it on, on their own device.
 *
 * - Players subscribe a browser on their player link or at /me (savePushSubscription). Like claiming a
 *   link (src/core/account.ts), it's about a device, not crew data, so it isn't a command; the crew-facing
 *   side is: update_crew's pushKinds, get_crew's push counts.
 * - "You moved up" is queued by set_rsvps in its own transaction and delivered right after the response
 *   (Next's after()). Game reminders and "RSVPs close soon" are planned by a scheduled run (/api/push,
 *   every 15 minutes from GitHub Actions), which also retries anything still queued.
 * - Each notification goes out once (dedupe key), names only the game and the player's own status, and is
 *   encrypted for the browser (src/core/webpush.ts).
 */
import { and, asc, eq, gt, inArray, isNull, lt, lte, or, sql } from "drizzle-orm";
import { resolveRsvpMode } from "@/domain/selfRsvp";
import { formatWhen } from "@/domain/time";
import * as s from "@/db/schema";
import type { Crew, Queryable } from "./commands/core";
import { playerLinkPath, playerLinkSecret, playerLinkToken } from "./player-links";
import { isPushEndpoint, sendPush, validKeys, type PushSubscriptionKeys, type VapidKeys } from "./webpush";

export type { PushKind } from "@/db/schema";
export const PUSH_KINDS = s.PUSH_KINDS;

/** What each kind is, for Settings and agents. */
export const PUSH_KIND_LABELS: Record<s.PushKind, string> = {
  game_reminder: "Game reminders, a day before (to people who are in)",
  moved_up: "“You’re in”, when an organizer moves someone up from the waitlist",
  rsvp_closing: "“RSVPs close soon”, 2 hours before, to people who haven’t answered or said maybe",
};

const HOUR = 3_600_000;
/** Devices per person; the oldest goes when a new one subscribes. */
export const MAX_DEVICES = 10;
/** Queued notifications older than this are dropped rather than sent late. */
const STALE_MS = 24 * HOUR;
const MAX_ATTEMPTS = 3;
/** How long a run holds a notification it is sending before another run may take it over. */
const LEASE_MS = 5 * 60_000;

/** VAPID keys from the environment (src/lib/env.ts checks them), or null: push is off. */
export function pushConfig(env: Record<string, string | undefined> = process.env): VapidKeys | null {
  const publicKey = env.VAPID_PUBLIC_KEY;
  const privateKey = env.VAPID_PRIVATE_KEY;
  if (!publicKey || !privateKey) return null;
  return { publicKey, privateKey, subject: env.VAPID_SUBJECT ?? env.BETTER_AUTH_URL ?? "https://ocaptain.app" };
}

export class PushError extends Error {}

/** Turn on notifications for this browser, for one person. Re-subscribing the same browser moves it. */
export async function savePushSubscription(
  db: Queryable,
  who: { crewId: string; personId: string; via: "link" | "account" },
  sub: PushSubscriptionKeys,
) {
  if (!isPushEndpoint(sub.endpoint)) throw new PushError("This browser's push service isn't one we know.");
  if (!validKeys(sub)) throw new PushError("That subscription doesn't look right. Try again.");
  await db
    .insert(s.pushSubscriptions)
    .values({ ...who, endpoint: sub.endpoint, p256dh: sub.p256dh, auth: sub.auth })
    .onConflictDoUpdate({
      target: s.pushSubscriptions.endpoint,
      set: { ...who, p256dh: sub.p256dh, auth: sub.auth, createdAt: new Date() },
    });
  const mine = await db
    .select({ id: s.pushSubscriptions.id })
    .from(s.pushSubscriptions)
    .where(eq(s.pushSubscriptions.personId, who.personId))
    .orderBy(asc(s.pushSubscriptions.createdAt));
  const extra = mine.slice(0, Math.max(0, mine.length - MAX_DEVICES)).map((r) => r.id);
  if (extra.length) await db.delete(s.pushSubscriptions).where(inArray(s.pushSubscriptions.id, extra));
}

/** Turn off notifications for this browser (only this person's). */
export async function removePushSubscription(db: Queryable, personId: string, endpoint: string) {
  await db
    .delete(s.pushSubscriptions)
    .where(and(eq(s.pushSubscriptions.personId, personId), eq(s.pushSubscriptions.endpoint, endpoint)));
}

/** Stop pushes that came through a player link (replaced or turned off) or an account (unlinked). */
export async function dropPushSubscriptions(db: Queryable, personId: string, via: "link" | "account") {
  await db
    .delete(s.pushSubscriptions)
    .where(and(eq(s.pushSubscriptions.personId, personId), eq(s.pushSubscriptions.via, via)));
}

/**
 * Turn on notifications for this browser for a whole account, at /me (ADR 0016 addendum, ADR 0017 Part B):
 * every crew it plays in, crews joined later too. Replaces this browser's per-person /me rows.
 */
export async function saveAccountPushSubscription(db: Queryable, userId: string, sub: PushSubscriptionKeys) {
  if (!isPushEndpoint(sub.endpoint)) throw new PushError("This browser's push service isn't one we know.");
  if (!validKeys(sub)) throw new PushError("That subscription doesn't look right. Try again.");
  await db
    .insert(s.accountPushSubscriptions)
    .values({ userId, endpoint: sub.endpoint, p256dh: sub.p256dh, auth: sub.auth })
    .onConflictDoUpdate({
      target: s.accountPushSubscriptions.endpoint,
      set: { userId, p256dh: sub.p256dh, auth: sub.auth, createdAt: new Date() },
    });
  await db
    .delete(s.pushSubscriptions)
    .where(and(eq(s.pushSubscriptions.endpoint, sub.endpoint), eq(s.pushSubscriptions.via, "account")));
  const mine = await db
    .select({ id: s.accountPushSubscriptions.id })
    .from(s.accountPushSubscriptions)
    .where(eq(s.accountPushSubscriptions.userId, userId))
    .orderBy(asc(s.accountPushSubscriptions.createdAt));
  const extra = mine.slice(0, Math.max(0, mine.length - MAX_DEVICES)).map((r) => r.id);
  if (extra.length) await db.delete(s.accountPushSubscriptions).where(inArray(s.accountPushSubscriptions.id, extra));
}

/** Turn off this browser for the account, and any older per-person /me rows of its people. */
export async function removeAccountPushSubscription(db: Queryable, userId: string, endpoint: string) {
  await db
    .delete(s.accountPushSubscriptions)
    .where(and(eq(s.accountPushSubscriptions.userId, userId), eq(s.accountPushSubscriptions.endpoint, endpoint)));
  const mine = await db.select({ id: s.people.id }).from(s.people).where(eq(s.people.userId, userId));
  if (mine.length)
    await db.delete(s.pushSubscriptions).where(
      and(
        eq(s.pushSubscriptions.endpoint, endpoint),
        eq(s.pushSubscriptions.via, "account"),
        inArray(
          s.pushSubscriptions.personId,
          mine.map((p) => p.id),
        ),
      ),
    );
}

/** A device a notification for a person can go to: theirs (a link or /me), or their account's. */
interface Device {
  id: string;
  table: "person" | "account";
  endpoint: string;
  p256dh: string;
  auth: string;
  via: "link" | "account";
}

/** Each person's devices: their own rows, plus their account's (if linked and active). One per endpoint. */
async function devicesOf(db: Queryable, personIds: readonly string[]): Promise<Map<string, Device[]>> {
  const out = new Map<string, Device[]>();
  if (!personIds.length) return out;
  const ids = [...new Set(personIds)];
  const [own, linked] = await Promise.all([
    db.select().from(s.pushSubscriptions).where(inArray(s.pushSubscriptions.personId, ids)),
    db
      .select({ personId: s.people.id, d: s.accountPushSubscriptions })
      .from(s.people)
      .innerJoin(s.accountPushSubscriptions, eq(s.accountPushSubscriptions.userId, s.people.userId))
      .where(and(inArray(s.people.id, ids), isNull(s.people.archivedAt))),
  ]);
  const add = (personId: string, d: Device) => {
    const list = out.get(personId) ?? [];
    if (!list.some((x) => x.endpoint === d.endpoint)) out.set(personId, [...list, d]);
  };
  for (const r of own)
    add(r.personId, { id: r.id, table: "person", endpoint: r.endpoint, p256dh: r.p256dh, auth: r.auth, via: r.via });
  for (const { personId, d } of linked)
    add(personId, { id: d.id, table: "account", endpoint: d.endpoint, p256dh: d.p256dh, auth: d.auth, via: "account" });
  return out;
}

async function forgetDevice(db: Queryable, d: Pick<Device, "id" | "table">) {
  if (d.table === "account") await db.delete(s.accountPushSubscriptions).where(eq(s.accountPushSubscriptions.id, d.id));
  else await db.delete(s.pushSubscriptions).where(eq(s.pushSubscriptions.id, d.id));
}

async function markSent(db: Queryable, d: Pick<Device, "id" | "table">, now: Date) {
  if (d.table === "account")
    await db.update(s.accountPushSubscriptions).set({ lastSentAt: now }).where(eq(s.accountPushSubscriptions.id, d.id));
  else await db.update(s.pushSubscriptions).set({ lastSentAt: now }).where(eq(s.pushSubscriptions.id, d.id));
}

const kindOn = (crew: Pick<Crew, "pushOff">, kind: s.PushKind) => !crew.pushOff.includes(kind);

/** Queue a notification, once per dedupe key, for someone with at least one device. */
async function queue(
  db: Queryable,
  d: {
    crewId: string;
    personId: string;
    eventId: string | null;
    kind: s.PushKind;
    key: string;
    title: string;
    body: string;
  },
  now: Date,
): Promise<boolean> {
  if (!(await devicesOf(db, [d.personId])).get(d.personId)?.length) return false;
  const r = await db
    .insert(s.pushDeliveries)
    .values({
      crewId: d.crewId,
      personId: d.personId,
      eventId: d.eventId,
      kind: d.kind,
      dedupeKey: d.key,
      title: d.title,
      body: d.body,
      createdAt: now,
    })
    .onConflictDoNothing()
    .returning({ id: s.pushDeliveries.id });
  return r.length > 0;
}

/** set_rsvps: an organizer moved someone from the waitlist to in. Queued in the same transaction. */
export async function queueMovedUp(
  db: Queryable,
  crew: Crew,
  ev: { id: string; title: string; startsAt: Date },
  personId: string,
  now: Date,
) {
  if (!kindOn(crew, "moved_up") || ev.startsAt <= now) return false;
  return queue(
    db,
    {
      crewId: crew.id,
      personId,
      eventId: ev.id,
      kind: "moved_up",
      // A second move up (after dropping back) is news again.
      key: `moved_up:${ev.id}:${personId}:${now.getTime()}`,
      title: `You’re in: ${ev.title}`,
      body: `A spot opened and you moved up from the waitlist. ${formatWhen(ev.startsAt, crew.timezone)}.`,
    },
    now,
  );
}

/** The scheduled run: queue game reminders (a day before) and "RSVPs close soon" (2 hours before). */
export async function planScheduled(db: Queryable, now: Date): Promise<number> {
  const soon = await db
    .select()
    .from(s.events)
    .where(
      and(
        eq(s.events.status, "scheduled"),
        gt(s.events.startsAt, now),
        lte(s.events.startsAt, new Date(now.getTime() + 24 * HOUR)),
      ),
    );
  const closing = await db
    .select()
    .from(s.events)
    .where(
      and(
        eq(s.events.status, "scheduled"),
        gt(s.events.rsvpDeadline, now),
        lte(s.events.rsvpDeadline, new Date(now.getTime() + 2 * HOUR)),
      ),
    );
  const events = [...soon, ...closing];
  if (!events.length) return 0;
  // Only what these games touch: their crews, series, answers and regulars.
  const ids = [...new Set(events.map((e) => e.id))];
  const seriesIds = [...new Set(closing.flatMap((e) => (e.seriesId ? [e.seriesId] : [])))];
  const crewIds = [...new Set(events.map((e) => e.crewId))];
  const [rsvps, seriesRows, roster, crewRows] = await Promise.all([
    db.select().from(s.rsvps).where(inArray(s.rsvps.eventId, ids)),
    seriesIds.length ? db.select().from(s.series).where(inArray(s.series.id, seriesIds)) : [],
    seriesIds.length ? db.select().from(s.seriesRoster).where(inArray(s.seriesRoster.seriesId, seriesIds)) : [],
    db.select().from(s.crews).where(inArray(s.crews.id, crewIds)),
  ]);
  const candidates = [...new Set([...rsvps.map((r) => r.personId), ...roster.map((r) => r.personId)])];
  if (!candidates.length) return 0;
  const devices = await devicesOf(db, candidates);
  const subs = [...devices.keys()];
  if (!subs.length) return 0;
  const active = new Set(
    (
      await db
        .select({ id: s.people.id })
        .from(s.people)
        .where(and(inArray(s.people.id, subs), isNull(s.people.archivedAt)))
    ).map((p) => p.id),
  );
  const crews = new Map(crewRows.map((c) => [c.id, c]));
  const seriesById = new Map(seriesRows.map((x) => [x.id, x]));
  let queued = 0;

  for (const ev of soon) {
    const crew = crews.get(ev.crewId);
    if (!crew || !kindOn(crew, "game_reminder")) continue;
    for (const r of rsvps.filter((x) => x.eventId === ev.id && x.status === "in")) {
      if (!active.has(r.personId)) continue;
      const when = formatWhen(ev.startsAt, crew.timezone);
      if (
        await queue(
          db,
          {
            crewId: crew.id,
            personId: r.personId,
            eventId: ev.id,
            kind: "game_reminder",
            key: `game_reminder:${ev.id}:${r.personId}`,
            title: ev.title,
            body: `${when}. You’re in.`,
          },
          now,
        )
      )
        queued++;
    }
  }

  for (const ev of closing) {
    const crew = crews.get(ev.crewId);
    const series = ev.seriesId ? seriesById.get(ev.seriesId) : undefined;
    if (!crew || !kindOn(crew, "rsvp_closing") || !ev.rsvpDeadline) continue;
    if (resolveRsvpMode(ev.rsvpMode, series?.rsvpMode, crew.rsvpMode) !== "players") continue;
    const answers = rsvps.filter((x) => x.eventId === ev.id);
    const answered = new Set(answers.map((x) => x.personId));
    const asked = [
      ...answers
        .filter((x) => x.status === "maybe" || x.status === "invited")
        .map((x) => ({ id: x.personId, maybe: x.status === "maybe" })),
      ...roster
        .filter((x) => x.seriesId === ev.seriesId && x.role === "regular" && !answered.has(x.personId))
        .map((x) => ({ id: x.personId, maybe: false })),
    ];
    for (const a of asked) {
      if (!active.has(a.id)) continue;
      if (
        await queue(
          db,
          {
            crewId: crew.id,
            personId: a.id,
            eventId: ev.id,
            kind: "rsvp_closing",
            key: `rsvp_closing:${ev.id}:${a.id}`,
            title: `RSVPs close soon: ${ev.title}`,
            body: `${a.maybe ? "You said maybe." : "You haven’t answered yet."} Answer by ${formatWhen(ev.rsvpDeadline, crew.timezone)}.`,
          },
          now,
        )
      )
        queued++;
    }
  }
  return queued;
}

export interface DeliveryReport {
  queued: number;
  sent: number;
  failed: number;
  gone: number;
  dropped: number;
}

/** Whether a queued notification still means something: the game is on and its moment hasn't passed. */
function stillTrue(
  d: { kind: s.PushKind },
  ev: { status: string; startsAt: Date; rsvpDeadline: Date | null } | undefined,
  now: Date,
): boolean {
  if (!ev || ev.status !== "scheduled" || ev.startsAt <= now) return false;
  return d.kind !== "rsvp_closing" || (ev.rsvpDeadline !== null && ev.rsvpDeadline > now);
}

/** The player link secret, or null when it isn't set (link devices then wait; they aren't deleted). */
function linkSecret(): string | null {
  try {
    return playerLinkSecret();
  } catch {
    return null;
  }
}

/**
 * Send what's queued (optionally one crew's). Each run claims a notification before sending it (a short
 * lease), so a scheduled run and a send right after a response never both send it. A notification is done
 * once any of the person's devices took it; devices the push service says are gone are deleted. Dropped
 * when its game was cancelled or its moment passed; gives up after 3 tries or a day.
 */
export async function deliverPending(
  db: Queryable,
  keys: VapidKeys,
  now: Date,
  { crewId, fetchImpl }: { crewId?: string; fetchImpl?: typeof fetch } = {},
): Promise<Omit<DeliveryReport, "queued">> {
  const report = { sent: 0, failed: 0, gone: 0, dropped: 0 };
  const inCrew = crewId ? [eq(s.pushDeliveries.crewId, crewId)] : [];
  const stale = await db
    .delete(s.pushDeliveries)
    .where(
      and(
        isNull(s.pushDeliveries.sentAt),
        lt(s.pushDeliveries.createdAt, new Date(now.getTime() - STALE_MS)),
        ...inCrew,
      ),
    )
    .returning({ id: s.pushDeliveries.id });
  report.dropped = stale.length;
  const unclaimed = or(
    isNull(s.pushDeliveries.claimedAt),
    lt(s.pushDeliveries.claimedAt, new Date(now.getTime() - LEASE_MS)),
  );
  const pending = await db
    .select()
    .from(s.pushDeliveries)
    .where(and(isNull(s.pushDeliveries.sentAt), lt(s.pushDeliveries.attempts, MAX_ATTEMPTS), unclaimed, ...inCrew))
    .orderBy(asc(s.pushDeliveries.createdAt))
    .limit(200);
  if (!pending.length) return report;
  const personIds = [...new Set(pending.map((d) => d.personId))];
  const eventIds = [...new Set(pending.flatMap((d) => (d.eventId ? [d.eventId] : [])))];
  const [devices, people, events] = await Promise.all([
    devicesOf(db, personIds),
    db.select().from(s.people).where(inArray(s.people.id, personIds)),
    eventIds.length ? db.select().from(s.events).where(inArray(s.events.id, eventIds)) : [],
  ]);
  const personById = new Map(people.map((p) => [p.id, p]));
  const eventById = new Map(events.map((e) => [e.id, e]));
  const secret = linkSecret();

  for (const d of pending) {
    if (d.eventId && !stillTrue(d, eventById.get(d.eventId), now)) {
      await db.delete(s.pushDeliveries).where(eq(s.pushDeliveries.id, d.id));
      report.dropped++;
      continue;
    }
    // Claim it; another run that got here first keeps it.
    const [claimed] = await db
      .update(s.pushDeliveries)
      .set({ claimedAt: now, attempts: sql`${s.pushDeliveries.attempts} + 1` })
      .where(and(eq(s.pushDeliveries.id, d.id), isNull(s.pushDeliveries.sentAt), unclaimed))
      .returning({ id: s.pushDeliveries.id });
    if (!claimed) continue;
    const person = personById.get(d.personId);
    let delivered = false;
    for (const sub of devices.get(d.personId) ?? []) {
      if (person?.archivedAt) continue;
      // Tapping opens their player link, or My games. A link turned off means that device is done.
      if (sub.via === "link" && !person?.playerToken) {
        await forgetDevice(db, sub);
        continue;
      }
      const url =
        sub.via === "account"
          ? "/me"
          : person?.playerToken && secret
            ? playerLinkPath(playerLinkToken(secret, person.playerToken))
            : null;
      if (!url) continue;
      const outcome = await sendPush(
        sub,
        { title: d.title, body: d.body, url, tag: `${d.kind}:${d.eventId ?? ""}` },
        keys,
        { topic: `${d.kind}${d.eventId ?? ""}`, ...(fetchImpl ? { fetchImpl } : {}) },
      );
      if (outcome === "sent") {
        delivered = true;
        report.sent++;
        await markSent(db, sub, now);
      } else if (outcome === "gone") {
        report.gone++;
        await forgetDevice(db, sub);
      } else report.failed++;
    }
    // Sent, or released for the next run to retry.
    await db
      .update(s.pushDeliveries)
      .set(delivered ? { sentAt: now } : { claimedAt: null })
      .where(eq(s.pushDeliveries.id, d.id));
  }
  return report;
}

/**
 * Invites from captains (ADR 0017), to invitees who turned invite notices on, on their account's devices.
 * The invite row is the queue: `notifiedAt` is set once it went out (or there was nowhere to send it).
 * Invites older than a day aren't announced late. Optionally one crew's, right after invite_player.
 */
export async function deliverInviteNotices(
  db: Queryable,
  keys: VapidKeys,
  now: Date,
  { crewId, fetchImpl }: { crewId?: string; fetchImpl?: typeof fetch } = {},
): Promise<Omit<DeliveryReport, "queued">> {
  const report = { sent: 0, failed: 0, gone: 0, dropped: 0 };
  const pending = await db
    .select({ i: s.crewPlayerInvites, crew: s.crews.name, by: s.user.name, by2: s.profiles.displayName })
    .from(s.crewPlayerInvites)
    .innerJoin(s.crews, eq(s.crews.id, s.crewPlayerInvites.crewId))
    .leftJoin(s.user, eq(s.user.id, s.crewPlayerInvites.invitedBy))
    .leftJoin(s.profiles, eq(s.profiles.userId, s.crewPlayerInvites.invitedBy))
    .where(
      and(
        isNull(s.crewPlayerInvites.notifiedAt),
        isNull(s.crewPlayerInvites.answeredAt),
        isNull(s.crewPlayerInvites.revokedAt),
        gt(s.crewPlayerInvites.expiresAt, now),
        gt(s.crewPlayerInvites.createdAt, new Date(now.getTime() - STALE_MS)),
        ...(crewId ? [eq(s.crewPlayerInvites.crewId, crewId)] : []),
      ),
    )
    .limit(100);
  for (const { i, crew, by, by2 } of pending) {
    // Claim it first, so two runs don't both announce it.
    const [claimed] = await db
      .update(s.crewPlayerInvites)
      .set({ notifiedAt: now })
      .where(and(eq(s.crewPlayerInvites.id, i.id), isNull(s.crewPlayerInvites.notifiedAt)))
      .returning({ id: s.crewPlayerInvites.id });
    if (!claimed) continue;
    const [wants] = await db
      .select({ on: s.profiles.inviteNotices })
      .from(s.profiles)
      .where(eq(s.profiles.userId, i.userId));
    if (!wants?.on) continue;
    const devices = await db
      .select()
      .from(s.accountPushSubscriptions)
      .where(eq(s.accountPushSubscriptions.userId, i.userId));
    let sent = false;
    let failed = false;
    for (const sub of devices) {
      const outcome = await sendPush(
        sub,
        {
          title: `${by2 ?? by ?? "A captain"} invited you to ${crew}`,
          body: "Join or not, at My games.",
          url: "/me",
          tag: `invite:${i.id}`,
        },
        keys,
        { topic: `invite${i.id}`.slice(0, 32), ...(fetchImpl ? { fetchImpl } : {}) },
      );
      if (outcome === "sent") {
        sent = true;
        report.sent++;
        await markSent(db, { id: sub.id, table: "account" }, now);
      } else if (outcome === "gone") {
        report.gone++;
        await forgetDevice(db, { id: sub.id, table: "account" });
      } else {
        failed = true;
        report.failed++;
      }
    }
    // Nothing got through but a device is still there: release it for the next run (until it's a day old).
    if (failed && !sent)
      await db.update(s.crewPlayerInvites).set({ notifiedAt: null }).where(eq(s.crewPlayerInvites.id, i.id));
  }
  return report;
}

/** /api/push: plan, then send. */
export async function runPush(db: Queryable, keys: VapidKeys, now = new Date()): Promise<DeliveryReport> {
  const queued = await planScheduled(db, now);
  const games = await deliverPending(db, keys, now);
  const invites = await deliverInviteNotices(db, keys, now);
  return {
    queued,
    sent: games.sent + invites.sent,
    failed: games.failed + invites.failed,
    gone: games.gone + invites.gone,
    dropped: games.dropped + invites.dropped,
  };
}

/** Sent notifications are kept a week (dedupe), then pruned with the daily housekeeping. */
export async function prunePushDeliveries(db: Queryable, now = new Date()): Promise<number> {
  const r = await db
    .delete(s.pushDeliveries)
    .where(lt(s.pushDeliveries.createdAt, new Date(now.getTime() - 7 * 24 * HOUR)))
    .returning({ id: s.pushDeliveries.id });
  return r.length;
}
