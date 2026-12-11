/**
 * The scheduled push run as a whole (/api/push), and the edges push.test.ts leaves:
 * crews that turned a kind off, series regulars, and account devices that are gone.
 */
import { createECDH, randomBytes } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as s from "@/db/schema";
import { invitePlayer } from "./commands/community";
import { updateCrew } from "./commands/crew";
import { LINK_SECRET, NOW, setup } from "./commands/testing";
import { updateProfile } from "./community";
import {
  deliverInviteNotices,
  MAX_DEVICES,
  planScheduled,
  removeAccountPushSubscription,
  runPush,
  saveAccountPushSubscription,
  savePushSubscription,
} from "./push";
import { generateVapidKeys, type VapidKeys } from "./webpush";

let t: Awaited<ReturnType<typeof setup>>;
const keys: VapidKeys = { ...generateVapidKeys(), subject: "https://ocaptain.test" };
const HOUR = 3_600_000;

beforeEach(async () => {
  t = await setup();
  vi.stubEnv("PLAYER_LINK_SECRET", LINK_SECRET);
});

const device = (n = 0) => {
  const ecdh = createECDH("prime256v1");
  ecdh.generateKeys();
  return {
    endpoint: `https://fcm.googleapis.com/fcm/send/run-${n}-${randomBytes(4).toString("hex")}`,
    p256dh: ecdh.getPublicKey().toString("base64url"),
    auth: randomBytes(16).toString("base64url"),
  };
};
const subscribe = (personId: string, n = 0) =>
  savePushSubscription(t.db, { crewId: t.seeded.crewId, personId, via: "account" }, device(n));
const answering = (status: number) => vi.fn(async () => new Response(null, { status }));
const deliveries = () => t.db.select().from(s.pushDeliveries);
const pickupStart = async () =>
  (await t.db.query.events.findFirst({ where: eq(s.events.id, t.seeded.pickupId) }))?.startsAt.getTime() ?? 0;

describe("runPush (/api/push)", () => {
  it("plans, sends and adds up what happened; a second run finds nothing new", async () => {
    await subscribe(t.seeded.people.jordan);
    const at = new Date((await pickupStart()) - 20 * HOUR);
    const fetchImpl = answering(201);
    expect(await runPush(t.db, keys, at, { fetchImpl })).toEqual({
      queued: 1,
      sent: 1,
      failed: 0,
      gone: 0,
      dropped: 0,
    });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(await runPush(t.db, keys, new Date(at.getTime() + 15 * 60_000), { fetchImpl })).toEqual({
      queued: 0,
      sent: 0,
      failed: 0,
      gone: 0,
      dropped: 0,
    });
  });

  it("reports a push service that's down as failed, and retries it next run", async () => {
    await subscribe(t.seeded.people.jordan);
    const at = new Date((await pickupStart()) - 20 * HOUR);
    expect(await runPush(t.db, keys, at, { fetchImpl: answering(500) })).toMatchObject({ queued: 1, failed: 1 });
    expect(await runPush(t.db, keys, at, { fetchImpl: answering(201) })).toMatchObject({ queued: 0, sent: 1 });
  });

  it("drops a device the push service says is gone, and counts it", async () => {
    await subscribe(t.seeded.people.jordan);
    const at = new Date((await pickupStart()) - 20 * HOUR);
    expect(await runPush(t.db, keys, at, { fetchImpl: answering(410) })).toMatchObject({ gone: 1, sent: 0 });
    expect(await t.db.select().from(s.pushSubscriptions)).toEqual([]);
  });
});

describe("what a crew turned off isn't planned", () => {
  it("game reminders", async () => {
    await t.ok(t.ctx(), updateCrew, { pushKinds: ["moved_up", "rsvp_closing"] });
    await subscribe(t.seeded.people.jordan);
    expect(await planScheduled(t.db, new Date((await pickupStart()) - 20 * HOUR))).toBe(0);
  });

  it('"RSVPs close soon"', async () => {
    await t.ok(t.ctx(), updateCrew, { pushKinds: ["game_reminder", "moved_up"] });
    await subscribe(t.seeded.people.sam);
    const deadline = (await t.db.query.events.findFirst({ where: eq(s.events.id, t.seeded.pickupId) }))?.rsvpDeadline;
    await planScheduled(t.db, new Date((deadline?.getTime() ?? 0) - HOUR));
    expect((await deliveries()).filter((d) => d.kind === "rsvp_closing")).toEqual([]);
  });
});

describe('"RSVPs close soon" on a series game', () => {
  it("reaches regulars who never answered (they have no row), not regulars who did", async () => {
    const { thursdayId, people } = t.seeded;
    await t.db
      .update(s.events)
      .set({ rsvpDeadline: new Date(NOW.getTime() + HOUR) })
      .where(eq(s.events.id, thursdayId));
    // Ben is a regular; take his answer away so he shows as "no answer" through the roster.
    await t.db.delete(s.rsvps).where(and(eq(s.rsvps.eventId, thursdayId), eq(s.rsvps.personId, people.ben)));
    await subscribe(people.ben, 0);
    await subscribe(people.diego, 1); // in
    await planScheduled(t.db, NOW);
    const closing = (await deliveries()).filter((d) => d.kind === "rsvp_closing" && d.eventId === thursdayId);
    expect(closing.map((d) => d.personId)).toEqual([people.ben]);
    expect(closing[0]?.body).toMatch(/^You haven’t answered yet\./);
  });
});

describe("account devices (/me)", () => {
  const SAM = "user-sam-run";
  beforeEach(async () => {
    await t.db.insert(s.user).values({ id: SAM, name: "Sam Rivera", email: "sam-run@example.test" });
  });

  it("keeps the newest few per account", async () => {
    for (let n = 0; n <= MAX_DEVICES; n++) await saveAccountPushSubscription(t.db, SAM, device(n));
    expect(await t.db.select().from(s.accountPushSubscriptions)).toHaveLength(MAX_DEVICES);
  });

  it("turning a browser off for the account also turns off its older per-person rows", async () => {
    const ren = t.seeded.people.ren;
    await t.db.update(s.people).set({ userId: SAM }).where(eq(s.people.id, ren));
    const d = device();
    await savePushSubscription(t.db, { crewId: t.seeded.crewId, personId: ren, via: "account" }, d);
    await removeAccountPushSubscription(t.db, SAM, d.endpoint);
    expect(await t.db.select().from(s.pushSubscriptions)).toEqual([]);
  });

  it("drops an account device that's gone when an invite notice goes out", async () => {
    // Sam plays in another crew with the captain, so the captain may invite them (ADR 0017).
    const [other] = await t.db
      .insert(s.crews)
      .values({ name: "Tuesday coed", timezone: "America/Chicago" })
      .returning();
    if (!other) throw new Error("no crew");
    await t.db.insert(s.crewMembers).values({ crewId: other.id, userId: "user-maya", role: "owner" });
    await t.db.insert(s.people).values({ crewId: other.id, name: "Sam Rivera", userId: SAM });
    await updateProfile(t.db, SAM, { displayName: "Sam Rivera", inviteNotices: true });
    await saveAccountPushSubscription(t.db, SAM, device());
    await t.ok(t.ctx(), invitePlayer, { profileId: SAM });
    expect(await deliverInviteNotices(t.db, keys, NOW, { fetchImpl: answering(404) })).toMatchObject({ gone: 1 });
    expect(await t.db.select().from(s.accountPushSubscriptions)).toEqual([]);
  });
});
