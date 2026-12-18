/**
 * Opt-in push notifications for players (ADR 0016; ideation review B2, approved by the owner). The one
 * place where ocaptain sends anything itself, and only to people who turned it on, on their own device.
 *
 * - Players subscribe a browser on their player link, at /me, or as the name they picked on a shared RSVP
 *   link (saveSharedPushSubscription). Like claiming a
 *   link (src/core/account.ts), it's about a device, not crew data, so it isn't a command; the crew-facing
 *   side is: update_crew's pushKinds, get_crew's push counts.
 * - "You moved up" is queued by set_rsvps in its own transaction and delivered right after the response
 *   (Next's after()). Game reminders and "RSVPs close soon" are planned by a scheduled run (/api/push,
 *   every 15 minutes from GitHub Actions), which also retries anything still queued.
 * - Each notification goes out once (dedupe key), names only the game and the player's own status, and is
 *   encrypted for the browser (src/core/webpush.ts).
 */
import { and, asc, eq, gt, inArray, isNull, lt, lte, or, sql } from "drizzle-orm";
import { formatWhen } from "@/domain/time";
import * as s from "@/db/schema";
import type { Crew, Queryable } from "./commands/core";
import {
  playerLinkPath,
  playerLinkSecret,
  playerLinkToken,
  rsvpLinkPath,
  rsvpLinkToken,
  type RsvpLinkKind,
} from "./player-links";
import { isPushEndpoint, sendPush, validKeys, type PushSubscriptionKeys, type VapidKeys } from "./webpush";

export type { CaptainPushKind, PushKind } from "@/db/schema";
export const PUSH_KINDS = s.PUSH_KINDS;
export const CAPTAIN_PUSH_KINDS = s.CAPTAIN_PUSH_KINDS;

/**
 * What each kind is, as a short label: Settings lists them with the detail underneath, and links and /me name
 * them in one line (complexity review 2026-12-09 §4.2).
 */
export const PUSH_KIND_LABELS: Record<s.PushKind, string> = {
  game_reminder: "Game reminders",
  moved_up: "“You’re in”",
  rsvp_closing: "RSVPs close soon",
};

/** The detail under each label in Settings. */
export const PUSH_KIND_DETAILS: Record<s.PushKind, string> = {
  game_reminder: "A day before, to people who are in.",
  moved_up: "When a spot opens and someone moves up from the waitlist.",
  rsvp_closing: "2 hours before, to people who haven’t answered or said maybe.",
};

/** What each captain kind is (ADR 0016 addendum 2026-12-08), as a short label for Settings and Home's offer. */
export const CAPTAIN_PUSH_KIND_LABELS: Record<s.CaptainPushKind, string> = {
  attention_urgent: "Urgent things",
  waitlist_spot: "A spot opens",
  new_name: "New name on a link",
};

/** The detail under each captain label in Settings. */
export const CAPTAIN_PUSH_KIND_DETAILS: Record<s.CaptainPushKind, string> = {
  attention_urgent:
    "A game soon that’s short a position or has no lineup, or RSVPs about to close with people unanswered.",
  waitlist_spot:
    "On a full game after RSVPs close, when someone is on the waitlist (before that, they move up by themselves).",
  new_name: "Someone new added their name on a shared RSVP link.",
};

const HOUR = 3_600_000;
/** Devices per person; the oldest goes when a new one subscribes. */
export const MAX_DEVICES = 10;
/**
 * Devices per person through shared RSVP links, where anyone can pick any name: the oldest of these goes, and
 * they never push out a device the person turned on through their own link or account.
 */
export const MAX_SHARED_DEVICES = 3;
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
      set: {
        ...who,
        p256dh: sub.p256dh,
        auth: sub.auth,
        rsvpLinkKind: null,
        rsvpLinkNonce: null,
        createdAt: new Date(),
      },
    });
  const mine = await db
    .select({ id: s.pushSubscriptions.id })
    .from(s.pushSubscriptions)
    .where(eq(s.pushSubscriptions.personId, who.personId))
    .orderBy(asc(s.pushSubscriptions.createdAt));
  const extra = mine.slice(0, Math.max(0, mine.length - MAX_DEVICES)).map((r) => r.id);
  if (extra.length) await db.delete(s.pushSubscriptions).where(inArray(s.pushSubscriptions.id, extra));
}

