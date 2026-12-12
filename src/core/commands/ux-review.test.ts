/** Command changes behind the 2026-12-05 UX and security reviews (docs/reviews/2026-12-05-*.md). */
import { beforeEach, describe, expect, it } from "vitest";
import * as s from "@/db/schema";
import { getCrew, updateCrew } from "./crew";
import { createEvent, getEvent } from "./events";
import { execute } from "./execute";
import { listActivity } from "./feed";
import { getCharge, getMoneySummary, markPaid } from "./money";
import { getPerson } from "./people";
import { addMe } from "./captains";
import { LINK_SCOPES } from "./core";
import { createSeries } from "./series";
import { getPlayerView, setMyRsvp } from "./players";
import { getRsvpLinkView } from "./rsvp-links";
import { setRsvps } from "./rsvps";
import { MAYA_USER, setup } from "./testing";
import { undo } from "./undo";

let t: Awaited<ReturnType<typeof setup>>;
beforeEach(async () => {
  t = await setup();
});

describe("get_person history (#4)", () => {
  it("lists recent and upcoming games with the answer, and what they owe", async () => {
    const ben = await t.ok(t.ctx(), getPerson, { person: "Ben" });
    expect(ben.owes.totalCents).toBe(9_000);
    expect(ben.owes.charges).toEqual([
      expect.objectContaining({
        title: expect.stringContaining("Season fee"),
        owner: expect.objectContaining({ kind: "series" }),
      }),
    ]);
    const jordan = await t.ok(t.ctx(), getPerson, { person: "Jordan" });
    expect(jordan.owes.totalCents).toBe(0);
    expect(jordan.recentGames).toContainEqual(
      expect.objectContaining({ eventId: t.seeded.pickupId, title: "Saturday 4s", status: "in", upcoming: true }),
    );
    // The same numbers as Money's "who owes".
    const summary = await t.ok(t.ctx(), getMoneySummary, {});
    expect(summary.byPerson.find((p) => p.name === "Ben")?.owesCents).toBe(ben.owes.totalCents);
  });
});

describe("coverage flex names (#6)", () => {
  const middle = async () =>
    (await t.ok(t.ctx(), getEvent, { eventId: t.seeded.thursdayId })).coverage?.positions.find(
      (p) => p.position === "MB",
    );

  it("a spare outside who lists middle covers it: a warning, not short", async () => {
    await t.db.update(s.series).set({ allowTypewriter: false });
    await t.db.delete(s.lineups); // Plan A would cover it outright.
    expect(await middle()).toMatchObject({ have: 1, filled: 2, short: false, flexOnly: true, flex: ["Diego"] });
  });

  it("names in players who list a short position as a later choice", async () => {
    await t.shortAMiddle();
    expect(await middle()).toMatchObject({ short: true, flexOnly: false, flex: ["Diego"] });
  });
});

describe("clearer create errors (#8, #9)", () => {
  it("says which fields a one-off event is missing", async () => {
    const e = await t.err(t.ctx(), createEvent, { title: "Beach day", date: "2026-12-20", time: "10:00" });
    expect(e.code).toBe("invalid_input");
    expect(e.message).toBe("A one-off event needs a kind and a format, or pick a series for it.");
    expect(e.message).not.toMatch(/seriesId/);
  });

  it("names the person a new series lists twice", async () => {
    const e = await t.err(t.ctx(), createSeries, {
      kind: "league",
      name: "Spring 6s",
      format: "6s_5-1",
      roster: [
        { person: "Diego", role: "regular" },
        { person: "Diego", role: "sub" },
      ],
    });
    expect(e.message).toMatch(/lists Diego twice/);
  });
});

