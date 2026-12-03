import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { createDb } from "@/db/client";
import { migrateDb } from "@/db/migrate";
import * as s from "@/db/schema";
import { claimPlayerLink, createCrew, isTimeZone, listMemberships, listMyPlayers, unlinkMyAccount } from "./account";
import { execute, issuePlayerLink } from "./commands";
import { LINK_SECRET, NOW, setup } from "./commands/testing";
import { playerLinkToken, resolvePlayerLink } from "./player-links";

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

describe("crew setup", () => {
  it("can put the captain on the people list, linked to their account", async () => {
    const db = createDb(":memory:");
    await migrateDb(db);
    await db.insert(s.user).values({ id: "u1", name: "Maya Lopez", email: "maya@example.test" });
    const m = await createCrew(db, "u1", { name: "Thursday Crew", timezone: "America/Chicago", addMe: true });
    expect(await listMyPlayers(db, "u1")).toEqual([
      { personId: expect.any(String), name: "Maya Lopez", crewId: m.crewId, crewName: "Thursday Crew" },
    ]);
  });
});

describe("player accounts (ADR 0011)", () => {
  let t: Awaited<ReturnType<typeof setup>>;
  let link: string;
  beforeEach(async () => {
    t = await setup();
    await t.db.insert(s.user).values([
      { id: "u-jo", name: "Jo", email: "jo@example.test" },
      { id: "u-other", name: "Other", email: "other@example.test" },
    ]);
    const preview = await execute(t.ctx(), issuePlayerLink, { person: "Jordan" });
    if (!preview.ok || preview.status !== "preview") throw new Error("no preview");
    await execute(t.ctx(), issuePlayerLink, { person: "Jordan" }, { confirmToken: preview.confirmToken });
    const p = await t.db.query.people.findFirst({ where: eq(s.people.id, t.seeded.people.jordan) });
    link = playerLinkToken(LINK_SECRET, p?.playerToken ?? "");
  });

  it("claims a link into an account, once per person and per crew", async () => {
    const mine = await claimPlayerLink(t.db, "u-jo", LINK_SECRET, link, NOW);
    expect(mine).toMatchObject({ personId: t.seeded.people.jordan, name: "Jordan", crewName: "Thursday Crew" });
    expect(await listMyPlayers(t.db, "u-jo")).toEqual([mine]);
    // Claiming again is fine; another account can't take it.
    expect(await claimPlayerLink(t.db, "u-jo", LINK_SECRET, link, NOW)).toEqual(mine);
    await expect(claimPlayerLink(t.db, "u-other", LINK_SECRET, link, NOW)).rejects.toThrow(/another account/);

    // One person per account in a crew.
    const preview = await execute(t.ctx(), issuePlayerLink, { person: "Priya" });
    if (!preview.ok || preview.status !== "preview") throw new Error("no preview");
    await execute(t.ctx(), issuePlayerLink, { person: "Priya" }, { confirmToken: preview.confirmToken });
    const priya = await t.db.query.people.findFirst({ where: eq(s.people.id, t.seeded.people.priya) });
    const priyaLink = playerLinkToken(LINK_SECRET, priya?.playerToken ?? "");
    await expect(claimPlayerLink(t.db, "u-jo", LINK_SECRET, priyaLink, NOW)).rejects.toThrow(/already Jordan/);

    const [entry] = await t.db.select().from(s.activity).where(eq(s.activity.command, "claim_player_link"));
    expect(entry).toMatchObject({ actorKind: "player", actorPersonId: t.seeded.people.jordan });
  });

  it("refuses dead links, and stops listing archived people", async () => {
    await expect(claimPlayerLink(t.db, "u-jo", LINK_SECRET, "nope.nope", NOW)).rejects.toThrow(/doesn't work/);
    await claimPlayerLink(t.db, "u-jo", LINK_SECRET, link, NOW);
    await t.db.update(s.people).set({ archivedAt: NOW }).where(eq(s.people.id, t.seeded.people.jordan));
    expect(await listMyPlayers(t.db, "u-jo")).toEqual([]);
  });

  it("lets the player take their account off; the link keeps working", async () => {
    await claimPlayerLink(t.db, "u-jo", LINK_SECRET, link, NOW);
    await unlinkMyAccount(t.db, "u-other", t.seeded.people.jordan, NOW); // not theirs: nothing happens
    expect(await listMyPlayers(t.db, "u-jo")).toHaveLength(1);
    await unlinkMyAccount(t.db, "u-jo", t.seeded.people.jordan, NOW);
    expect(await listMyPlayers(t.db, "u-jo")).toEqual([]);
    expect(await resolvePlayerLink(t.db, LINK_SECRET, link)).toMatchObject({ id: t.seeded.people.jordan });
  });

  it("deleting an account leaves the person", async () => {
    await claimPlayerLink(t.db, "u-jo", LINK_SECRET, link, NOW);
    await t.db.delete(s.user).where(eq(s.user.id, "u-jo"));
    const p = await t.db.query.people.findFirst({ where: eq(s.people.id, t.seeded.people.jordan) });
    expect(p).toMatchObject({ name: "Jordan", userId: null });
  });
});