/**
 * Turn on notifications for this browser for the name picked on a shared RSVP link (ADR 0016 addendum
 * 2026-12-07). The links are an honor system (ADR 0014), so this is held to less than a person's own link:
 *
 * - A browser already on through a player link or an account stays as it is (it's someone's own device).
 * - Saving again moves the browser to whoever is picked now, so a shared phone follows the name in use.
 * - At most MAX_SHARED_DEVICES per person, the oldest going first, never touching their own devices.
 * - It belongs to the link it came through: replacing or turning off that link stops it.
 */
export async function saveSharedPushSubscription(
  db: Queryable,
  who: { crewId: string; personId: string; link: { kind: RsvpLinkKind; nonce: string } },
  sub: PushSubscriptionKeys,
): Promise<"saved" | "own"> {
  if (!isPushEndpoint(sub.endpoint)) throw new PushError("This browser's push service isn't one we know.");
  if (!validKeys(sub)) throw new PushError("That subscription doesn't look right. Try again.");
  const [[own], [acct]] = await Promise.all([
    db
      .select({ via: s.pushSubscriptions.via })
      .from(s.pushSubscriptions)
      .where(eq(s.pushSubscriptions.endpoint, sub.endpoint)),
    db
      .select({ id: s.accountPushSubscriptions.id })
      .from(s.accountPushSubscriptions)
      .where(eq(s.accountPushSubscriptions.endpoint, sub.endpoint)),
  ]);
  if (acct || (own && own.via !== "shared")) return "own";
  const row = {
    crewId: who.crewId,
    personId: who.personId,
    via: "shared" as const,
    rsvpLinkKind: who.link.kind,
    rsvpLinkNonce: who.link.nonce,
    p256dh: sub.p256dh,
    auth: sub.auth,
  };
  await db
    .insert(s.pushSubscriptions)
    .values({ ...row, endpoint: sub.endpoint })
    .onConflictDoUpdate({
      target: s.pushSubscriptions.endpoint,
      set: { ...row, createdAt: new Date() },
      // Only a shared row moves; one that became someone's own in the meantime stays theirs.
      setWhere: eq(s.pushSubscriptions.via, "shared"),
    });
  const shared = await db
    .select({ id: s.pushSubscriptions.id })
    .from(s.pushSubscriptions)
    .where(and(eq(s.pushSubscriptions.personId, who.personId), eq(s.pushSubscriptions.via, "shared")))
    .orderBy(asc(s.pushSubscriptions.createdAt));
  const extra = shared.slice(0, Math.max(0, shared.length - MAX_SHARED_DEVICES)).map((r) => r.id);
  if (extra.length) await db.delete(s.pushSubscriptions).where(inArray(s.pushSubscriptions.id, extra));
  return "saved";
}

/** A shared link was replaced or turned off: the devices that came through it stop. */
export async function dropSharedLinkSubscriptions(db: Queryable, kind: RsvpLinkKind, nonce: string) {
  await db
    .delete(s.pushSubscriptions)
    .where(
      and(
        eq(s.pushSubscriptions.via, "shared"),
        eq(s.pushSubscriptions.rsvpLinkKind, kind),
        eq(s.pushSubscriptions.rsvpLinkNonce, nonce),
      ),
    );
}

/** Turn off notifications for this browser (only this person's). */
export async function removePushSubscription(db: Queryable, personId: string, endpoint: string) {
  await db
    .delete(s.pushSubscriptions)
    .where(and(eq(s.pushSubscriptions.personId, personId), eq(s.pushSubscriptions.endpoint, endpoint)));
}

