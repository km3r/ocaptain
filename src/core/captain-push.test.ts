import { createECDH, randomBytes } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as s from "@/db/schema";
import { planCaptainNotices } from "./captain-push";
import { LINK_SCOPES } from "./commands/core";
import { execute } from "./commands/execute";
import { getAttention } from "./commands/feed";
import { joinByLink } from "./commands/rsvp-links";
import { setRsvps } from "./commands/rsvps";
import { LINK_SECRET, MAYA_USER, NOW, ROBIN_USER, setup } from "./commands/testing";
import {
  captainPushKinds,
  deliverCaptainPending,
  queueCaptains,
  saveAccountPushSubscription,
  setCaptainPushKinds,
} from "./push";
import { generateVapidKeys, type VapidKeys } from "./webpush";

let t: Awaited<ReturnType<typeof setup>>;
const keys: VapidKeys = { ...generateVapidKeys(), subject: "https://ocaptain.test" };
beforeEach(async () => {
  t = await setup();
  vi.stubEnv("PLAYER_LINK_SECRET", LINK_SECRET);
});

const device = (n = 0) => {
  const ecdh = createECDH("prime256v1");
  ecdh.generateKeys();
  return {
    endpoint: `https://fcm.googleapis.com/fcm/send/captain-${n}-${randomBytes(4).toString("hex")}`,
    p256dh: ecdh.getPublicKey().toString("base64url"),
    auth: randomBytes(16).toString("base64url"),
  };
};
const queued = () => t.db.select().from(s.captainPushDeliveries);
const ok201 = () => vi.fn(async () => new Response(null, { status: 201 }));
const notice = (over: Partial<Parameters<typeof queueCaptains>[2]> = {}) => ({
  kind: "new_name" as const,
  key: "new_name:x",
  title: "Alex added their name",
  body: "On the crew’s RSVP link.",
  url: "/people/x",
  eventId: null,
  ...over,
});

describe("captain notifications (ADR 0016 addendum 2026-12-08)", () => {
  it("go to captains with a device who haven't turned the kind off, once each", async () => {
    expect(await queueCaptains(t.db, t.seeded.crewId, notice(), NOW)).toBe(0); // nobody has a device
    await saveAccountPushSubscription(t.db, MAYA_USER, device(1));
    await saveAccountPushSubscription(t.db, ROBIN_USER, device(2));
    await setCaptainPushKinds(t.db, ROBIN_USER, t.seeded.crewId, ["attention_urgent", "waitlist_spot"]);
    expect(await captainPushKinds(t.db, ROBIN_USER, t.seeded.crewId)).toEqual(["attention_urgent", "waitlist_spot"]);
    expect(await queueCaptains(t.db, t.seeded.crewId, notice(), NOW)).toBe(1);
    expect(await queueCaptains(t.db, t.seeded.crewId, notice(), NOW)).toBe(0);
    expect(await queued()).toEqual([expect.objectContaining({ userId: MAYA_USER, kind: "new_name" })]);
  });

  it("are sent to the captain's devices, and dropped once they're not a captain or turned it off", async () => {
    await saveAccountPushSubscription(t.db, MAYA_USER, device(1));
    await queueCaptains(t.db, t.seeded.crewId, notice(), NOW);
    const fetchImpl = ok201();
    expect(await deliverCaptainPending(t.db, keys, NOW, { fetchImpl })).toMatchObject({ sent: 1 });
    expect((await queued())[0]?.sentAt).not.toBeNull();

    await queueCaptains(t.db, t.seeded.crewId, notice({ key: "new_name:y" }), NOW);
    await setCaptainPushKinds(t.db, MAYA_USER, t.seeded.crewId, []);
    expect(await deliverCaptainPending(t.db, keys, NOW, { fetchImpl })).toMatchObject({ sent: 0, dropped: 1 });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(await captainPushKinds(t.db, "someone-else", t.seeded.crewId)).toEqual([]);
  });

  it("drop a game's notice once the game has started", async () => {
    await saveAccountPushSubscription(t.db, MAYA_USER, device(1));
    const [ev] = await t.db.select().from(s.events).limit(1);
    await queueCaptains(
      t.db,
      t.seeded.crewId,
      notice({ kind: "attention_urgent", key: "k", eventId: ev?.id ?? null }),
      NOW,
    );
    const later = new Date((ev?.startsAt.getTime() ?? 0) + 60_000);
    expect(await deliverCaptainPending(t.db, keys, later, { fetchImpl: ok201() })).toMatchObject({
      sent: 0,
      dropped: 1,
    });
  });

  it("plan a spot opening and urgent items from the same brief as Home", async () => {
    await saveAccountPushSubscription(t.db, MAYA_USER, device(1));
    await t.ok(t.ctx(), setRsvps, { eventId: t.seeded.pickupId, rsvps: [{ person: "Ren", status: "waitlist" }] });
    const brief = await t.ok(t.ctx(), getAttention, { horizonDays: 3 });
    const expected = brief.items.filter(
      (i) =>
        i.eventId &&
        (i.kind === "waitlist_spot" ||
          (i.severity === "high" &&
            ["short_positions", "rsvp_deadline", "no_lineup", "maybes_pending"].includes(i.kind))),
    );
    expect(expected.some((i) => i.kind === "waitlist_spot")).toBe(true);
    expect(await planCaptainNotices(t.db, NOW)).toBe(expected.length);
    expect(await planCaptainNotices(t.db, NOW)).toBe(0);
    const spot = (await queued()).find((q) => q.kind === "waitlist_spot");
    expect(spot).toMatchObject({ userId: MAYA_USER, eventId: t.seeded.pickupId, url: `/events/${t.seeded.pickupId}` });
    expect(spot?.title).toMatch(/opened$/);
  });

  it("tell captains when someone new adds their name on a shared link", async () => {
    await saveAccountPushSubscription(t.db, MAYA_USER, device(1));
    const link = t.ctx({
      actor: { kind: "link", link: { kind: "event", id: t.seeded.pickupId } },
      scopes: LINK_SCOPES,
    });
    const r = await execute(link, joinByLink, { name: "Alex K" });
    if (!r.ok || r.status !== "done") throw new Error("expected join_by_link to work");
    expect(await queued()).toEqual([
      expect.objectContaining({
        kind: "new_name",
        userId: MAYA_USER,
        title: "Alex K added their name",
        url: `/people/${r.result.person.id}`,
      }),
    ]);
    // Picking a name that's already there isn't news.
    await execute(link, joinByLink, { name: "Alex K" });
    expect(await queued()).toHaveLength(1);
  });
});
