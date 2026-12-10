import { asc, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import * as s from "@/db/schema";
import { createEvent, getEvent } from "./events";
import { listActivity } from "./feed";
import { CommandError } from "./core";
import {
  bumpLineupVersion,
  deleteLineup,
  getLineup,
  setPrimaryLineup,
  suggestLineupCommand,
  upsertLineup,
} from "./lineups";
import { setRsvps } from "./rsvps";
import { setup } from "./testing";
import { undo } from "./undo";

let t: Awaited<ReturnType<typeof setup>>;
let plans: { a: string; b: string; c: string };
beforeEach(async () => {
  t = await setup();
  const rows = await t.db
    .select()
    .from(s.lineups)
    .where(eq(s.lineups.eventId, t.seeded.thursdayId))
    .orderBy(asc(s.lineups.name));
  const [a, b, c] = rows.map((r) => r.id);
  if (!a || !b || !c) throw new Error("seed lineups missing");
  plans = { a, b, c };
});
const thu = () => t.seeded.thursdayId;
const lastActivityId = async () => {
  const { entries } = await t.ok(t.ctx(), listActivity, { limit: 1 });
  if (!entries[0]) throw new Error("no activity");
  return entries[0].id;
};
const who = (v: Awaited<ReturnType<typeof getLineup.run>>, key: string) =>
  v.slots.find((x) => x.key === key)?.person?.name ?? null;

describe("reading lineups", () => {
  it("get_event lists each option with its checks in plain words", async () => {
    const e = await t.ok(t.ctx(), getEvent, { eventId: thu() });
    const byName = Object.fromEntries(e.lineups.map((l) => [l.name, l]));
    expect(byName["Plan A · Diego mid"]?.isPrimary).toBe(true);
    expect(byName["Plan A · Diego mid"]?.checks).toEqual(["Diego at middle isn't their first choice."]);
    expect(byName["Plan B · if Ren comes"]?.checks).toEqual(
      expect.arrayContaining(["Ren is only a maybe.", "Coed rule: 1 on court, needs at least 2."]),
    );
  });

  it("get_event shows who's in each spot, the same as get_lineup, and no categories", async () => {
    const e = await t.ok(t.ctx(), getEvent, { eventId: thu() });
    for (const id of Object.values(plans)) {
      const fromEvent = e.lineups.find((l) => l.id === id);
      expect(fromEvent?.slots).toEqual((await t.ok(t.ctx(), getLineup, { lineupId: id })).slots);
    }
    expect(e.lineups.find((l) => l.id === plans.c)?.slots.map((x) => x.label)).toEqual([
      "S",
      "OH1",
      "MB",
      "OPP",
      "OH2",
      "L",
    ]);
    expect(JSON.stringify(e.lineups)).not.toMatch(/lineupCategory|"F"/);
  });

  it("get_lineup gives spots in serve order, labels for the system, and no categories", async () => {
    const c = await t.ok(t.ctx(), getLineup, { lineupId: plans.c });
    expect(c.system).toBe("typewriter");
    expect(c.slots.map((x) => x.label)).toEqual(["S", "OH1", "MB", "OPP", "OH2", "L"]);
    expect(c.slots.find((x) => x.key === "L")?.offRotation).toBe(false);
    expect(c.startRotation).toBe(1);
    expect(c.rotations).toBe(6);
    expect(c.allowTypewriter).toBe(true);
    expect(JSON.stringify(c)).not.toMatch(/lineupCategory|"F"/);
  });

  it("other crews' lineups are not found", async () => {
    const err = await t.err(t.ctx({ crewId: "another-crew" }), getLineup, { lineupId: plans.a });
    expect(err.code).toBe("not_found");
  });
});

describe("suggest_lineup", () => {
  it("picks single middle when only one middle is in and the series allows it, and saves nothing", async () => {
    const before = await t.db.select().from(s.lineups);
    const sug = await t.ok(t.ctx(), suggestLineupCommand, { eventId: thu() });
    expect(sug.system).toBe("typewriter");
    expect(sug.systemReason).toMatch(/one middle/);
    expect(sug.saveAs.MB1).toBe(t.seeded.people.sam);
    expect(sug.slots.find((x) => x.key === "L")?.person).not.toBeNull();
    expect(await t.db.select().from(s.lineups)).toHaveLength(before.length);
  });

  it("its saveAs round-trips through upsert_lineup as a new, non-primary option", async () => {
    const sug = await t.ok(t.ctx(), suggestLineupCommand, { eventId: thu(), system: "standard" });
    const saved = await t.ok(t.ctx(), upsertLineup, { eventId: thu(), slots: sug.saveAs, system: "standard" });
    expect(saved.name).toBe("Plan A");
    expect(saved.isPrimary).toBe(false);
    expect(saved.checks).toEqual(sug.checks);
  });

  it("refuses headcount-only events", async () => {
    const ev = await t.ok(t.ctx(), createEvent, {
      title: "Open gym",
      kind: "open_gym",
      format: "open",
      date: "2026-12-10",
      time: "19:00",
    });
    expect((await t.err(t.ctx(), suggestLineupCommand, { eventId: ev.id })).code).toBe("rejected");
  });
});

describe("upsert_lineup", () => {
  it("patches one spot, benching whoever was there, and undo restores it", async () => {
    await t.ok(t.ctx(), setRsvps, { eventId: thu(), rsvps: [{ person: "Ren", status: "in" }] });
    const r = await t.ok(t.ctx(), upsertLineup, { lineupId: plans.a, slots: { MB2: "Ren" } });
    expect(who(r, "MB2")).toBe("Ren");
    expect(r.slots.some((x) => x.person?.name === "Diego")).toBe(false);
    expect(r.version).toBe(2);
    const [entry] = (await t.ok(t.ctx(), listActivity, { limit: 1 })).entries;
    expect(entry?.summary).toBe("Week 4 vs Net Results: “Plan A · Diego mid” Ren at MB2");

    await t.ok(t.ctx(), undo, { activityId: await lastActivityId() });
    expect(who(await t.ok(t.ctx(), getLineup, { lineupId: plans.a }), "MB2")).toBe("Diego");
  });

  it("moving someone within the lineup takes them out of their old spot", async () => {
    const r = await t.ok(t.ctx(), upsertLineup, { lineupId: plans.a, slots: { OH1: "Priya" } });
    expect(who(r, "OH1")).toBe("Priya");
    expect(who(r, "OH2")).toBeNull();
  });

  it("switching to single middle keeps the libero, who now rotates, and benches the second middle", async () => {
    const tw = await t.ok(t.ctx(), upsertLineup, { lineupId: plans.a, system: "typewriter" });
    expect(who(tw, "MB1")).toBe("Sam");
    expect(who(tw, "L")).toBe("Tasha");
    expect(tw.slots.some((x) => x.person?.name === "Diego")).toBe(false);
    // The automatic bench isn't reported as a change of its own.
    const [entry] = (await t.ok(t.ctx(), listActivity, { limit: 1 })).entries;
    expect(entry?.summary).toBe("Week 4 vs Net Results: “Plan A · Diego mid” middle typewriting");
    const back = await t.ok(t.ctx(), upsertLineup, { lineupId: plans.a, system: "standard" });
    expect(who(back, "MB2")).toBeNull();
    expect(who(back, "L")).toBe("Tasha");
  });

  it("sets the starting rotation, logs it, refuses one the format doesn't have, and undo restores it", async () => {
    const r = await t.ok(t.ctx(), upsertLineup, { lineupId: plans.a, startRotation: 3 });
    expect(r.startRotation).toBe(3);
    const [entry] = (await t.ok(t.ctx(), listActivity, { limit: 1 })).entries;
    expect(entry?.summary).toBe("Week 4 vs Net Results: “Plan A · Diego mid” starts in rotation 3");
    await t.ok(t.ctx(), undo, { activityId: await lastActivityId() });
    expect((await t.ok(t.ctx(), getLineup, { lineupId: plans.a })).startRotation).toBe(1);
    expect((await t.err(t.ctx(), upsertLineup, { lineupId: plans.a, startRotation: 7 })).code).toBe("invalid_input");
  });

  it("rejects spots the system doesn't have, naming the ones it does", async () => {
    const err = await t.err(t.ctx(), upsertLineup, { lineupId: plans.c, slots: { MB2: "Ren" } });
    expect(err.code).toBe("invalid_input");
    expect(err.message).toContain("S, OH1, MB1, OPP, OH2, L");
  });

  it("is idempotent: the same patch twice is a no-op", async () => {
    await t.ok(t.ctx(), upsertLineup, { lineupId: plans.a, slots: { OPP: "Jordan" } });
    const rows = (await t.activityRows()).length;
    await t.ok(t.ctx(), upsertLineup, { lineupId: plans.a, slots: { OPP: "Jordan" } });
    expect(await t.activityRows()).toHaveLength(rows);
  });

  it("enforces expectedVersion", async () => {
    await t.ok(t.ctx(), upsertLineup, { lineupId: plans.a, name: "Plan A" });
    const err = await t.err(t.ctx(), upsertLineup, { lineupId: plans.a, name: "Plan Z", expectedVersion: 1 });
    expect(err.code).toBe("conflict");
  });

  it("the first lineup for an event becomes primary; undo of a create removes it", async () => {
    const pickup = t.seeded.pickupId;
    const r = await t.ok(t.ctx(), upsertLineup, { eventId: pickup, slots: { S: "Maya" } });
    expect(r.isPrimary).toBe(true);
    await t.ok(t.ctx(), undo, { activityId: await lastActivityId() });
    expect((await t.ok(t.ctx(), getEvent, { eventId: pickup })).lineups).toEqual([]);
  });
});

describe("primary and delete", () => {
  it("coverage follows the primary's system; undo puts the old primary back", async () => {
    await t.ok(t.ctx(), setPrimaryLineup, { lineupId: plans.c });
    const e = await t.ok(t.ctx(), getEvent, { eventId: thu() });
    expect(e.coverage?.system).toBe("typewriter");
    expect(e.lineups.filter((l) => l.isPrimary).map((l) => l.id)).toEqual([plans.c]);
    await t.ok(t.ctx(), undo, { activityId: await lastActivityId() });
    expect((await t.ok(t.ctx(), getLineup, { lineupId: plans.a })).isPrimary).toBe(true);
  });

  it("deleting the primary promotes the oldest remaining option; undo restores it exactly", async () => {
    const r = await t.ok(t.ctx(), deleteLineup, { lineupId: plans.a });
    expect(r.remaining).toHaveLength(2);
    const primaries = (await t.ok(t.ctx(), getEvent, { eventId: thu() })).lineups.filter((l) => l.isPrimary);
    expect(primaries).toHaveLength(1);

    await t.ok(t.ctx(), undo, { activityId: await lastActivityId() });
    const a = await t.ok(t.ctx(), getLineup, { lineupId: plans.a });
    expect(a.isPrimary).toBe(true);
    expect(who(a, "MB2")).toBe("Diego");
    expect((await t.ok(t.ctx(), getEvent, { eventId: thu() })).lineups.filter((l) => l.isPrimary)).toHaveLength(1);
  });

  it("agents need the lineup scope to change lineups, not to read them", async () => {
    const reader = t.agent(["read"]);
    expect((await t.err(reader, upsertLineup, { lineupId: plans.a, name: "X" })).code).toBe("forbidden");
    expect((await t.ok(reader, getLineup, { lineupId: plans.a })).name).toBe("Plan A · Diego mid");
  });
});

describe("concurrent edits", () => {
  it("a write based on a stale version conflicts instead of overwriting", async () => {
    const l = await t.ok(t.ctx(), getLineup, { lineupId: plans.a });
    await t.ok(t.ctx(), upsertLineup, { lineupId: plans.a, name: "Plan A2" }); // a co-captain saves first
    const stale = { id: plans.a, name: l.name, version: l.version };
    await expect(bumpLineupVersion(t.db, stale, { name: "Mine" })).rejects.toThrow(CommandError);
    expect((await t.ok(t.ctx(), getLineup, { lineupId: plans.a })).name).toBe("Plan A2");
  });
});
