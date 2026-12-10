import { and, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import * as s from "@/db/schema";
import { draftChatUpdate, listActivity } from "./feed";
import { cancelEvent, getEvent, updateEvent } from "./events";
import { execute } from "./execute";
import { setMyRsvp } from "./players";
import { removeRsvps, setRsvps } from "./rsvps";
import { NOW, setup } from "./testing";
import { undo } from "./undo";

let t: Awaited<ReturnType<typeof setup>>;
beforeEach(async () => {
  t = await setup();
});

const later = (ms: number) => new Date(NOW.getTime() + ms);
const pickup = () => t.seeded.pickupId;
const rowOf = async (eventId: string, personId: string) =>
  (
    await t.db
      .select()
      .from(s.rsvps)
      .where(and(eq(s.rsvps.eventId, eventId), eq(s.rsvps.personId, personId)))
  )[0];
const lastActivityId = async () => {
  const { entries } = await t.ok(t.ctx(), listActivity, { limit: 1 });
  if (!entries[0]) throw new Error("no activity");
  return entries[0].id;
};

describe("remove_rsvps", () => {
  it("clears every invite nobody answered, and only those", async () => {
    // Saturday 4s: six in (on their links), Sam, Lena and Alex invited with no answer.
    const r = await t.ok(t.ctx(), removeRsvps, { eventId: pickup(), unanswered: true });
    expect(r.removed.map((x) => x.name).sort()).toEqual(["Alex", "Lena", "Sam"]);
    expect(r.removed.every((x) => x.was === "invited")).toBe(true);
    expect(r.event.counts.invited).toBe(0);
    expect(r.event.counts.in).toBe(6);
    expect(r.event.rsvps.map((x) => x.name)).not.toContain("Sam");
    expect(await rowOf(pickup(), t.seeded.people.sam)).toBeUndefined();
    const { entries } = await t.ok(t.ctx(), listActivity, { limit: 1 });
    expect(entries[0]?.summary).toBe("Saturday 4s: removed Alex, Lena and Sam");
  });

  it("drops them from the chat nudge", async () => {
    const before = await t.ok(t.ctx(), draftChatUpdate, { eventId: pickup() });
    expect(before.text).toContain("Sam");
    await t.ok(t.ctx(), removeRsvps, { eventId: pickup(), unanswered: true });
    const after = await t.ok(t.ctx(), draftChatUpdate, { eventId: pickup() });
    expect(after.text).not.toContain("Sam");
  });

  it("removes named people whatever they answered", async () => {
    const r = await t.ok(t.ctx(), removeRsvps, { eventId: pickup(), people: ["Sam", "Chloe"] });
    expect(r.removed).toEqual([
      expect.objectContaining({ name: "Sam", was: "invited" }),
      expect.objectContaining({ name: "Chloe", was: "in" }),
    ]);
    expect(r.event.counts.in).toBe(5);
    expect(r.event.counts.invited).toBe(2);
  });

  it("says nothing changed when there's no one to remove", async () => {
    await t.ok(t.ctx(), removeRsvps, { eventId: pickup(), unanswered: true });
    const before = (await t.activityRows()).length;
    const r = await t.ok(t.ctx(), removeRsvps, { eventId: pickup(), unanswered: true });
    expect(r.removed).toEqual([]);
    expect((await t.activityRows()).length).toBe(before);
  });

  it("needs people or unanswered", async () => {
    const e = await t.err(t.ctx(), removeRsvps, { eventId: pickup() });
    expect(e.code).toBe("invalid_input");
  });

  it("keeps series regulars, who come from the roster, and says so", async () => {
    // Week 5 has no answers yet: everyone on it is a roster regular.
    const week5 = (await t.db.select().from(s.events).where(eq(s.events.title, "Week 5 vs Ace Ventura")))[0];
    if (!week5) throw new Error("no week 5");
    const ev = await t.ok(t.ctx(), getEvent, { eventId: week5.id });
    expect(ev.counts.invited).toBeGreaterThan(0);
    const r = await t.ok(t.ctx(), removeRsvps, { eventId: week5.id, unanswered: true });
    expect(r.removed).toEqual([]);
    expect(r.keptRegulars).toContain("Diego");

    const e = await t.err(t.ctx(), removeRsvps, { eventId: week5.id, people: ["Diego"] });
    expect(e.code).toBe("rejected");
    expect(e.message).toContain("regular");
  });

  it("removes invited subs on a league game (they have rows of their own)", async () => {
    // Week 4: Omar and Lena (subs) invited, no answer.
    const r = await t.ok(t.ctx(), removeRsvps, { eventId: t.seeded.thursdayId, unanswered: true });
    expect(r.removed.map((x) => x.name).sort()).toEqual(["Lena", "Omar"]);
  });

  it("undo puts them back as they were", async () => {
    await t.ok(t.ctx(), setRsvps, {
      eventId: pickup(),
      rsvps: [{ person: "Sam", status: "invited", note: "ask Sunday" }],
    });
    const before = await rowOf(pickup(), t.seeded.people.sam);
    await t.ok(t.ctx({ now: later(1000) }), removeRsvps, { eventId: pickup(), unanswered: true });
    await t.ok(t.ctx({ now: later(2000) }), undo, { activityId: await lastActivityId() });
    const after = await rowOf(pickup(), t.seeded.people.sam);
    expect(after).toEqual(before);
    const ev = await t.ok(t.ctx(), getEvent, { eventId: pickup() });
    expect(ev.counts.invited).toBe(3);
  });

  it("undo refuses once someone removed has answered again", async () => {
    await t.ok(t.ctx(), removeRsvps, { eventId: pickup(), unanswered: true });
    const id = await lastActivityId();
    await t.ok(t.player(t.seeded.people.sam, { now: later(1000) }), setMyRsvp, { eventId: pickup(), status: "maybe" });
    const e = await t.err(t.ctx({ now: later(2000) }), undo, { activityId: id });
    expect(e.code).toBe("conflict");
  });

  it("moves the first on the waitlist up when someone in comes off, and undo puts them back in line", async () => {
    await t.ok(t.ctx(), updateEvent, { eventId: pickup(), capacity: 6 });
    await t.ok(t.player(t.seeded.people.lena, { now: later(1000) }), setMyRsvp, { eventId: pickup(), status: "in" });
    expect((await rowOf(pickup(), t.seeded.people.lena))?.status).toBe("waitlist");

    const r = await t.ok(t.ctx({ now: later(5000) }), removeRsvps, { eventId: pickup(), people: ["Jordan"] });
    expect(r.promoted).toEqual([expect.objectContaining({ personId: t.seeded.people.lena, to: "in" })]);
    expect((await rowOf(pickup(), t.seeded.people.lena))?.status).toBe("in");
    const { entries } = await t.ok(t.ctx(), listActivity, { limit: 1 });
    expect(entries[0]?.summary).toBe("Saturday 4s: removed Jordan; Lena moved up from the waitlist");

    await t.ok(t.ctx({ now: later(6000) }), undo, { activityId: await lastActivityId() });
    expect((await rowOf(pickup(), t.seeded.people.jordan))?.status).toBe("in");
    expect((await rowOf(pickup(), t.seeded.people.lena))?.status).toBe("waitlist");
  });

  it("players can't run it", async () => {
    const e = await t.err(t.player(t.seeded.people.sam), removeRsvps, { eventId: pickup(), people: ["Sam"] });
    expect(e.code).toBe("forbidden");
  });

  it("refuses a cancelled event", async () => {
    const preview = await execute(t.ctx(), cancelEvent, { eventId: pickup() });
    if (!preview.ok || preview.status !== "preview") throw new Error("no preview");
    await t.ok(t.ctx(), cancelEvent, { eventId: pickup() }, { confirmToken: preview.confirmToken });
    const e = await t.err(t.ctx(), removeRsvps, { eventId: pickup(), unanswered: true });
    expect(e.code).toBe("rejected");
  });
});
