import { and, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import * as s from "@/db/schema";
import { execute } from "./execute";
import { mergePeople, type MergePreview } from "./merge";
import { getPerson } from "./people";
import { setRsvps } from "./rsvps";
import { MAYA_USER, NOW, setup } from "./testing";
import { undo } from "./undo";
import type { CommandContext } from "./core";

let t: Awaited<ReturnType<typeof setup>>;
let sam: string;
let dup: string;
beforeEach(async () => {
  t = await setup();
  sam = t.seeded.people.sam;
  const [row] = await t.db.insert(s.people).values({ crewId: t.seeded.crewId, name: "Sam R" }).returning();
  if (!row) throw new Error("no person");
  dup = row.id;
});

const at = (h: number) => new Date(NOW.getTime() + h * 3_600_000);

async function preview(c: CommandContext, input = { keep: sam, duplicate: dup }) {
  const r = await execute(c, mergePeople, input);
  if (!r.ok) throw new Error(`${r.error.code}: ${r.error.message}`);
  if (r.status !== "preview") throw new Error("expected a preview");
  return { ...r, changes: r.changes as MergePreview };
}

async function merge(c: CommandContext = t.ctx(), input = { keep: sam, duplicate: dup }) {
  const p = await preview(c, input);
  return t.ok(c, mergePeople, input, { confirmToken: p.confirmToken });
}

const rowsOf = async <T extends { personId: string }>(rows: Promise<T[]>, id: string) =>
  (await rows).filter((r) => r.personId === id);

describe("merge_people", () => {
  it("previews every change and says it can't be undone, without writing", async () => {
    await t.db
      .update(s.rsvps)
      .set({ updatedAt: at(-1) })
      .where(eq(s.rsvps.personId, sam));
    await t.db
      .insert(s.rsvps)
      .values({ eventId: t.seeded.pickupId, personId: dup, status: "in", setBy: "player", updatedAt: at(1) });
    const p = await preview(t.ctx());
    expect(p.summary).toMatch(/Merge Sam R into Sam.*can’t be undone/);
    expect(p.changes.undoable).toBe(false);
    expect(p.changes.rsvps.replace).toEqual([t.seeded.pickupId]);
    expect(p.changes.lines.at(-1)).toBe("Sam R is then removed. A merge can’t be undone.");
    expect(await t.db.query.people.findFirst({ where: eq(s.people.id, dup) })).toBeDefined();
  });

  it("moves RSVPs, keeping the later answer where both answered", async () => {
    const [week5] = await t.db
      .select()
      .from(s.events)
      .where(and(eq(s.events.crewId, t.seeded.crewId), eq(s.events.title, "Week 5 vs Ace Ventura")));
    if (!week5) throw new Error("no week 5");
    // Sam: Thursday "in" (later than Sam R's), Saturday "invited" (earlier than Sam R's).
    await t.db
      .update(s.rsvps)
      .set({ updatedAt: at(2) })
      .where(eq(s.rsvps.personId, sam));
    await t.db
      .update(s.rsvps)
      .set({ updatedAt: at(-5) })
      .where(and(eq(s.rsvps.personId, sam), eq(s.rsvps.eventId, t.seeded.pickupId)));
    await t.db.insert(s.rsvps).values([
      { eventId: t.seeded.thursdayId, personId: dup, status: "out", setBy: "player", updatedAt: at(1) },
      {
        eventId: t.seeded.pickupId,
        personId: dup,
        status: "in",
        setBy: "player",
        note: "bringing a ball",
        updatedAt: at(1),
      },
      { eventId: week5.id, personId: dup, status: "maybe", setBy: "player", updatedAt: at(1) },
    ]);
    const thuVersion = (await t.db.query.events.findFirst({ where: eq(s.events.id, t.seeded.thursdayId) }))?.version;

    await merge();

    const mine = await rowsOf(t.db.select().from(s.rsvps), sam);
    const by = (e: string) => mine.find((r) => r.eventId === e);
    expect(by(t.seeded.thursdayId)?.status).toBe("in");
    expect(by(t.seeded.pickupId)).toMatchObject({ status: "in", note: "bringing a ball", setBy: "player" });
    expect(by(week5.id)?.status).toBe("maybe");
    expect(await rowsOf(t.db.select().from(s.rsvps), dup)).toEqual([]);
    const thu = await t.db.query.events.findFirst({ where: eq(s.events.id, t.seeded.thursdayId) });
    expect(thu?.version).toBe((thuVersion ?? 0) + 1);
  });

  it("moves series rosters: once per series, as a regular if either was", async () => {
    const league = (await t.db.query.series.findFirst({ where: eq(s.series.kind, "league") }))?.id ?? "";
    const snow = (await t.db.query.series.findFirst({ where: eq(s.series.kind, "tournament") }))?.id ?? "";
    await t.db.update(s.seriesRoster).set({ role: "sub" }).where(eq(s.seriesRoster.personId, sam));
    await t.db.insert(s.seriesRoster).values([
      { seriesId: league, personId: dup, role: "regular" },
      { seriesId: snow, personId: dup, role: "sub" },
    ]);
    await merge();
    const mine = await rowsOf(t.db.select().from(s.seriesRoster), sam);
    expect(mine.map((r) => [r.seriesId, r.role]).sort()).toEqual(
      [
        [league, "regular"],
        [snow, "sub"],
      ].sort(),
    );
    expect(await rowsOf(t.db.select().from(s.seriesRoster), dup)).toEqual([]);
  });

  it("moves lineup spots, and leaves one empty where the kept person is already in that lineup", async () => {
    const plans = await t.db.query.lineups.findMany({ where: eq(s.lineups.eventId, t.seeded.thursdayId) });
    const planC = plans.find((l) => l.name.startsWith("Plan C"));
    if (!planC) throw new Error("no plan C");
    const [planD] = await t.db.insert(s.lineups).values({ eventId: t.seeded.thursdayId, name: "Plan D" }).returning();
    const league = (await t.db.query.series.findFirst({ where: eq(s.series.kind, "league") }))?.id ?? "";
    const [template] = await t.db.insert(s.lineups).values({ seriesId: league, name: "League 5-1" }).returning();
    if (!planD || !template) throw new Error("no lineup");
    await t.db.insert(s.lineupSlots).values([
      { lineupId: planC.id, slotKey: "MB2", personId: dup }, // Sam is MB1 here
      { lineupId: planD.id, slotKey: "MB1", personId: dup },
      { lineupId: template.id, slotKey: "MB1", personId: dup },
    ]);
    const p = await preview(t.ctx());
    expect(p.changes.lines).toContain(
      "Plan C · single middle (Week 4 vs Net Results): Sam is already in it, so Sam R’s MB2 spot is left empty.",
    );
    await merge();
    const slots = await t.db.select().from(s.lineupSlots);
    expect(slots.filter((x) => x.personId === dup)).toEqual([]);
    expect(slots.find((x) => x.lineupId === planC.id && x.slotKey === "MB2")).toBeUndefined();
    expect(slots.find((x) => x.lineupId === planD.id && x.slotKey === "MB1")?.personId).toBe(sam);
    expect(slots.find((x) => x.lineupId === template.id && x.slotKey === "MB1")?.personId).toBe(sam);
    const after = await t.db.query.lineups.findFirst({ where: eq(s.lineups.id, planD.id) });
    expect(after?.version).toBe(planD.version + 1);
  });

  it("moves charge shares as they are, combines two shares of one charge, and keeps every total", async () => {
    const entry = await t.db.query.charges.findFirst({ where: eq(s.charges.label, "Entry fee") });
    if (!entry) throw new Error("no entry fee");
    const [extra] = await t.db
      .insert(s.charges)
      .values({
        crewId: t.seeded.crewId,
        eventId: t.seeded.thursdayId,
        label: "Ref fee",
        splitKind: "even",
        splitOver: "attendees",
        totalCents: 2_400,
        collectorPersonId: dup,
        status: "final",
        finalizedAt: NOW,
      })
      .returning();
    if (!extra) throw new Error("no charge");
    await t.db.insert(s.chargeShares).values([
      { chargeId: entry.id, personId: dup, amountCents: 500, paidAt: NOW, method: "Venmo", markedBy: MAYA_USER },
      { chargeId: extra.id, personId: sam, amountCents: 1_200 },
      { chargeId: extra.id, personId: dup, amountCents: 1_200, claimedAt: NOW },
    ]);
    const sum = async (chargeId: string) =>
      (await t.db.select().from(s.chargeShares).where(eq(s.chargeShares.chargeId, chargeId))).reduce(
        (n, x) => n + x.amountCents,
        0,
      );
    const before = { entry: await sum(entry.id), extra: await sum(extra.id) };

    const p = await preview(t.ctx());
    expect(p.changes.lines).toContain(
      "Ref fee (Week 4 vs Net Results): they had two shares, now one line of $24 ($12 + $12), unpaid. Re-split it after if Sam should pay once.",
    );
    await merge();

    const shares = await t.db.select().from(s.chargeShares);
    expect(shares.filter((x) => x.personId === dup)).toEqual([]);
    expect(shares.find((x) => x.chargeId === entry.id && x.personId === sam)).toMatchObject({
      amountCents: 500,
      paidAt: NOW,
      method: "Venmo",
      markedBy: MAYA_USER,
    });
    expect(shares.find((x) => x.chargeId === extra.id && x.personId === sam)).toMatchObject({
      amountCents: 2_400,
      paidAt: null,
      claimedAt: NOW,
    });
    expect({ entry: await sum(entry.id), extra: await sum(extra.id) }).toEqual(before);
    const charge = await t.db.query.charges.findFirst({ where: eq(s.charges.id, extra.id) });
    expect(charge).toMatchObject({ collectorPersonId: sam, version: extra.version + 1 });
  });

  it("refuses a charge where only one of the two shares is paid, and changes nothing", async () => {
    const fee = await t.db.query.charges.findFirst({ where: eq(s.charges.label, "Season fee") });
    if (!fee) throw new Error("no season fee");
    await t.db.insert(s.chargeShares).values({ chargeId: fee.id, personId: dup, amountCents: 9_000 });
    const e = await t.err(t.ctx(), mergePeople, { keep: sam, duplicate: dup });
    expect(e.code).toBe("rejected");
    expect(e.message).toMatch(/both have a share of Season fee \(Coed 6s Winter\), and only one of them is paid/);
    expect(e.hint).toMatch(/resplit_charge/);
  });

  it("moves the account, private link, calendar feed, devices, queued notices, activity and invites", async () => {
    await t.db.insert(s.user).values({ id: "user-samr", name: "Sam Rivera", email: "samr@example.test" });
    await t.db
      .update(s.people)
      .set({ userId: "user-samr", playerToken: "dup-link-nonce-000000", calendarToken: "dup-feed-nonce-0000000" })
      .where(eq(s.people.id, dup));
    await t.db
      .update(s.people)
      .set({ playerToken: null, calendarToken: "sam-feed-nonce-0000000" })
      .where(eq(s.people.id, sam));
    await t.db.insert(s.pushSubscriptions).values({
      crewId: t.seeded.crewId,
      personId: dup,
      endpoint: "https://push.example/dup",
      p256dh: "k",
      auth: "a",
      via: "link",
    });
    await t.db.insert(s.pushDeliveries).values({
      crewId: t.seeded.crewId,
      personId: dup,
      eventId: t.seeded.thursdayId,
      kind: "game_reminder",
      dedupeKey: `game_reminder:${t.seeded.thursdayId}:${dup}`,
      title: "Tomorrow",
      body: "Game",
    });
    const [said] = await t.db
      .insert(s.activity)
      .values({
        crewId: t.seeded.crewId,
        actorKind: "player",
        actorPersonId: dup,
        command: "set_my_rsvp",
        input: {},
        summary: "Sam R said in",
      })
      .returning();
    const [invite] = await t.db
      .insert(s.crewPlayerInvites)
      .values({
        crewId: t.seeded.crewId,
        userId: MAYA_USER,
        personId: dup,
        expiresAt: at(48),
      })
      .returning();

    const p = await preview(t.ctx());
    expect(p.changes.lines).toEqual(
      expect.arrayContaining([
        "Sam R’s account is linked to Sam instead.",
        "Sam R’s private link keeps working, as Sam’s.",
        "Sam R’s calendar feed stops updating; Sam’s stays.",
        "Notifications on 1 device go to Sam.",
      ]),
    );
    const r = await merge();
    expect(r.person).toMatchObject({ id: sam, hasAccount: true, hasPlayerLink: true });

    const kept = await t.db.query.people.findFirst({ where: eq(s.people.id, sam) });
    expect(kept).toMatchObject({
      userId: "user-samr",
      playerToken: "dup-link-nonce-000000",
      calendarToken: "sam-feed-nonce-0000000",
    });
    expect((await t.db.select().from(s.pushSubscriptions)).map((x) => x.personId)).toEqual([sam]);
    expect((await t.db.select().from(s.pushDeliveries)).map((x) => x.personId)).toEqual([sam]);
    expect((await t.db.query.activity.findFirst({ where: eq(s.activity.id, said?.id ?? "") }))?.actorPersonId).toBe(
      sam,
    );
    // Sam now has an account, so the invite no longer names anyone on the list.
    expect(
      (await t.db.query.crewPlayerInvites.findFirst({ where: eq(s.crewPlayerInvites.id, invite?.id ?? "") }))?.personId,
    ).toBeNull();
  });

  it("refuses two people linked to different accounts", async () => {
    await t.db.insert(s.user).values({ id: "user-samr", name: "Sam Rivera", email: "samr@example.test" });
    await t.db.update(s.people).set({ userId: "user-samr" }).where(eq(s.people.id, dup));
    await t.db.update(s.people).set({ userId: MAYA_USER }).where(eq(s.people.id, sam));
    const e = await t.err(t.ctx(), mergePeople, { keep: sam, duplicate: dup });
    expect(e).toMatchObject({ code: "rejected" });
    expect(e.hint).toMatch(/unlink_account/);
  });

  it("keeps the kept person's details and fills blanks, without naming the lineup category", async () => {
    await t.db
      .update(s.people)
      .set({ nickname: "Sammy", phone: "555-0199", positions: ["OH"], lineupCategory: "M" })
      .where(eq(s.people.id, dup));
    const p = await preview(t.ctx());
    expect(p.changes.lines).toContain("Fills in Sam’s nickname, phone from Sam R.");
    expect(JSON.stringify(p)).not.toMatch(/lineupCategory|lineup category|555-0199/);
    await merge();
    const kept = await t.db.query.people.findFirst({ where: eq(s.people.id, sam) });
    expect(kept).toMatchObject({
      name: "Sam",
      nickname: "Sammy",
      phone: "555-0199",
      positions: ["MB"],
      lineupCategory: "M",
    });
  });

  it("takes an archived duplicate (the old workaround), and restores an archived kept person", async () => {
    await t.db.update(s.people).set({ archivedAt: NOW }).where(eq(s.people.id, sam));
    await t.db.update(s.people).set({ archivedAt: null }).where(eq(s.people.id, dup));
    expect((await preview(t.ctx())).changes.links.restores).toBe(true);
    await merge();
    expect((await t.db.query.people.findFirst({ where: eq(s.people.id, sam) }))?.archivedAt).toBeNull();

    const [old] = await t.db
      .insert(s.people)
      .values({ crewId: t.seeded.crewId, name: "Sam (old)", archivedAt: NOW })
      .returning();
    await merge(t.ctx(), { keep: sam, duplicate: old?.id ?? "" });
    expect(await t.db.query.people.findFirst({ where: eq(s.people.id, old?.id ?? "") })).toBeUndefined();
  });

  it("records one activity entry that can't be undone, and removes the duplicate", async () => {
    const before = (await t.activityRows()).length;
    await merge();
    const rows = await t.activityRows();
    expect(rows.length).toBe(before + 1);
    const entry = rows.find((r) => r.command === "merge_people");
    expect(entry).toMatchObject({ summary: "Merged Sam R into Sam (0 RSVPs)", undo: null });
    expect(await t.db.query.people.findFirst({ where: eq(s.people.id, dup) })).toBeUndefined();
    const e = await t.err(t.ctx(), undo, { activityId: entry?.id ?? "" });
    expect(e.message).toMatch(/can't be undone/);
    expect((await t.ok(t.ctx(), getPerson, { person: sam })).name).toBe("Sam");
  });

  it("needs a fresh preview when something changes in between", async () => {
    const p = await preview(t.ctx());
    await t.ok(t.ctx(), setRsvps, { eventId: t.seeded.thursdayId, rsvps: [{ person: dup, status: "in" }] });
    const e = await t.err(t.ctx(), mergePeople, { keep: sam, duplicate: dup }, { confirmToken: p.confirmToken });
    expect(e.code).toBe("confirm_invalid");
  });

  it("refuses merging someone with themselves", async () => {
    expect((await t.err(t.ctx(), mergePeople, { keep: sam, duplicate: "Sam" })).code).toBe("invalid_input");
  });

  it("needs admin, and money too when charge shares move", async () => {
    expect((await t.err(t.agent(["read", "schedule"]), mergePeople, { keep: sam, duplicate: dup })).code).toBe(
      "forbidden",
    );
    await preview(t.agent(["read", "admin"]));
    const fee = await t.db.query.charges.findFirst({ where: eq(s.charges.label, "Entry fee") });
    await t.db.insert(s.chargeShares).values({ chargeId: fee?.id ?? "", personId: dup, amountCents: 100 });
    const e = await t.err(t.agent(["read", "admin"]), mergePeople, { keep: sam, duplicate: dup });
    expect(e).toMatchObject({ code: "forbidden" });
    expect(e.message).toMatch(/"money"/);
  });

  it("stays in its crew: a person from another crew isn't found", async () => {
    const [other] = await t.db.insert(s.crews).values({ name: "Beach 2s", timezone: "America/Chicago" }).returning();
    const [stranger] = await t.db
      .insert(s.people)
      .values({ crewId: other?.id ?? "", name: "Sam" })
      .returning();
    expect((await t.err(t.ctx(), mergePeople, { keep: sam, duplicate: stranger?.id ?? "" })).code).toBe("not_found");
  });
});
