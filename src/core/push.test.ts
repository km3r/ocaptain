import { createECDH, randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as s from "@/db/schema";
import { execute } from "./commands/execute";
import { updateCrew, getCrew } from "./commands/crew";
import { cancelEvent } from "./commands/events";
import { issuePlayerLink } from "./commands/players";
import { issueRsvpLink, revokeRsvpLink } from "./commands/rsvp-links";
import { setRsvps } from "./commands/rsvps";
import { LINK_SECRET, MAYA_USER, NOW, setup } from "./commands/testing";
import { playerLinkToken, rsvpLinkPath, rsvpLinkToken } from "./player-links";
import {
  deliverPending,
  MAX_DEVICES,
  MAX_SHARED_DEVICES,
  planScheduled,
  PushError,
  saveAccountPushSubscription,
  savePushSubscription,
  saveSharedPushSubscription,
  tapUrl,
} from "./push";
import { generateVapidKeys, type VapidKeys } from "./webpush";

let t: Awaited<ReturnType<typeof setup>>;
const keys: VapidKeys = { ...generateVapidKeys(), subject: "https://ocaptain.test" };
beforeEach(async () => {
  t = await setup();
  vi.stubEnv("PLAYER_LINK_SECRET", LINK_SECRET);
});

const HOUR = 3_600_000;
const device = (n = 0) => {
  const ecdh = createECDH("prime256v1");
  ecdh.generateKeys();
  return {
    endpoint: `https://fcm.googleapis.com/fcm/send/device-${n}-${randomBytes(4).toString("hex")}`,
    p256dh: ecdh.getPublicKey().toString("base64url"),
    auth: randomBytes(16).toString("base64url"),
  };
};
const subscribe = (personId: string, via: "link" | "account" = "account", n = 0) =>
  savePushSubscription(t.db, { crewId: t.seeded.crewId, personId, via }, device(n));
const deliveries = () => t.db.select().from(s.pushDeliveries);
const ok201 = () => vi.fn(async () => new Response(null, { status: 201 }));

describe("subscriptions", () => {
  it("accepts only known push services and well-formed keys, and keeps a few devices per person", async () => {
    const who = { crewId: t.seeded.crewId, personId: t.seeded.people.jordan, via: "link" as const };
    await expect(savePushSubscription(t.db, who, { ...device(), endpoint: "https://evil.test/x" })).rejects.toThrow(
      PushError,
    );
    await expect(savePushSubscription(t.db, who, { ...device(), p256dh: "abc" })).rejects.toThrow(PushError);
    for (let i = 0; i < MAX_DEVICES + 2; i++) await subscribe(t.seeded.people.jordan, "link", i);
    expect(await t.db.select().from(s.pushSubscriptions)).toHaveLength(MAX_DEVICES);
  });

  it("replacing a player link stops the devices that came through it", async () => {
    await subscribe(t.seeded.people.jordan, "link");
    await subscribe(t.seeded.people.jordan, "account", 1);
    const p = await execute(t.ctx(), issuePlayerLink, { person: "Jordan" });
    if (!p.ok || p.status !== "preview") throw new Error("expected a preview");
    await t.ok(t.ctx(), issuePlayerLink, { person: "Jordan" }, { confirmToken: p.confirmToken });
    expect((await t.db.select().from(s.pushSubscriptions)).map((x) => x.via)).toEqual(["account"]);
  });
});

describe("you moved up (queued by set_rsvps, sent right after)", () => {
  it("tells someone an organizer moved off the waitlist, once, on their devices", async () => {
    await t.ok(t.ctx(), setRsvps, { eventId: t.seeded.pickupId, rsvps: [{ person: "Ren", status: "waitlist" }] });
    await subscribe(t.seeded.people.ren);
    await t.ok(t.ctx(), setRsvps, { eventId: t.seeded.pickupId, rsvps: [{ person: "Ren", status: "in" }] });
    const [d] = await deliveries();
    expect(d).toMatchObject({ kind: "moved_up", personId: t.seeded.people.ren, title: "You’re in: Saturday 4s" });
    const fetchImpl = ok201();
    expect(await deliverPending(t.db, keys, NOW, { crewId: t.seeded.crewId, fetchImpl })).toMatchObject({ sent: 1 });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect((await deliveries())[0]?.sentAt).not.toBeNull();
    // Nothing left to send.
    await deliverPending(t.db, keys, NOW, { fetchImpl });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("isn't queued for players' own answers, people without devices, or when the crew turned it off", async () => {
    await t.ok(t.ctx(), setRsvps, { eventId: t.seeded.pickupId, rsvps: [{ person: "Ren", status: "waitlist" }] });
    await t.ok(t.ctx(), setRsvps, { eventId: t.seeded.pickupId, rsvps: [{ person: "Ren", status: "in" }] });
    expect(await deliveries()).toEqual([]);
    await subscribe(t.seeded.people.ren);
    await t.ok(t.ctx(), updateCrew, { pushKinds: ["game_reminder", "rsvp_closing"] });
    expect((await t.ok(t.ctx(), getCrew, {})).push).toMatchObject({
      kinds: { game_reminder: true, moved_up: false, rsvp_closing: true },
      people: 1,
    });
    await t.ok(t.ctx(), setRsvps, { eventId: t.seeded.pickupId, rsvps: [{ person: "Ren", status: "waitlist" }] });
    await t.ok(t.ctx(), setRsvps, { eventId: t.seeded.pickupId, rsvps: [{ person: "Ren", status: "in" }] });
    expect(await deliveries()).toEqual([]);
  });
});

describe("the scheduled run", () => {
  const pickupStart = async () =>
    (await t.db.query.events.findFirst({ where: eq(s.events.id, t.seeded.pickupId) }))?.startsAt.getTime() ?? 0;

  it("queues a game reminder a day before for people who are in, once", async () => {
    await subscribe(t.seeded.people.jordan);
    await subscribe(t.seeded.people.sam, "account", 1); // invited, not in
    const at = new Date((await pickupStart()) - 20 * HOUR);
    expect(await planScheduled(t.db, at)).toBe(1);
    expect(await planScheduled(t.db, new Date(at.getTime() + 15 * 60_000))).toBe(0);
    const [d] = await deliveries();
    expect(d).toMatchObject({ kind: "game_reminder", personId: t.seeded.people.jordan, title: "Saturday 4s" });
    expect(d?.body).toMatch(/You’re in\.$/);
  });

  it('queues "RSVPs close soon" 2 hours before, for maybes and people who haven\'t answered', async () => {
    await subscribe(t.seeded.people.sam);
    await subscribe(t.seeded.people.jordan, "account", 1);
    const deadline = (await t.db.query.events.findFirst({ where: eq(s.events.id, t.seeded.pickupId) }))?.rsvpDeadline;
    await planScheduled(t.db, new Date((deadline?.getTime() ?? 0) - HOUR));
    // Jordan is in, so gets the game reminder (it's within a day) but not this one.
    const closing = (await deliveries()).filter((d) => d.kind === "rsvp_closing");
    expect(closing).toEqual([expect.objectContaining({ personId: t.seeded.people.sam })]);
    expect(closing[0]?.body).toMatch(/^You haven’t answered yet\. Answer by /);
  });

  it("sends RSVP reminders whatever RSVP mode an event still has stored (ADR 0018)", async () => {
    await t.db.update(s.events).set({ rsvpMode: "organizer" }).where(eq(s.events.id, t.seeded.pickupId));
    await subscribe(t.seeded.people.sam);
    const deadline = (await t.db.query.events.findFirst({ where: eq(s.events.id, t.seeded.pickupId) }))?.rsvpDeadline;
    await planScheduled(t.db, new Date((deadline?.getTime() ?? 0) - HOUR));
    expect((await deliveries()).filter((d) => d.kind === "rsvp_closing")).toEqual([
      expect.objectContaining({ personId: t.seeded.people.sam }),
    ]);
  });

  it("drops devices the push service says are gone", async () => {
    await subscribe(t.seeded.people.jordan, "account", 1);
    await planScheduled(t.db, new Date((await pickupStart()) - 20 * HOUR));
    const gone = vi.fn(async () => new Response(null, { status: 410 }));
    expect(await deliverPending(t.db, keys, NOW, { fetchImpl: gone })).toMatchObject({ gone: 1, sent: 0 });
    expect(
      (await t.db.select().from(s.pushSubscriptions)).filter((x) => x.personId === t.seeded.people.jordan),
    ).toEqual([]);
  });
});

describe("delivery", () => {
  const moveRenUp = async () => {
    await t.ok(t.ctx(), setRsvps, { eventId: t.seeded.pickupId, rsvps: [{ person: "Ren", status: "waitlist" }] });
    await t.ok(t.ctx(), setRsvps, { eventId: t.seeded.pickupId, rsvps: [{ person: "Ren", status: "in" }] });
  };

  it("sends once when two runs overlap (a scheduled run and a send after a response)", async () => {
    await subscribe(t.seeded.people.ren);
    await moveRenUp();
    let release = () => {};
    const gate = new Promise<void>((r) => (release = r));
    const slow = vi.fn(async () => {
      await gate;
      return new Response(null, { status: 201 });
    });
    const first = deliverPending(t.db, keys, NOW, { fetchImpl: slow });
    await vi.waitFor(() => expect(slow).toHaveBeenCalledTimes(1));
    expect(await deliverPending(t.db, keys, NOW, { crewId: t.seeded.crewId, fetchImpl: slow })).toMatchObject({
      sent: 0,
    });
    release();
    expect(await first).toMatchObject({ sent: 1 });
    expect(slow).toHaveBeenCalledTimes(1);
  });

  it("drops what no longer holds: a cancelled game", async () => {
    await subscribe(t.seeded.people.ren);
    await moveRenUp();
    const c = await execute(t.ctx(), cancelEvent, { eventId: t.seeded.pickupId });
    if (c.ok && c.status === "preview")
      await t.ok(t.ctx(), cancelEvent, { eventId: t.seeded.pickupId }, { confirmToken: c.confirmToken });
    const fetchImpl = ok201();
    expect(await deliverPending(t.db, keys, NOW, { fetchImpl })).toMatchObject({ sent: 0, dropped: 1 });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(await deliveries()).toEqual([]);
  });

  it("keeps link devices when the link secret is missing, and sends once it's back", async () => {
    await subscribe(t.seeded.people.ren, "link");
    await moveRenUp();
    vi.stubEnv("PLAYER_LINK_SECRET", "");
    const fetchImpl = ok201();
    expect(await deliverPending(t.db, keys, NOW, { fetchImpl })).toMatchObject({ sent: 0 });
    expect(await t.db.select().from(s.pushSubscriptions)).toHaveLength(1);
    vi.stubEnv("PLAYER_LINK_SECRET", LINK_SECRET);
    expect(await deliverPending(t.db, keys, NOW, { fetchImpl })).toMatchObject({ sent: 1 });
  });
});

describe("shared RSVP links (ADR 0016 addendum 2026-12-07)", () => {
  /** The pickup's shared link, as the page resolves it. */
  const pickupLink = async () => {
    const ev = await t.db.query.events.findFirst({ where: eq(s.events.id, t.seeded.pickupId) });
    if (!ev?.rsvpLinkToken) throw new Error("the demo pickup has a shared link");
    return { kind: "event" as const, nonce: ev.rsvpLinkToken };
  };
  const shared = async (personId: string, sub = device()) =>
    saveSharedPushSubscription(t.db, { crewId: t.seeded.crewId, personId, link: await pickupLink() }, sub);
  const rows = () => t.db.select().from(s.pushSubscriptions);
  const confirmed = async <I extends Record<string, unknown>>(
    cmd: typeof issueRsvpLink | typeof revokeRsvpLink,
    input: I,
  ) => {
    const p = await execute(t.ctx(), cmd, input as never);
    if (!p.ok || p.status !== "preview") throw new Error("expected a preview");
    await t.ok(t.ctx(), cmd, input as never, { confirmToken: p.confirmToken });
  };

  it("saves for the picked name, a few per person, never pushing out their own devices", async () => {
    await subscribe(t.seeded.people.jordan, "link");
    for (let i = 1; i <= MAX_SHARED_DEVICES + 2; i++)
      expect(await shared(t.seeded.people.jordan, device(i))).toBe("saved");
    const mine = await rows();
    expect(mine.filter((x) => x.via === "link")).toHaveLength(1);
    expect(mine.filter((x) => x.via === "shared")).toHaveLength(MAX_SHARED_DEVICES);
    await expect(shared(t.seeded.people.jordan, { ...device(), endpoint: "https://evil.test/x" })).rejects.toThrow(
      PushError,
    );
  });

  it("leaves someone's own device alone, and follows whoever is picked on a shared one", async () => {
    const own = device(1);
    await savePushSubscription(t.db, { crewId: t.seeded.crewId, personId: t.seeded.people.jordan, via: "link" }, own);
    expect(await shared(t.seeded.people.sam, own)).toBe("own");
    const acct = device(2);
    await saveAccountPushSubscription(t.db, MAYA_USER, acct);
    expect(await shared(t.seeded.people.sam, acct)).toBe("own");

    const phone = device(3);
    await shared(t.seeded.people.jordan, phone);
    await shared(t.seeded.people.sam, phone);
    const onPhone = (await rows()).filter((x) => x.endpoint === phone.endpoint);
    expect(onPhone).toEqual([expect.objectContaining({ personId: t.seeded.people.sam, via: "shared" })]);
    expect((await rows()).find((x) => x.endpoint === own.endpoint)).toMatchObject({
      personId: t.seeded.people.jordan,
      via: "link",
    });

    // Turning it on for themselves (their own link) makes it theirs: no longer the shared link's.
    await savePushSubscription(t.db, { crewId: t.seeded.crewId, personId: t.seeded.people.sam, via: "link" }, phone);
    expect((await rows()).find((x) => x.endpoint === phone.endpoint)).toMatchObject({
      via: "link",
      rsvpLinkKind: null,
      rsvpLinkNonce: null,
    });
  });

  it("delivers while the link works; replacing it stops those devices", async () => {
    await shared(t.seeded.people.ren);
    await t.ok(t.ctx(), setRsvps, { eventId: t.seeded.pickupId, rsvps: [{ person: "Ren", status: "waitlist" }] });
    await t.ok(t.ctx(), setRsvps, { eventId: t.seeded.pickupId, rsvps: [{ person: "Ren", status: "in" }] });
    expect(await deliverPending(t.db, keys, NOW, { fetchImpl: ok201() })).toMatchObject({ sent: 1 });

    await confirmed(issueRsvpLink, { eventId: t.seeded.pickupId });
    expect(await rows()).toEqual([]);

    // revoke_rsvp_link is deprecated and replaces the link too (ADR 0018).
    await shared(t.seeded.people.ren);
    await confirmed(revokeRsvpLink, { eventId: t.seeded.pickupId });
    expect(await rows()).toEqual([]);
  });

  it("won't send through a link that stopped working, even if the device is still stored", async () => {
    await t.db.insert(s.pushSubscriptions).values({
      crewId: t.seeded.crewId,
      personId: t.seeded.people.ren,
      via: "shared",
      rsvpLinkKind: "series",
      rsvpLinkNonce: "an-old-nonce",
      ...device(),
    });
    await t.ok(t.ctx(), setRsvps, { eventId: t.seeded.pickupId, rsvps: [{ person: "Ren", status: "waitlist" }] });
    await t.ok(t.ctx(), setRsvps, { eventId: t.seeded.pickupId, rsvps: [{ person: "Ren", status: "in" }] });
    const fetchImpl = ok201();
    expect(await deliverPending(t.db, keys, NOW, { fetchImpl })).toMatchObject({ sent: 0 });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(await rows()).toEqual([]);
  });

  it("opens the game's own shared link, else the link it came through", () => {
    const link = { kind: "series" as const, nonce: "series-nonce" };
    const sub = { via: "shared" as const, link };
    expect(tapUrl(sub, { rsvpLinkToken: "event-nonce" }, null, LINK_SECRET)).toBe(
      rsvpLinkPath(rsvpLinkToken(LINK_SECRET, "event", "event-nonce")),
    );
    expect(tapUrl(sub, { rsvpLinkToken: null }, null, LINK_SECRET)).toBe(
      rsvpLinkPath(rsvpLinkToken(LINK_SECRET, "series", "series-nonce")),
    );
    expect(tapUrl({ via: "link", link: null }, undefined, "pt", LINK_SECRET)).toBe(
      `/p/${playerLinkToken(LINK_SECRET, "pt")}`,
    );
    expect(tapUrl({ via: "account", link: null }, undefined, null, null)).toBe("/me");
    expect(tapUrl(sub, undefined, null, null)).toBeNull();
  });
});
