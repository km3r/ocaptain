import { beforeEach, describe, expect, it } from "vitest";
import { createDb, type Db } from "@/db/client";
import { migrateDb } from "@/db/migrate";
import * as s from "@/db/schema";
import { pruneStale } from "./maintenance";

let db: Db;
const now = new Date("2026-12-03T12:00:00Z");
const daysAgo = (n: number) => new Date(now.getTime() - n * 86_400_000);

beforeEach(async () => {
  db = createDb(":memory:");
  await migrateDb(db);
  await db.insert(s.user).values({ id: "u1", name: "Maya", email: "maya@example.test" });
});

const client = (clientId: string, createdAt: Date) =>
  db
    .insert(s.oauthClient)
    .values({ id: clientId, clientId, createdAt, redirectUris: "[]" } as typeof s.oauthClient.$inferInsert);

describe("pruneStale", () => {
  it("removes week-old clients nobody approved, and keeps the rest", async () => {
    await client("abandoned", daysAgo(10));
    await client("fresh", daysAgo(1));
    await client("approved", daysAgo(30));
    await db.insert(s.oauthConsent).values({ id: "c1", clientId: "approved", userId: "u1", scopes: "read" });

    const r = await pruneStale(db, now);
    expect(r.oauthClients).toBe(1);
    const left = (await db.select({ id: s.oauthClient.clientId }).from(s.oauthClient)).map((c) => c.id).sort();
    expect(left).toEqual(["approved", "fresh"]);
  });

  it("removes expired sessions and verification rows", async () => {
    await db.insert(s.session).values([
      { id: "old", token: "t1", userId: "u1", expiresAt: daysAgo(1) },
      { id: "live", token: "t2", userId: "u1", expiresAt: daysAgo(-5) },
    ]);
    await db.insert(s.verification).values([
      { id: "v1", identifier: "reset", value: "x", expiresAt: daysAgo(1) },
      { id: "v2", identifier: "reset", value: "y", expiresAt: daysAgo(-1) },
    ]);
    expect(await pruneStale(db, now)).toEqual({
      oauthClients: 0,
      sessions: 1,
      verifications: 1,
      pushDeliveries: 0,
      sampleCrews: 0,
      dismissals: 0,
    });
    expect((await db.select().from(s.session)).map((x) => x.id)).toEqual(["live"]);
  });

  it("removes dismissed reminders a month after their game, and keeps recent ones", async () => {
    await db.insert(s.crews).values({ id: "crew", name: "Thursday crew", timezone: "America/Chicago" });
    const game = (id: string, startsAt: Date) => ({
      id,
      crewId: "crew",
      kind: "pickup" as const,
      title: id,
      format: "4s" as const,
      startsAt,
    });
    await db.insert(s.events).values([game("old", daysAgo(40)), game("recent", daysAgo(1))]);
    await db.insert(s.attentionDismissals).values([
      { crewId: "crew", eventId: "old", kind: "recap_ready", eventStartsAt: daysAgo(40), dismissedAt: daysAgo(39) },
      { crewId: "crew", eventId: "recent", kind: "game_soon", eventStartsAt: daysAgo(1), dismissedAt: daysAgo(2) },
    ]);
    expect(await pruneStale(db, now)).toMatchObject({ dismissals: 1 });
    expect((await db.select().from(s.attentionDismissals)).map((d) => d.eventId)).toEqual(["recent"]);
  });
});
