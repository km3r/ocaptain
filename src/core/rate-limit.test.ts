import { beforeEach, describe, expect, it } from "vitest";
import { createDb, type Db } from "@/db/client";
import { migrateDb } from "@/db/migrate";
import * as s from "@/db/schema";
import { hit, rateKey, RATE_RULES, tooMany, windowStart } from "./rate-limit";

let db: Db;
beforeEach(async () => {
  db = createDb(":memory:");
  await migrateDb(db);
});

const at = (iso: string) => new Date(iso);

describe("hit", () => {
  it("allows up to max per window, then refuses with the time left", async () => {
    const { max } = RATE_RULES.signInEmail;
    const now = at("2026-12-03T10:01:00Z");
    for (let i = 1; i <= max; i++)
      expect(await hit(db, "signInEmail", "maya@example.com", now)).toMatchObject({ ok: true, count: i });
    const r = await hit(db, "signInEmail", "maya@example.com", now);
    expect(r).toMatchObject({ ok: false, count: max + 1 });
    // 15-minute windows: 10:00–10:15, so 14 minutes left.
    expect(r.retryAfter).toBe(14 * 60);
    expect(tooMany(r.retryAfter)).toBe("Too many tries. Try again in 14 minutes.");
  });

  it("starts over in the next window", async () => {
    for (let i = 0; i < 30; i++) await hit(db, "signInEmail", "x@example.com", at("2026-12-03T10:01:00Z"));
    expect(await hit(db, "signInEmail", "x@example.com", at("2026-12-03T10:16:00Z"))).toMatchObject({
      ok: true,
      count: 1,
    });
  });

  it("keeps rules and subjects apart, case-insensitively for subjects", async () => {
    const now = at("2026-12-03T10:00:00Z");
    await hit(db, "signInEmail", "Maya@Example.com", now);
    expect((await hit(db, "signInEmail", "maya@example.com", now)).count).toBe(2);
    expect((await hit(db, "signInIp", "maya@example.com", now)).count).toBe(1);
    expect((await hit(db, "signInEmail", "jordan@example.com", now)).count).toBe(1);
  });

  it("stores hashed keys only, and prunes day-old rows", async () => {
    await hit(db, "signInEmail", "old@example.com", at("2026-12-01T10:00:00Z"));
    await hit(db, "signInEmail", "maya@example.com", at("2026-12-03T10:00:00Z"));
    const rows = await db.select().from(s.appRateLimits);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.key).toBe(rateKey("signInEmail", "maya@example.com"));
    expect(JSON.stringify(rows)).not.toContain("maya");
  });
});

describe("windowStart", () => {
  it("aligns to the window", () => {
    expect(windowStart(125_000, 60_000)).toBe(120_000);
  });
});
