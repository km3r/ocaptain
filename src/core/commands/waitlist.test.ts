import { createECDH, randomBytes } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import * as s from "@/db/schema";
import { savePushSubscription } from "../push";
import type { CommittedWrite } from "./core";
import { execute } from "./execute";
import { listActivity } from "./feed";
import { getEvent, updateEvent } from "./events";
import { getPlayerView, setMyRsvp } from "./players";
import { setRsvps } from "./rsvps";
import { NOW, setup } from "./testing";
import { undo } from "./undo";

let t: Awaited<ReturnType<typeof setup>>;
beforeEach(async () => {
  t = await setup();
});

const later = (ms: number) => new Date(NOW.getTime() + ms);
const pickup = () => t.seeded.pickupId;
const statusOf = async (personId: string) =>
  (
    await t.db
      .select()
      .from(s.rsvps)
      .where(and(eq(s.rsvps.eventId, pickup()), eq(s.rsvps.personId, personId)))
  )[0]?.status;
const lastActivity = async () => {
  const { entries } = await t.ok(t.ctx(), listActivity, { limit: 1 });
  if (!entries[0]) throw new Error("no activity");
  return entries[0];
};
const placeOf = async (personId: string) =>
  (await t.ok(t.player(personId), getPlayerView, {})).events.find((e) => e.id === pickup())?.waitlistPlace;

/** Saturday 4s full at 6, with Lena then Ren on the waitlist (they tapped In on their links). */
async function fill() {
  await t.ok(t.ctx(), updateEvent, { eventId: pickup(), capacity: 6 });
  await t.ok(t.player(t.seeded.people.lena, { now: later(1000) }), setMyRsvp, { eventId: pickup(), status: "in" });
  await t.ok(t.player(t.seeded.people.ren, { now: later(2000) }), setMyRsvp, { eventId: pickup(), status: "in" });
  expect(await statusOf(t.seeded.people.lena)).toBe("waitlist");
  expect(await statusOf(t.seeded.people.ren)).toBe("waitlist");
}

