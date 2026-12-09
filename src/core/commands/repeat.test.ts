import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import * as s from "@/db/schema";
import { getEvent } from "./events";
import { listActivity } from "./feed";
import { repeatEvent } from "./repeat";
import { setRsvps } from "./rsvps";
import { setup } from "./testing";
import { undo } from "./undo";

let t: Awaited<ReturnType<typeof setup>>;
beforeEach(async () => {
  t = await setup();
});

describe("repeat_event (M4: run it back)", () => {
  it("copies a one-off game a week later, asks who was in, and brings the charge as a draft", async () => {
    const r = await t.ok(t.ctx(), repeatEvent, { eventId: t.seeded.pickupId });
    const orig = await t.ok(t.ctx(), getEvent, { eventId: t.seeded.pickupId });
    expect(r.event).toMatchObject({
      title: "Saturday 4s",
      kind: "pickup",
      format: orig.format,
      capacity: 8,
      localTime: orig.localTime,
      chat: orig.chat,
    });
    expect(Date.parse(r.event.startsAt) - Date.parse(orig.startsAt)).toBe(7 * 86_400_000);
    expect(r.invited).toEqual(["Chloe", "Jess", "Jordan", "Marcus", "Omar", "Priya"]);
    expect(r.event.rsvps.every((x) => x.status === "invited")).toBe(true);
    expect(r.charges).toEqual(["Court rental"]);
    expect(r.event.charges).toEqual([expect.objectContaining({ label: "Court rental", status: "draft" })]);
    // Every event has its link (ADR 0018), readable in the URL.
    expect(r.rsvpUrl).toMatch(/\/r\/saturday-4s-[a-z]{3}-\d{1,2}\//);
    // The deadline moves with it.
    expect(Date.parse(r.event.rsvpDeadline ?? "") - Date.parse(orig.rsvpDeadline ?? "")).toBe(7 * 86_400_000);
  });

  it("keeps the game's cover emoji (ADR 0015)", async () => {
    await t.db.update(s.events).set({ coverEmoji: "🏐" }).where(eq(s.events.id, t.seeded.pickupId));
    const r = await t.ok(t.ctx(), repeatEvent, { eventId: t.seeded.pickupId, invite: "none" });
    const copy = await t.db.query.events.findFirst({ where: eq(s.events.id, r.event.id) });
    expect(copy?.coverEmoji).toBe("🏐");
  });

  it("can ask everyone who answered, or nobody, on a chosen date", async () => {
    await t.ok(t.ctx(), setRsvps, { eventId: t.seeded.pickupId, rsvps: [{ person: "Sam", status: "out" }] });
    const all = await t.ok(t.ctx(), repeatEvent, {
      eventId: t.seeded.pickupId,
      invite: "answered",
      date: "2026-12-19",
      time: "09:00",
      rsvpLink: true,
    });
    expect(all.invited).toContain("Sam");
    expect(all.event).toMatchObject({ localDate: "2026-12-19", localTime: "09:00" });
    expect(all.rsvpUrl).toMatch(/\/r\//);
    const none = await t.ok(t.ctx(), repeatEvent, { eventId: t.seeded.pickupId, invite: "none" });
    expect(none.invited).toEqual([]);
    // Without admin it still works (rsvpLink is deprecated and ignored), but leaves the link out.
    const agent = await t.ok(t.agent(["read", "schedule"]), repeatEvent, {
      eventId: t.seeded.pickupId,
      rsvpLink: true,
    });
    expect(agent.rsvpUrl).toBeNull();
  });

  it("refuses series events and dates in the past", async () => {
    expect((await t.err(t.ctx(), repeatEvent, { eventId: t.seeded.thursdayId })).code).toBe("rejected");
    expect((await t.err(t.ctx(), repeatEvent, { eventId: t.seeded.pickupId, date: "2026-11-01" })).code).toBe(
      "invalid_input",
    );
  });

  it("undo deletes the copy while nobody has touched it, else says to cancel", async () => {
    const r = await t.ok(t.ctx(), repeatEvent, { eventId: t.seeded.pickupId });
    const [entry] = (await t.ok(t.ctx(), listActivity, {})).entries;
    expect(entry?.summary).toMatch(/^Ran it back: Saturday 4s on Sat 12\/12/);
    await t.ok(t.ctx(), undo, { activityId: entry?.id ?? "" });
    expect(await t.db.select().from(s.events).where(eq(s.events.id, r.event.id))).toEqual([]);

    const again = await t.ok(t.ctx(), repeatEvent, { eventId: t.seeded.pickupId });
    const [second] = (await t.ok(t.ctx(), listActivity, {})).entries;
    await t.ok(t.ctx(), setRsvps, { eventId: again.event.id, rsvps: [{ person: "Jordan", status: "in" }] });
    expect((await t.err(t.ctx(), undo, { activityId: second?.id ?? "" })).code).toBe("conflict");
  });
});
