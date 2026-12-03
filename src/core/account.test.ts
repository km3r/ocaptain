import { describe, expect, it } from "vitest";
import { createDb } from "@/db/client";
import { migrateDb } from "@/db/migrate";
import * as s from "@/db/schema";
import { createCrew, isTimeZone, listMemberships } from "./account";

describe("account", () => {
  it("starts a crew owned by its creator and lists memberships", async () => {
    const db = createDb(":memory:");
    await migrateDb(db);
    await db.insert(s.user).values({ id: "u1", name: "Maya", email: "maya@example.test" });
    const m = await createCrew(db, "u1", { name: "  Thursday Crew ", timezone: "America/Chicago" });
    expect(m).toMatchObject({ name: "Thursday Crew", role: "owner" });
    expect(await listMemberships(db, "u1")).toEqual([m]);
    expect(await listMemberships(db, "someone-else")).toEqual([]);
  });

  it("validates the time zone", async () => {
    expect(isTimeZone("Europe/Berlin")).toBe(true);
    expect(isTimeZone("Mars/Olympus")).toBe(false);
    const db = createDb(":memory:");
    await migrateDb(db);
    await expect(createCrew(db, "u1", { name: "x", timezone: "Mars/Olympus" })).rejects.toThrow(/time zone/);
  });
});
