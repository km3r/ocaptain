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

  it("keeps the next games still to come whatever the hour it's seeded (e2e and the sample crew use the clock)", async () => {
    const seedAt = async (iso: string) => {
      const d = createDb(":memory:");
      await migrateDb(d);
      const out = await seedDemo(d, new Date(iso));
      const at = async (id: string) => row(await d.select().from(s.events).where(eq(s.events.id, id))).startsAt;
      return { league: (await at(out.thursdayId)).toISOString(), pickup: (await at(out.pickupId)).toISOString() };
    };
    // Thursday noon in Chicago: tonight's match is still next.
    expect((await seedAt("2026-12-03T18:00:00Z")).league).toBe("2026-12-04T01:00:00.000Z");
    // Thursday 8pm: it has started, so the season runs a week later and week 4 is next Thursday.
    expect((await seedAt("2026-12-04T02:00:00Z")).league).toBe("2026-12-11T01:00:00.000Z");
    // Friday 4pm: Saturday's RSVPs close at 6pm, too soon to answer on its link; it's the Saturday after.
    expect((await seedAt("2026-12-04T22:00:00Z")).pickup).toBe("2026-12-12T16:00:00.000Z");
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