describe("waitlist auto-promote (ADR 0022)", () => {
  it("moves the first in line up when someone in drops, in the same write", async () => {
    await fill();
    const before = (await t.ok(t.ctx(), listActivity, {})).entries.length;
    const r = await t.ok(t.ctx({ now: later(5000) }), setRsvps, {
      eventId: pickup(),
      rsvps: [{ person: "Jordan", status: "out" }],
    });
    expect(r.changes).toEqual([
      expect.objectContaining({ name: "Jordan", from: "in", to: "out" }),
      expect.objectContaining({ personId: t.seeded.people.lena, from: "waitlist", to: "in", promoted: true }),
    ]);
    expect(await statusOf(t.seeded.people.lena)).toBe("in");
    expect(await statusOf(t.seeded.people.ren)).toBe("waitlist");
    expect(await placeOf(t.seeded.people.ren)).toBe(1);
    const entries = (await t.ok(t.ctx(), listActivity, {})).entries;
    expect(entries).toHaveLength(before + 1);
    expect(entries[0]?.summary).toBe("Saturday 4s: Jordan out; Lena moved up from the waitlist");
  });

  it("does the same when a player drops on their own link", async () => {
    await fill();
    await t.ok(t.player(t.seeded.people.jordan, { now: later(5000) }), setMyRsvp, {
      eventId: pickup(),
      status: "maybe",
    });
    expect(await statusOf(t.seeded.people.lena)).toBe("in");
  });

  it("undo puts both back, the promoted person in their old place", async () => {
    await fill();
    await t.ok(t.ctx({ now: later(5000) }), setRsvps, {
      eventId: pickup(),
      rsvps: [{ person: "Jordan", status: "out" }],
    });
    await t.ok(t.ctx({ now: later(6000) }), undo, { activityId: (await lastActivity()).id });
    expect(await statusOf(t.seeded.people.jordan)).toBe("in");
    expect(await statusOf(t.seeded.people.lena)).toBe("waitlist");
    expect(await placeOf(t.seeded.people.lena)).toBe(1);
    expect(await placeOf(t.seeded.people.ren)).toBe(2);
  });

  it("keeps a waitlisted player's place when they edit their note", async () => {
    await fill();
    await t.ok(t.player(t.seeded.people.lena, { now: later(3000) }), setMyRsvp, {
      eventId: pickup(),
      status: "in",
      note: "bringing a ball",
    });
    expect(await placeOf(t.seeded.people.lena)).toBe(1);
    const e = await t.ok(t.ctx(), getEvent, { eventId: pickup() });
    expect(e.rsvps.filter((r) => r.status === "waitlist").map((r) => [r.name, r.waitlistPlace])).toEqual([
      ["Lena", 1],
      ["Ren", 2],
    ]);
  });

  it("stops once RSVPs close: the captain moves people by hand", async () => {
    await fill();
    const ev = await t.db.query.events.findFirst({ where: eq(s.events.id, pickup()) });
    const closed = new Date((ev?.rsvpDeadline?.getTime() ?? 0) + 1000);
    await t.ok(t.ctx({ now: closed }), setRsvps, { eventId: pickup(), rsvps: [{ person: "Jordan", status: "out" }] });
    expect(await statusOf(t.seeded.people.lena)).toBe("waitlist");
  });

  it("leaves someone the captain waitlisted on purpose in the same write", async () => {
    await fill();
    await t.ok(t.ctx({ now: later(5000) }), setRsvps, {
      eventId: pickup(),
      rsvps: [
        { person: "Jordan", status: "out" },
        { person: "Lena", status: "waitlist" },
      ],
    });
    expect(await statusOf(t.seeded.people.lena)).toBe("waitlist");
    expect(await statusOf(t.seeded.people.ren)).toBe("in");
  });

  it("fills the spots a raised capacity opens, and undo takes them back", async () => {
    await fill();
    const r = await t.ok(t.ctx({ now: later(5000) }), updateEvent, { eventId: pickup(), capacity: 7 });
    expect(r.rsvps.find((x) => x.name === "Lena")?.status).toBe("in");
    expect((await lastActivity()).summary).toBe("Updated Saturday 4s (capacity); Lena moved up from the waitlist");
    await t.ok(t.ctx({ now: later(6000) }), undo, { activityId: (await lastActivity()).id });
    expect(await statusOf(t.seeded.people.lena)).toBe("waitlist");
    expect(await placeOf(t.seeded.people.lena)).toBe(1);

    await t.ok(t.ctx({ now: later(7000) }), updateEvent, { eventId: pickup(), capacity: null });
    expect(await statusOf(t.seeded.people.lena)).toBe("in");
    expect(await statusOf(t.seeded.people.ren)).toBe("in");
  });

  it('queues "you moved up" for the person who moved up', async () => {
    await fill();
    const ecdh = createECDH("prime256v1");
    ecdh.generateKeys();
    await savePushSubscription(
      t.db,
      { crewId: t.seeded.crewId, personId: t.seeded.people.lena, via: "account" },
      {
        endpoint: `https://fcm.googleapis.com/fcm/send/${randomBytes(4).toString("hex")}`,
        p256dh: ecdh.getPublicKey().toString("base64url"),
        auth: randomBytes(16).toString("base64url"),
      },
    );
    const heard: CommittedWrite[] = [];
    const jordan = t.player(t.seeded.people.jordan, { now: later(5000), onWrite: (w) => heard.push(w) });
    const r = await execute(jordan, setMyRsvp, { eventId: pickup(), status: "out" });
    expect(await t.db.select().from(s.pushDeliveries)).toEqual([
      expect.objectContaining({ kind: "moved_up", personId: t.seeded.people.lena, title: "You’re in: Saturday 4s" }),
    ]);
    // The adapter hears it, so the notice goes out right after the response (src/lib/after-write.ts).
    expect(r).toMatchObject({ ok: true, status: "done", pushQueued: true });
    expect(heard).toEqual([expect.objectContaining({ command: "set_my_rsvp", pushQueued: true, noop: false })]);
    // Ren is next in line and has no device: nothing queued, nothing to send.
    heard.length = 0;
    const again = await execute(jordan, setMyRsvp, { eventId: pickup(), status: "out" });
    expect(again).not.toHaveProperty("pushQueued");
    expect(heard).toEqual([expect.objectContaining({ noop: true, pushQueued: false })]);
  });
});
