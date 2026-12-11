import { and, eq, isNull } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { summarizeShares } from "@/domain/money";
import { createDb, type Db } from "./client";
import { migrateDb } from "./migrate";
import * as s from "./schema";
import { seedDemo } from "./seed";
import { row } from "./util";

let db: Db;
let seeded: Awaited<ReturnType<typeof seedDemo>>;

beforeAll(async () => {
  db = createDb(":memory:");
  await migrateDb(db);
  seeded = await seedDemo(db, new Date("2026-12-02T18:00:00Z")); // a Wednesday in Chicago
});

describe("migrations + seed", () => {
  it("creates the demo crew and roster", async () => {
    const people = await db.select().from(s.people).where(eq(s.people.crewId, seeded.crewId));
    expect(people).toHaveLength(14);
    expect(people.find((p) => p.name === "Diego")?.positions).toEqual(["OH", "MB"]);
  });

  it("schedules the next league match on Thursday at 7pm Chicago time", async () => {
    const ev = row(await db.select().from(s.events).where(eq(s.events.id, seeded.thursdayId)));
    expect(ev.startsAt.toISOString()).toBe("2026-12-04T01:00:00.000Z");
    expect(ev.title).toBe("Week 4 vs Net Results");
  });

  it("tournament shares reconcile and the collector is settled", async () => {
    const charge = row(await db.select().from(s.charges).where(eq(s.charges.eventId, seeded.tournamentId)));
    const shares = await db.select().from(s.chargeShares).where(eq(s.chargeShares.chargeId, charge.id));
    const sum = summarizeShares(shares);
    expect(sum.totalCents).toBe(charge.totalCents);
    expect(sum.collectedCents).toBe(9_600);
    expect(sum.unpaid.sort()).toEqual([seeded.people.diego, seeded.people.lena].sort());
  });

  it("draft charges store no shares (estimates are computed live)", async () => {
    const charge = row(await db.select().from(s.charges).where(eq(s.charges.eventId, seeded.pickupId)));
    expect(charge.status).toBe("draft");
    const shares = await db.select().from(s.chargeShares).where(eq(s.chargeShares.chargeId, charge.id));
    expect(shares).toHaveLength(0);
  });

  it("season fee: everyone but Ben has paid", async () => {
    const charge = row(
      await db
        .select()
        .from(s.charges)
        .where(and(isNull(s.charges.eventId), eq(s.charges.label, "Season fee"))),
    );
    const shares = await db.select().from(s.chargeShares).where(eq(s.chargeShares.chargeId, charge.id));
    expect(summarizeShares(shares).unpaid).toEqual([seeded.people.ben]);
  });
});

describe("typewriter lineup", () => {
  it("seeds a single-middle option in a league that allows it", async () => {
    const plan = row(await db.select().from(s.lineups).where(eq(s.lineups.name, "Plan C · typewriting")));
    expect(plan.system).toBe("typewriter");
    const slots = await db.select().from(s.lineupSlots).where(eq(s.lineupSlots.lineupId, plan.id));
    expect(slots.map((x) => x.slotKey).sort()).toEqual(["L", "MB1", "OH1", "OH2", "OPP", "S"]);
    const league = row(await db.select().from(s.series).where(eq(s.series.name, "Coed 6s Winter")));
    expect(league.allowTypewriter).toBe(true);
  });

  it("new lineups default to the standard system", async () => {
    const plan = row(await db.select().from(s.lineups).where(eq(s.lineups.name, "Plan A · Diego mid")));
    expect(plan.system).toBe("standard");
  });
});

describe("agent foundations", () => {
  const entry = (key: string | null) => ({
    crewId: seeded.crewId,
    actorKind: "agent" as const,
    actorUserId: "user-maya",
    clientName: "Claude",
    command: "set_rsvps",
    input: { eventId: seeded.thursdayId },
    summary: "Set 1 RSVP",
    idempotencyKey: key,
  });

  it("records agent activity with JSON input", async () => {
    const a = row(await db.insert(s.activity).values(entry("k-1")).returning());
    expect(a.input).toEqual({ eventId: seeded.thursdayId });
    expect(a.undo).toBeNull();
  });

  it("rejects a reused idempotency key within a crew, allows many without a key", async () => {
    await expect(db.insert(s.activity).values(entry("k-1"))).rejects.toThrow();
    await db.insert(s.activity).values([entry(null), entry(null)]);
  });

  it("starts versions at 1 for concurrency checks", async () => {
    const ev = row(await db.select().from(s.events).where(eq(s.events.id, seeded.thursdayId)));
    expect(ev.version).toBe(1);
  });
});

describe("constraints", () => {
  it("rejects a charge attached to neither an event nor a series", async () => {
    await expect(
      db
        .insert(s.charges)
        .values({ crewId: seeded.crewId, label: "x", splitKind: "even", splitOver: "custom", totalCents: 1 }),
    ).rejects.toThrow();
  });

  it("rejects negative share amounts", async () => {
    const charge = row(await db.select().from(s.charges).limit(1));
    await expect(
      db.insert(s.chargeShares).values({ chargeId: charge.id, personId: seeded.people.marcus, amountCents: -5 }),
    ).rejects.toThrow();
  });

  it("enforces foreign keys", async () => {
    await expect(
      db
        .insert(s.rsvps)
        .values({ eventId: seeded.thursdayId, personId: "no-such-person", status: "in", setBy: "organizer" }),
    ).rejects.toThrow();
  });

  it("enforces one RSVP per person per event", async () => {
    await expect(
      db
        .insert(s.rsvps)
        .values({ eventId: seeded.thursdayId, personId: seeded.people.maya, status: "out", setBy: "organizer" }),
    ).rejects.toThrow();
  });
});

describe("seeding at any time of the week", () => {
  // The e2e suite seeds at the real time; a game that has already started makes flows that need an upcoming one fail.
  it("on a Thursday after 7pm, the league's next match is next Thursday, and Saturday's game hasn't started", async () => {
    const db = createDb(":memory:");
    await migrateDb(db);
    const thursdayNight = new Date("2026-12-11T02:15:00Z"); // Thu 12/10, 8:15pm in Chicago
    const seeded = await seedDemo(db, thursdayNight);
    const [week] = await db.select().from(s.events).where(eq(s.events.id, seeded.thursdayId));
    expect(week?.startsAt.toISOString()).toBe("2026-12-18T01:00:00.000Z"); // Thu 12/17, 7pm
    const [pickup] = await db.select().from(s.events).where(eq(s.events.id, seeded.pickupId));
    expect(pickup?.startsAt.getTime()).toBeGreaterThan(thursdayNight.getTime());
  });

  it("on a Saturday after 10am, Saturday's game is next week's", async () => {
    const db = createDb(":memory:");
    await migrateDb(db);
    const saturdayNoon = new Date("2026-12-12T18:00:00Z"); // Sat 12/12, noon in Chicago
    const seeded = await seedDemo(db, saturdayNoon);
    const [pickup] = await db.select().from(s.events).where(eq(s.events.id, seeded.pickupId));
    expect(pickup?.startsAt.toISOString()).toBe("2026-12-19T16:00:00.000Z"); // Sat 12/19, 10am
  });
});
