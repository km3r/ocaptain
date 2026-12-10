import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { createDb } from "@/db/client";
import { migrateDb } from "@/db/migrate";
import * as s from "@/db/schema";
import {
  accountPersonIn,
  claimFromSharedLink,
  claimPlayerLink,
  createCrew,
  crewHolding,
  crewLabels,
  isTimeZone,
  labelCrews,
  listMemberships,
  listMyPlayers,
  sharedLinkAccount,
  sharedLinkOpensAs,
  unlinkMyAccount,
} from "./account";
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

describe("crews that share a name", () => {
  it("labels a repeated name with whose crew it is, then a number if that repeats too", () => {
    const labels = crewLabels([
      { crewId: "a", name: "Thursday Crew", ownerName: "Kyle", mine: true },
      { crewId: "b", name: "thursday crew ", ownerName: "Alex Liou" },
      { crewId: "c", name: "Sand Squad", ownerName: "Alex Liou" },
      { crewId: "d", name: "Beach", ownerName: "Sam" },
      { crewId: "e", name: "Beach", ownerName: "Sam" },
      { crewId: "f", name: "Gym", ownerName: null },
      { crewId: "g", name: "Gym", ownerName: null },
    ]);
    expect(Object.fromEntries(labels)).toEqual({
      a: "Thursday Crew (yours)",
      b: "thursday crew  (Alex Liou’s)",
      c: "Sand Squad",
      d: "Beach (Sam’s) · 1",
      e: "Beach (Sam’s) · 2",
      f: "Gym · 1",
      g: "Gym · 2",
    });
  });

  it("lists a co-captain's crews in a fixed order, labelled, and finds which one holds a record", async () => {
    const db = createDb(":memory:");
    await migrateDb(db);
    await db.insert(s.user).values([
      { id: "kyle", name: "Kyle", email: "kyle@example.test" },
      { id: "alex", name: "Alex Liou", email: "alex@example.test" },
      { id: "sam", name: "Sam", email: "sam@example.test" },
    ]);
    const kyles = await createCrew(db, "kyle", { name: "Thursday Crew", timezone: "America/Chicago" });
    const alexs = await createCrew(db, "alex", { name: "Thursday Crew", timezone: "America/Chicago" });
    const sams = await createCrew(db, "sam", { name: "Thursday Crew", timezone: "America/Chicago" });
    // Alex makes Kyle a co-captain (not the reverse).
    await db.insert(s.crewMembers).values({ crewId: alexs.crewId, userId: "kyle", role: "organizer" });

    const kyle = await listMemberships(db, "kyle");
    expect(kyle.map((m) => [m.crewId, m.label, m.ownerName, m.role])).toEqual([
      [kyles.crewId, "Thursday Crew (yours)", "Kyle", "owner"],
      [alexs.crewId, "Thursday Crew (Alex Liou’s)", "Alex Liou", "organizer"],
    ]);
    expect(await listMemberships(db, "kyle")).toEqual(kyle);
    // Alex only has his own: no need to say whose.
    expect((await listMemberships(db, "alex")).map((m) => m.label)).toEqual(["Thursday Crew"]);

    const [event] = await db
      .insert(s.events)
      .values({ crewId: alexs.crewId, kind: "league", title: "Week 1", format: "6s_rec", startsAt: new Date() })
      .returning();
    const [samsEvent] = await db
      .insert(s.events)
      .values({ crewId: sams.crewId, kind: "league", title: "Week 1", format: "6s_rec", startsAt: new Date() })
      .returning();
    expect(await crewHolding(db, "kyle", { event: event?.id ?? "" })).toBe(alexs.crewId);
    expect(await crewHolding(db, "alex", { event: event?.id ?? "" })).toBe(alexs.crewId);
    // Never a crew they don't organize, and nothing for unknown ids.
    expect(await crewHolding(db, "kyle", { event: samsEvent?.id ?? "" })).toBeNull();
    expect(await crewHolding(db, "kyle", { person: "nobody" })).toBeNull();

    expect(Object.fromEntries(await labelCrews(db, "kyle", [{ crewId: sams.crewId, name: "Thursday Crew" }]))).toEqual({
      [sams.crewId]: "Thursday Crew",
    });
    expect(
      Object.fromEntries(
        await labelCrews(db, "kyle", [
          { crewId: kyles.crewId, name: "Thursday Crew" },
          { crewId: sams.crewId, name: "Thursday Crew" },
        ]),
      ),
    ).toEqual({ [kyles.crewId]: "Thursday Crew (yours)", [sams.crewId]: "Thursday Crew (Sam’s)" });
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
    // The account is named, so a captain who claimed someone's link shows as one (review 2026-12-10 #2).
    expect(entry).toMatchObject({ actorKind: "player", actorPersonId: t.seeded.people.jordan, actorUserId: "u-jo" });
  });

  it("keeps a name picked on a shared link on an account; undone by taking it off (ADR 0024)", async () => {
    const crewId = t.seeded.crewId;
    const jordan = t.seeded.people.jordan;
    expect(await sharedLinkAccount(t.db, null, crewId, jordan)).toBe("sign_in");
    expect(await sharedLinkAccount(t.db, "u-jo", crewId, jordan)).toBe("claim");

    const mine = await claimFromSharedLink(t.db, "u-jo", crewId, jordan, NOW);
    expect(mine).toMatchObject({ personId: jordan, crewName: "Thursday Crew" });
    expect(await listMyPlayers(t.db, "u-jo")).toEqual([mine]);
    expect(await accountPersonIn(t.db, "u-jo", crewId)).toEqual({ id: jordan, name: "Jordan", archived: false });
    expect(await sharedLinkAccount(t.db, "u-jo", crewId, jordan)).toBe("yours");
    // Someone else's now, and one person per account in a crew.
    expect(await sharedLinkAccount(t.db, "u-other", crewId, jordan)).toBeNull();
    expect(await sharedLinkAccount(t.db, null, crewId, jordan)).toBeNull();
    expect(await sharedLinkAccount(t.db, "u-jo", crewId, t.seeded.people.priya)).toBeNull();
    await expect(claimFromSharedLink(t.db, "u-other", crewId, jordan, NOW)).rejects.toThrow(/another account/);
    await expect(claimFromSharedLink(t.db, "u-jo", crewId, t.seeded.people.priya, NOW)).rejects.toThrow(
      /already Jordan/,
    );
    const [entry] = await t.db.select().from(s.activity).where(eq(s.activity.command, "claim_from_shared_link"));
    expect(entry).toMatchObject({ actorKind: "player", actorPersonId: jordan, actorUserId: "u-jo" });

    // A mistake comes undone the way any claim does.
    await unlinkMyAccount(t.db, "u-jo", jordan, NOW);
    expect(await sharedLinkAccount(t.db, "u-other", crewId, jordan)).toBe("claim");
  });

  it("opens a shared link as the picked name, unless that's another account's person and this one is on the list", async () => {
    const crewId = t.seeded.crewId;
    const { jordan, priya } = t.seeded.people;
    expect(await sharedLinkOpensAs(t.db, null, crewId, null)).toBeNull();
    expect(await sharedLinkOpensAs(t.db, null, crewId, priya)).toBe(priya);
    await claimFromSharedLink(t.db, "u-jo", crewId, jordan, NOW);
    // Signed in and on the list: their own person when nothing's picked, or when the pick is someone else's account.
    expect(await sharedLinkOpensAs(t.db, "u-jo", crewId, null)).toBe(jordan);
    expect(await sharedLinkOpensAs(t.db, "u-jo", crewId, priya)).toBe(priya); // an unlinked pick: answering for them
    await claimFromSharedLink(t.db, "u-other", crewId, priya, NOW);
    expect(await sharedLinkOpensAs(t.db, "u-jo", crewId, priya)).toBe(jordan);
    // Not on the list: the pick stands.
    expect(await sharedLinkOpensAs(t.db, "u-new", crewId, priya)).toBe(priya);
  });

  it("can't keep an archived person or one from another crew from a shared link", async () => {
    await t.db.update(s.people).set({ archivedAt: NOW }).where(eq(s.people.id, t.seeded.people.jordan));
    await expect(claimFromSharedLink(t.db, "u-jo", t.seeded.crewId, t.seeded.people.jordan, NOW)).rejects.toThrow(
      /isn't in the crew/,
    );
    await expect(claimFromSharedLink(t.db, "u-jo", "another-crew", t.seeded.people.priya, NOW)).rejects.toThrow(
      /isn't in the crew/,
    );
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
