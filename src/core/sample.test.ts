import { count, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { createDb, type Db } from "@/db/client";
import { migrateDb } from "@/db/migrate";
import * as s from "@/db/schema";
import { localDate, zonedToUtc } from "@/domain/time";
import { createCrew, listMemberships } from "./account";
import { ALL_SCOPES, execute, getCrew, listEvents } from "./commands";
import { pruneStale } from "./maintenance";
import { deleteSample, mySample, pruneSamples, SAMPLE_DAYS, startSample } from "./sample";

const NOW = new Date("2026-12-09T18:00:00Z");
const DAY = 86_400_000;
let db: Db;

beforeEach(async () => {
  db = createDb(":memory:");
  await migrateDb(db);
  await db.insert(s.user).values([
    { id: "u1", name: "Rae", email: "rae@example.test" },
    { id: "u2", name: "Sol", email: "sol@example.test" },
  ]);
});

const rows = async (table: typeof s.people | typeof s.events | typeof s.charges | typeof s.activity, crewId: string) =>
  (await db.select({ n: count() }).from(table).where(eq(table.crewId, crewId)))[0]?.n ?? 0;

describe("sample crew", () => {
  it("is the demo crew, owned by this account alone, in its time zone, marked to go in 14 days", async () => {
    const { crewId, created } = await startSample(db, "u1", "Europe/Berlin", NOW);
    expect(created).toBe(true);
    const [crew] = await db.select().from(s.crews).where(eq(s.crews.id, crewId));
    expect(crew).toMatchObject({ name: "Thursday Crew", timezone: "Europe/Berlin" });
    expect(crew?.sampleUntil).toEqual(new Date(NOW.getTime() + SAMPLE_DAYS * DAY));
    expect(await db.select().from(s.crewMembers).where(eq(s.crewMembers.crewId, crewId))).toMatchObject([
      { userId: "u1", role: "owner", pushOff: [...s.CAPTAIN_PUSH_KINDS] },
    ]);
    // Nothing in it sends a notification.
    expect(crew?.pushOff).toEqual([...s.PUSH_KINDS]);
    expect(crew?.playedWithSuggestions).toBe(false);
    // No other accounts, and nobody in it is anybody's account.
    expect((await db.select().from(s.user)).map((u) => u.id).sort()).toEqual(["u1", "u2"]);
    expect((await db.select().from(s.people).where(eq(s.people.crewId, crewId))).every((p) => !p.userId)).toBe(true);
    expect(await rows(s.people, crewId)).toBe(14);
    expect(await rows(s.charges, crewId)).toBe(3);
    expect(await rows(s.activity, crewId)).toBeGreaterThan(0);

    // The league plays at 7pm in the captain's zone, and Home has games this week.
    const ctx = { db, crewId, actor: { kind: "user" as const, userId: "u1" }, scopes: ALL_SCOPES, now: NOW };
    const view = await execute(ctx, listEvents, {});
    expect(view.ok).toBe(true);
    const events = view.ok && view.status === "done" ? view.result : [];
    expect(events.length).toBeGreaterThan(2);
    const league = events.find((e) => e.kind === "league");
    const date = league ? localDate(new Date(league.startsAt), "Europe/Berlin") : "";
    expect(league && new Date(league.startsAt)).toEqual(zonedToUtc(date, "19:00", "Europe/Berlin"));
    expect((await execute(ctx, getCrew, {})).ok).toBe(true);
  });

  it("is one per account, and labelled as a sample next to a real crew of the same name", async () => {
    const first = await startSample(db, "u1", "America/Chicago", NOW);
    expect(await startSample(db, "u1", "America/Chicago", NOW)).toEqual({ crewId: first.crewId, created: false });
    expect(await mySample(db, "u1")).toMatchObject({ crewId: first.crewId });
    expect(await mySample(db, "u2")).toBeNull();

    const real = await createCrew(db, "u1", { name: "Thursday Crew", timezone: "America/Chicago" });
    const crews = await listMemberships(db, "u1");
    expect(crews.map((m) => [m.crewId, m.label, m.sample])).toEqual(
      expect.arrayContaining([
        [first.crewId, "Thursday Crew (sample)", true],
        [real.crewId, "Thursday Crew", false],
      ]),
    );
  });

  it("refuses a made-up time zone", async () => {
    await expect(startSample(db, "u1", "Mars/Olympus", NOW)).rejects.toThrow(/time zone/);
  });

  it("deletes everything in it, for its owner only, and never a real crew", async () => {
    const { crewId } = await startSample(db, "u1", "America/Chicago", NOW);
    const real = await createCrew(db, "u1", { name: "Mine", timezone: "America/Chicago" });

    expect(await deleteSample(db, "u2", crewId)).toBe(false);
    expect(await deleteSample(db, "u1", real.crewId)).toBe(false);
    expect(await db.select().from(s.crews).where(eq(s.crews.id, real.crewId))).toHaveLength(1);

    expect(await deleteSample(db, "u1", crewId)).toBe(true);
    expect(await db.select().from(s.crews).where(eq(s.crews.id, crewId))).toHaveLength(0);
    for (const t of [s.people, s.events, s.charges, s.activity]) expect(await rows(t, crewId)).toBe(0);
    expect(await db.select().from(s.chargeShares)).toHaveLength(0);
    expect(await db.select().from(s.rsvps)).toHaveLength(0);
    expect(await mySample(db, "u1")).toBeNull();
    expect((await listMemberships(db, "u1")).map((m) => m.crewId)).toEqual([real.crewId]);
  });

  it("maintenance deletes samples past their time and keeps the rest", async () => {
    const old = await startSample(db, "u1", "America/Chicago", new Date(NOW.getTime() - (SAMPLE_DAYS + 1) * DAY));
    const fresh = await startSample(db, "u2", "America/Chicago", new Date(NOW.getTime() - DAY));
    const real = await createCrew(db, "u1", { name: "Mine", timezone: "America/Chicago" });

    expect(await pruneSamples(db, NOW)).toBe(1);
    const left = (await db.select({ id: s.crews.id }).from(s.crews)).map((c) => c.id).sort();
    expect(left).toEqual([fresh.crewId, real.crewId].sort());
    expect(await rows(s.people, old.crewId)).toBe(0);

    // Part of the daily housekeeping.
    const later = new Date(NOW.getTime() + SAMPLE_DAYS * DAY);
    expect(await pruneStale(db, later)).toMatchObject({ sampleCrews: 1 });
    expect((await db.select({ id: s.crews.id }).from(s.crews)).map((c) => c.id)).toEqual([real.crewId]);
  });
});