/** Stop pushes that came through a player link (replaced or turned off) or an account (unlinked). */
export async function dropPushSubscriptions(db: Queryable, personId: string, via: "link" | "account" | "shared") {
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
  // This browser is the account's now: its per-person /me rows and any shared-link row give way.
  await db
    .delete(s.pushSubscriptions)
    .where(
      and(eq(s.pushSubscriptions.endpoint, sub.endpoint), inArray(s.pushSubscriptions.via, ["account", "shared"])),
    );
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

/** A device a notification for a person can go to: theirs (a link, /me or a shared link), or their account's. */
export interface Device {
  id: string;
  table: "person" | "account";
  endpoint: string;
  p256dh: string;
  auth: string;
  via: "link" | "account" | "shared";
  /** For `shared`: the link it came through. */
  link: { kind: RsvpLinkKind; nonce: string } | null;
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
  // Their own devices first, so a browser that is also on through a shared link opens their own page.
  const ordered = [...own].sort((a, z) => Number(a.via === "shared") - Number(z.via === "shared"));
  for (const r of ordered)
    add(r.personId, {
      id: r.id,
      table: "person",
      endpoint: r.endpoint,
      p256dh: r.p256dh,
      auth: r.auth,
      via: r.via,
      link:
        r.via === "shared" && r.rsvpLinkKind && r.rsvpLinkNonce
          ? { kind: r.rsvpLinkKind, nonce: r.rsvpLinkNonce }
          : null,
    });
  for (const { personId, d } of linked)
    add(personId, {
      id: d.id,
      table: "account",
      endpoint: d.endpoint,
      p256dh: d.p256dh,
      auth: d.auth,
      via: "account",
      link: null,
    });
  return out;
}

const linkKey = (l: { kind: RsvpLinkKind; nonce: string }) => `${l.kind}:${l.nonce}`;

/** Which of these devices' shared links still work (not replaced, not turned off, series not archived). */
async function liveSharedLinks(db: Queryable, devices: Iterable<Device>): Promise<Set<string>> {
  const nonces: Record<RsvpLinkKind, Set<string>> = { event: new Set(), series: new Set(), crew: new Set() };
  for (const d of devices) if (d.link) nonces[d.link.kind].add(d.link.nonce);
  const [events, series, crews] = await Promise.all([
    nonces.event.size
      ? db
          .select({ n: s.events.rsvpLinkToken })
          .from(s.events)
          .where(inArray(s.events.rsvpLinkToken, [...nonces.event]))
      : [],
    nonces.series.size
      ? db
          .select({ n: s.series.rsvpLinkToken })
          .from(s.series)
          .where(and(inArray(s.series.rsvpLinkToken, [...nonces.series]), isNull(s.series.archivedAt)))
      : [],
    nonces.crew.size
      ? db
          .select({ n: s.crews.rsvpLinkToken })
          .from(s.crews)
          .where(inArray(s.crews.rsvpLinkToken, [...nonces.crew]))
      : [],
  ]);
  return new Set([
    ...events.flatMap((r) => (r.n ? [`event:${r.n}`] : [])),
    ...series.flatMap((r) => (r.n ? [`series:${r.n}`] : [])),
    ...crews.flatMap((r) => (r.n ? [`crew:${r.n}`] : [])),
  ]);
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

/**
 * Which open writes queued something to send (architecture review 2026-12-12 #3). The queue functions mark the
 * transaction they wrote in; execute() takes the mark when the write commits and reports `pushQueued`, so the
 * adapter sends it right after the response. No command has to remember to say it queued something.
 */
const queuedOn = new WeakSet<object>();

/** Note that this write queued a notification (the queue functions call it; invite_player too). */
export function noteQueued(db: Queryable) {
  queuedOn.add(db);
}

/** Whether this write queued anything, clearing the mark. For execute(). */
export function takeQueued(db: Queryable): boolean {
  const had = queuedOn.has(db);
  queuedOn.delete(db);
  return had;
}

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
  if (r.length) noteQueued(db);
  return r.length > 0;
}

/**
 * Someone moved from the waitlist to in: by an organizer's set_rsvps, or by themselves when a spot
 * opened (ADR 0022). Queued in the same transaction.
 */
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
  const [rsvps, roster, crewRows] = await Promise.all([
    db.select().from(s.rsvps).where(inArray(s.rsvps.eventId, ids)),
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
    // Everyone can answer on a link now (ADR 0018), so every game with a deadline counts.
    if (!crew || !kindOn(crew, "rsvp_closing") || !ev.rsvpDeadline) continue;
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
 * Where tapping a notification opens, on our origin: My games for an account; the player link for a device
 * turned on there; for a shared-link device, the game's own shared link if it has one, else the link it came
 * through. Null when that needs the link secret and it isn't set (the device waits).
 */
export function tapUrl(
  sub: Pick<Device, "via" | "link">,
  ev: { rsvpLinkToken: string | null } | undefined,
  playerToken: string | null | undefined,
  secret: string | null,
): string | null {
  if (sub.via === "account") return "/me";
  if (!secret) return null;
  if (sub.via === "shared")
    return sub.link
      ? rsvpLinkPath(
          ev?.rsvpLinkToken
            ? rsvpLinkToken(secret, "event", ev.rsvpLinkToken)
            : rsvpLinkToken(secret, sub.link.kind, sub.link.nonce),
        )
      : null;
  return playerToken ? playerLinkPath(playerLinkToken(secret, playerToken)) : null;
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
  const live = await liveSharedLinks(db, [...devices.values()].flat());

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
      // Through a shared link: only while that link works. It opens the game's own link if it has one.
      if (sub.via === "shared" && (!sub.link || !live.has(linkKey(sub.link)))) {
        await forgetDevice(db, sub);
        continue;
      }
      const url = tapUrl(sub, d.eventId ? eventById.get(d.eventId) : undefined, person?.playerToken, secret);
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

// ── Captains (ADR 0016 addendum 2026-12-08) ──────────────────────────────
// Captains get their own few kinds on their account's devices (the same switch as at /me): an urgent
// "Needs attention" item, a spot opening on a full game, a new name on a shared link. Each captain turns
// kinds off per crew (crew_members.push_off). Account-side, not commands, like account push itself.

/** The captain kinds this account gets for this crew; [] when it isn't a captain there. */
export async function captainPushKinds(db: Queryable, userId: string, crewId: string): Promise<s.CaptainPushKind[]> {
  const [m] = await db
    .select({ off: s.crewMembers.pushOff })
    .from(s.crewMembers)
    .where(and(eq(s.crewMembers.userId, userId), eq(s.crewMembers.crewId, crewId)));
  return m ? s.CAPTAIN_PUSH_KINDS.filter((k) => !m.off.includes(k)) : [];
}

/** Settings → Your account → Notifications to you: which captain kinds this account gets for this crew. */
export async function setCaptainPushKinds(
  db: Queryable,
  userId: string,
  crewId: string,
  kinds: readonly s.CaptainPushKind[],
) {
  await db
    .update(s.crewMembers)
    .set({ pushOff: s.CAPTAIN_PUSH_KINDS.filter((k) => !kinds.includes(k)) })
    .where(and(eq(s.crewMembers.userId, userId), eq(s.crewMembers.crewId, crewId)));
}

/**
 * Queue a notification for each captain of the crew who has a device and hasn't turned this kind off, once
 * per captain (`key` + user). Returns how many were queued.
 */
export async function queueCaptains(
  db: Queryable,
  crewId: string,
  d: {
    kind: s.CaptainPushKind;
    key: string;
    title: string;
    body: string;
    url: string;
    eventId: string | null;
  },
  now: Date,
): Promise<number> {
  const captains = await db
    .selectDistinct({ userId: s.crewMembers.userId, off: s.crewMembers.pushOff })
    .from(s.crewMembers)
    .innerJoin(s.accountPushSubscriptions, eq(s.accountPushSubscriptions.userId, s.crewMembers.userId))
    .where(eq(s.crewMembers.crewId, crewId));
  let queued = 0;
  for (const c of captains) {
    if (c.off.includes(d.kind)) continue;
    const r = await db
      .insert(s.captainPushDeliveries)
      .values({
        crewId,
        userId: c.userId,
        eventId: d.eventId,
        kind: d.kind,
        dedupeKey: `${d.key}:${c.userId}`,
        title: d.title,
        body: d.body,
        url: d.url,
        createdAt: now,
      })
      .onConflictDoNothing()
      .returning({ id: s.captainPushDeliveries.id });
    queued += r.length;
  }
  if (queued) noteQueued(db);
  return queued;
}

/**
 * Send captains' queued notifications (optionally one crew's), with the same claim, retry and drop rules as
 * deliverPending. Dropped when the account is no longer a captain there or turned the kind off since, or the
 * game was cancelled or has started.
 */
export async function deliverCaptainPending(
  db: Queryable,
  keys: VapidKeys,
  now: Date,
  { crewId, fetchImpl }: { crewId?: string; fetchImpl?: typeof fetch } = {},
): Promise<Omit<DeliveryReport, "queued">> {
  const report = { sent: 0, failed: 0, gone: 0, dropped: 0 };
  const q = s.captainPushDeliveries;
  const inCrew = crewId ? [eq(q.crewId, crewId)] : [];
  const stale = await db
    .delete(q)
    .where(and(isNull(q.sentAt), lt(q.createdAt, new Date(now.getTime() - STALE_MS)), ...inCrew))
    .returning({ id: q.id });
  report.dropped = stale.length;
  const unclaimed = or(isNull(q.claimedAt), lt(q.claimedAt, new Date(now.getTime() - LEASE_MS)));
  const pending = await db
    .select()
    .from(q)
    .where(and(isNull(q.sentAt), lt(q.attempts, MAX_ATTEMPTS), unclaimed, ...inCrew))
    .orderBy(asc(q.createdAt))
    .limit(200);
  if (!pending.length) return report;
  const userIds = [...new Set(pending.map((d) => d.userId))];
  const eventIds = [...new Set(pending.flatMap((d) => (d.eventId ? [d.eventId] : [])))];
  const [members, devices, events] = await Promise.all([
    db.select().from(s.crewMembers).where(inArray(s.crewMembers.userId, userIds)),
    db.select().from(s.accountPushSubscriptions).where(inArray(s.accountPushSubscriptions.userId, userIds)),
    eventIds.length ? db.select().from(s.events).where(inArray(s.events.id, eventIds)) : [],
  ]);
  const eventById = new Map(events.map((e) => [e.id, e]));

  for (const d of pending) {
    const member = members.find((m) => m.userId === d.userId && m.crewId === d.crewId);
    const ev = d.eventId ? eventById.get(d.eventId) : undefined;
    const holds = d.eventId ? !!ev && ev.status === "scheduled" && ev.startsAt > now : true;
    if (!member || member.pushOff.includes(d.kind) || !holds) {
      await db.delete(q).where(eq(q.id, d.id));
      report.dropped++;
      continue;
    }
    const [claimed] = await db
      .update(q)
      .set({ claimedAt: now, attempts: sql`${q.attempts} + 1` })
      .where(and(eq(q.id, d.id), isNull(q.sentAt), unclaimed))
      .returning({ id: q.id });
    if (!claimed) continue;
    let delivered = false;
    for (const sub of devices.filter((x) => x.userId === d.userId)) {
      const outcome = await sendPush(
        sub,
        { title: d.title, body: d.body, url: d.url, tag: `${d.kind}:${d.eventId ?? d.id}` },
        keys,
        { topic: `c${d.kind}${d.eventId ?? ""}`.slice(0, 32), ...(fetchImpl ? { fetchImpl } : {}) },
      );
      if (outcome === "sent") {
        delivered = true;
        report.sent++;
        await markSent(db, { id: sub.id, table: "account" }, now);
      } else if (outcome === "gone") {
        report.gone++;
        await forgetDevice(db, { id: sub.id, table: "account" });
      } else report.failed++;
    }
    await db
      .update(q)
      .set(delivered ? { sentAt: now } : { claimedAt: null })
      .where(eq(q.id, d.id));
  }
  return report;
}

/** /api/push: plan, then send (captains' "Needs attention" is planned in captain-push.ts, before this). */
export async function runPush(
  db: Queryable,
  keys: VapidKeys,
  now = new Date(),
  opts: { fetchImpl?: typeof fetch } = {},
): Promise<DeliveryReport> {
  const queued = await planScheduled(db, now);
  const games = await deliverPending(db, keys, now, opts);
  const invites = await deliverInviteNotices(db, keys, now, opts);
  const captains = await deliverCaptainPending(db, keys, now, opts);
  const all = [games, invites, captains];
  const sum = (k: keyof Omit<DeliveryReport, "queued">) => all.reduce((n, r) => n + r[k], 0);
  return { queued, sent: sum("sent"), failed: sum("failed"), gone: sum("gone"), dropped: sum("dropped") };
}

/** Sent notifications are kept a week (dedupe), then pruned with the daily housekeeping. */
export async function prunePushDeliveries(db: Queryable, now = new Date()): Promise<number> {
  const weekAgo = new Date(now.getTime() - 7 * 24 * HOUR);
  const r = await db
    .delete(s.pushDeliveries)
    .where(lt(s.pushDeliveries.createdAt, weekAgo))
    .returning({ id: s.pushDeliveries.id });
  const c = await db
    .delete(s.captainPushDeliveries)
    .where(lt(s.captainPushDeliveries.createdAt, weekAgo))
    .returning({ id: s.captainPushDeliveries.id });
  return r.length + c.length;
}