describe("mark paid keeps the row in place (#13)", () => {
  it("orders shares by name, paid or not, and says who marked them", async () => {
    const summary = await t.ok(t.ctx(), getMoneySummary, {});
    const fee = summary.open.find((c) => c.label === "Season fee");
    if (!fee) throw new Error("no season fee");
    const names = fee.shares.map((s) => s.name);
    expect(names).toEqual([...names].sort((a, z) => a.localeCompare(z)));

    const ben = fee.shares.find((s) => s.name === "Ben");
    const preview = await execute(t.ctx(), markPaid, { chargeId: fee.id, people: [{ person: "Ben", method: "Cash" }] });
    if (!preview.ok || preview.status !== "preview") throw new Error("expected a preview");
    await execute(
      t.ctx(),
      markPaid,
      { chargeId: fee.id, people: [{ person: "Ben", method: "Cash" }] },
      { confirmToken: preview.confirmToken },
    );
    const after = await t.ok(t.ctx(), getCharge, { chargeId: fee.id });
    expect(after.shares.map((s) => s.name)).toEqual(names);
    expect(after.shares.find((s) => s.personId === ben?.personId)).toMatchObject({ paid: true, markedBy: "Maya" });
  });
});

describe("update_crew time zone (#17)", () => {
  it("changes the zone, keeps events at the same moment, and undoes", async () => {
    const before = await t.ok(t.ctx(), getEvent, { eventId: t.seeded.thursdayId });
    expect((await t.err(t.ctx(), updateCrew, { timezone: "Mars/Olympus" })).code).toBe("invalid_input");

    await t.ok(t.ctx(), updateCrew, { timezone: "America/New_York" });
    const crew = await t.ok(t.ctx(), getCrew, {});
    expect(crew.timezone).toBe("America/New_York");
    const after = await t.ok(t.ctx(), getEvent, { eventId: t.seeded.thursdayId });
    expect(after.startsAt).toBe(before.startsAt);
    expect(after.localTime).not.toBe(before.localTime);

    const [entry] = (await t.ok(t.ctx(), listActivity, {})).entries;
    await t.ok(t.ctx(), undo, { activityId: entry?.id ?? "" });
    expect((await t.ok(t.ctx(), getCrew, {})).timezone).toBe("America/Chicago");
  });
});

describe("security P3s (#6, #10)", () => {
  it("marking an existing person as yourself needs admin; your answers there name your account", async () => {
    const e = await t.err(t.agent(["read", "schedule"]), addMe, { person: "Jordan" });
    expect(e.code).toBe("forbidden");

    await t.ok(t.ctx(), addMe, { person: "Jordan" });
    // Maya, signed in at /me as "Jordan", answers: activity says so.
    const me = t.player(t.seeded.people.jordan, {
      actor: { kind: "player", personId: t.seeded.people.jordan, viaUserId: MAYA_USER },
    });
    await t.ok(me, setMyRsvp, { eventId: t.seeded.pickupId, status: "maybe" });
    expect((await t.ok(t.ctx(), listActivity, {})).entries[0]?.actor).toBe("Jordan (signed in as Maya)");
    // On the player link itself, still the link.
    await t.ok(t.player(t.seeded.people.jordan), setMyRsvp, { eventId: t.seeded.pickupId, status: "in" });
    expect((await t.ok(t.ctx(), listActivity, {})).entries[0]?.actor).toBe("Jordan (player link)");
  });

  it("a shared link never shows the picked person's RSVP notes; their player link does", async () => {
    await t.ok(t.ctx(), setRsvps, {
      eventId: t.seeded.pickupId,
      rsvps: [{ person: "Jordan", status: "in", note: "knee is sore" }],
    });
    const link = t.ctx({
      actor: { kind: "link", link: { kind: "event", id: t.seeded.pickupId } },
      scopes: LINK_SCOPES,
    });
    const v = await t.ok(link, getRsvpLinkView, { person: t.seeded.people.jordan });
    expect(v.events.map((e) => e.myNote)).toEqual([null]);
    expect(JSON.stringify(v)).not.toContain("knee");
    const own = await t.ok(t.player(t.seeded.people.jordan), getPlayerView, {});
    expect(own.events.find((e) => e.id === t.seeded.pickupId)?.myNote).toBe("knee is sore");
  });
});
