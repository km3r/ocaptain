import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import * as s from "@/db/schema";
import { resolveRsvpLink, rsvpLinkToken } from "../player-links";
import { execute } from "./execute";
import { cancelEvent, createEvent, getEvent, listEvents, updateEvent } from "./events";
import { draftChatUpdate, getAttention, listActivity } from "./feed";
import { deleteLineup, upsertLineup } from "./lineups";
import { archivePerson, createPerson, getPerson, listPeople, updatePerson } from "./people";
import { addCharge } from "./money";
import { setRsvps } from "./rsvps";
import { getRsvpLink } from "./rsvp-links";
import { archiveSeries, createSeries, getSeries, listSeries, setSeriesRoster } from "./series";
import { LINK_SECRET, NOW, setup } from "./testing";
import { undo } from "./undo";
import { createVenue, listVenues } from "./venues";

let t: Awaited<ReturnType<typeof setup>>;
beforeEach(async () => {
  t = await setup();
});
const thu = () => t.seeded.thursdayId;
const statusOf = async (name: string) =>
  (await t.ok(t.ctx(), getEvent, { eventId: thu() })).rsvps.find((r) => r.name === name)?.status;
/** Id of the newest activity entry. */
const lastActivity = async () => {
  const { entries } = await t.ok(t.ctx(), listActivity, { limit: 1 });
  if (!entries[0]) throw new Error("no activity");
  return entries[0];
};

describe("set_rsvps", () => {
  it("resolves names and nicknames, reports changes, and updates coverage", async () => {
    await t.ok(t.ctx(), createPerson, { name: "Robert Smith", nickname: "Bobby", positions: ["MB"] });
    const r = await t.ok(t.ctx(), setRsvps, {
      eventId: thu(),
      rsvps: [
        { person: "ren", status: "in", note: "late, 7:30" },
        { person: "Bobby", status: "in" },
      ],
    });
    expect(r.changes.map((c) => `${c.name}:${c.from}->${c.to}`)).toEqual(["Ren:maybe->in", "Robert Smith:null->in"]);
    expect(r.event.coverage?.short).toBe(false); // Bobby is a second middle
    expect(r.event.rsvps.find((x) => x.name === "Ren")?.note).toBe("late, 7:30");
    expect(r.event.version).toBe(2);
  });

  it("returns candidates for an ambiguous name and saves nothing", async () => {
    await t.ok(t.ctx(), createPerson, { name: "Alexis" });
    const e = await t.err(t.ctx(), setRsvps, { eventId: thu(), rsvps: [{ person: "Al", status: "in" }] });
    expect(e.code).toBe("ambiguous");
    expect(e.message).toBe(`"Al" could be Alex or Alexis. Nothing was saved.`);
    expect(e.details).toMatchObject({
      unresolved: [{ ref: "Al", candidates: [{ name: "Alex" }, { name: "Alexis" }] }],
    });
  });

  it("keeps an existing note unless told to clear it", async () => {
    await t.ok(t.ctx(), setRsvps, { eventId: thu(), rsvps: [{ person: "Ben", status: "maybe" }] });
    let ev = await t.ok(t.ctx(), getEvent, { eventId: thu() });
    expect(ev.rsvps.find((r) => r.name === "Ben")?.note).toBe("out of town");
    await t.ok(t.ctx(), setRsvps, { eventId: thu(), rsvps: [{ person: "Ben", status: "maybe", note: null }] });
    ev = await t.ok(t.ctx(), getEvent, { eventId: thu() });
    expect(ev.rsvps.find((r) => r.name === "Ben")?.note).toBeNull();
  });

  it("refuses duplicates in one batch and RSVPs on a cancelled event", async () => {
    const dup = await t.err(t.ctx(), setRsvps, {
      eventId: thu(),
      rsvps: [
        { person: "Sam", status: "in" },
        { person: "sam", status: "out" },
      ],
    });
    expect(dup.code).toBe("invalid_input");
    const p = await execute(t.ctx(), cancelEvent, { eventId: thu() });
    if (!p.ok || p.status !== "preview") throw new Error("preview");
    await t.ok(t.ctx(), cancelEvent, { eventId: thu() }, { confirmToken: p.confirmToken });
    expect((await t.err(t.ctx(), setRsvps, { eventId: thu(), rsvps: [{ person: "Sam", status: "in" }] })).code).toBe(
      "rejected",
    );
  });

  it("refuses player links: they answer with set_my_rsvp", async () => {
    const player = t.player(t.seeded.people.ren);
    const r = await t.err(player, setRsvps, { eventId: thu(), rsvps: [{ person: t.seeded.people.ren, status: "in" }] });
    expect(r.code).toBe("forbidden");
  });

  it("undo restores previous statuses, and refuses once they've moved on", async () => {
    await t.ok(t.ctx(), setRsvps, {
      eventId: thu(),
      rsvps: [
        { person: "Diego", status: "out" },
        { person: "Omar", status: "in" },
      ],
    });
    const first = await lastActivity();
    expect(first.undoable).toBe(true);
    await t.ok(t.ctx(), undo, { activityId: first.id });
    expect(await statusOf("Diego")).toBe("in");
    expect(await statusOf("Omar")).toBe("invited");
    expect((await t.err(t.ctx(), undo, { activityId: first.id })).code).toBe("rejected"); // already undone

    await t.ok(t.ctx(), setRsvps, { eventId: thu(), rsvps: [{ person: "Diego", status: "out" }] });
    const second = await lastActivity();
    await t.ok(t.ctx(), setRsvps, { eventId: thu(), rsvps: [{ person: "Diego", status: "maybe" }] });
    expect((await t.err(t.ctx(), undo, { activityId: second.id })).code).toBe("conflict");
  });

  it("undo needs the original command's scope", async () => {
    await t.ok(t.ctx(), setRsvps, { eventId: thu(), rsvps: [{ person: "Diego", status: "out" }] });
    const e = await t.err(t.agent(["read"]), undo, { activityId: (await lastActivity()).id });
    expect(e).toMatchObject({ code: "forbidden", details: { scope: "rsvp" } });
  });
});

describe("events", () => {
  it("lists the next two weeks in crew-local time with coverage", async () => {
    const thursday = async () => (await t.ok(t.ctx(), listEvents, {})).find((e) => e.id === thu());
    // Plan A (the primary) has someone who's in on every spot: covered, in its system.
    expect((await thursday())?.coverage).toMatchObject({ short: false, byLineup: true, system: "standard", needs: [] });
    // Without a full lineup, the league allows a single middle, so one middle in is covered (DESIGN §5.1).
    await t.db.update(s.rsvps).set({ status: "out" }).where(eq(s.rsvps.personId, t.seeded.people.priya));
    expect((await thursday())?.coverage).toMatchObject({ short: false, byLineup: false, system: "typewriter" });
    // Without the rule: short.
    await t.shortAMiddle();
    const evs = await t.ok(t.ctx(), listEvents, {});
    const week4 = evs.find((e) => e.id === thu());
    expect(week4).toMatchObject({
      when: "Thu 12/3 · 7:00 pm",
      localDate: "2026-12-03",
      chat: { label: "GroupMe" },
      counts: { in: 6, maybe: 2, out: 2, invited: 2 },
      coverage: { short: true, needs: ["1 MB"] },
    });
    expect(evs.map((e) => e.startsAt)).toEqual([...evs.map((e) => e.startsAt)].sort());
    expect(evs.every((e) => e.localDate >= "2026-12-02" && e.localDate <= "2026-12-16")).toBe(true);
  });

  it("creates an event from a series, inheriting format, venue and chat", async () => {
    const [league] = await t.ok(t.ctx(), listSeries, {}).then((xs) => xs.filter((x) => x.kind === "league"));
    if (!league) throw new Error("no league");
    const ev = await t.ok(t.ctx(), createEvent, {
      seriesId: league.id,
      title: "Playoff",
      date: "2027-02-04",
      time: "20:30",
    });
    expect(ev).toMatchObject({
      title: "Playoff",
      format: "6s_5-1",
      kind: "league",
      when: "Thu 2/4 · 8:30 pm",
      venue: { name: "Rec Center" },
      chat: { label: "GroupMe" },
      endsAt: "2027-02-05T04:30:00.000Z",
    });
    // League regulars are implicitly invited.
    expect(ev.counts.invited).toBe(10);
  });

  it("requires title, kind and format for ad-hoc events", async () => {
    expect((await t.err(t.ctx(), createEvent, { title: "Beach", date: "2026-12-12", time: "10:00" })).code).toBe(
      "invalid_input",
    );
    const ev = await t.ok(t.ctx(), createEvent, {
      title: "Beach 2s",
      kind: "pickup",
      format: "2s",
      venue: "sand dome",
      date: "2026-12-12",
      time: "10:00",
      durationMinutes: 90,
    });
    expect(ev).toMatchObject({ venue: { name: "Westside Sand Dome" }, coverage: { onCourt: 2 } });
  });

  it("moving the time keeps the duration; undo puts it back", async () => {
    const before = await t.ok(t.ctx(), getEvent, { eventId: thu() });
    const moved = await t.ok(t.ctx(), updateEvent, { eventId: thu(), time: "20:00", court: "Court 1" });
    expect(moved).toMatchObject({ when: "Thu 12/3 · 8:00 pm", court: "Court 1", version: 2 });
    expect(Date.parse(moved.endsAt ?? "") - Date.parse(moved.startsAt)).toBe(2 * 3_600_000);
    await t.ok(t.ctx(), undo, { activityId: (await lastActivity()).id });
    const back = await t.ok(t.ctx(), getEvent, { eventId: thu() });
    expect([back.when, back.court, back.endsAt]).toEqual([before.when, before.court, before.endsAt]);
  });

  it("an update that changes nothing is a no-op", async () => {
    const r = await execute(t.ctx(), updateEvent, { eventId: thu(), court: "Court 2" });
    expect(r).toMatchObject({ ok: true, summary: "No changes to Week 4 vs Net Results" });
  });

  it("undoing a cancel restores the event", async () => {
    const p = await execute(t.ctx(), cancelEvent, { eventId: thu(), reason: "gym flooded" });
    if (!p.ok || p.status !== "preview") throw new Error("preview");
    const cancelled = await t.ok(
      t.ctx(),
      cancelEvent,
      { eventId: thu(), reason: "gym flooded" },
      {
        confirmToken: p.confirmToken,
      },
    );
    expect(cancelled.notes).toMatch(/Cancelled: gym flooded/);
    expect(await t.ok(t.ctx(), listEvents, {}).then((xs) => xs.some((x) => x.id === thu()))).toBe(false);
    await t.ok(t.ctx(), undo, { activityId: (await lastActivity()).id });
    const back = await t.ok(t.ctx(), getEvent, { eventId: thu() });
    expect(back.status).toBe("scheduled");
    expect(back.notes).toBe("Dark jerseys. Ref fee paid by league.");
  });

  it("undoing a create deletes the event only while untouched", async () => {
    const ev = await t.ok(t.ctx(), createEvent, {
      title: "Sunday pickup",
      kind: "pickup",
      format: "6s_rec",
      date: "2026-12-06",
      time: "14:00",
    });
    const created = await lastActivity();
    await t.ok(t.ctx(), setRsvps, { eventId: ev.id, rsvps: [{ person: "Maya", status: "in" }] });
    expect((await t.err(t.ctx(), undo, { activityId: created.id })).code).toBe("conflict");
  });
});

describe("one-off events: format and single-middle rule", () => {
  const oneOff = (extra: Record<string, unknown> = {}) =>
    t.ok(t.ctx(), createEvent, {
      title: "Friday scrimmage",
      kind: "pickup",
      format: "6s_6-2",
      date: "2026-12-11",
      time: "19:00",
      ...extra,
    });

  it("a one-off event can allow single middle, and its lineups pass the check", async () => {
    const ev = await oneOff({ allowTypewriter: true });
    expect(ev.houseRules).toMatchObject({ allowTypewriter: true, allowTypewriterOverride: true });
    const l = await t.ok(t.ctx(), upsertLineup, { eventId: ev.id, name: "Plan A", system: "typewriter" });
    expect(l.allowTypewriter).toBe(true);
    expect(l.checks.join(" ")).not.toMatch(/isn't allowed/);
  });

  it("without the rule a one-off typewriter lineup is flagged", async () => {
    const ev = await oneOff();
    expect(ev.houseRules.allowTypewriter).toBe(false);
    const l = await t.ok(t.ctx(), upsertLineup, { eventId: ev.id, name: "Plan A", system: "typewriter" });
    expect(l.checks).toContain(
      "Middle typewriting isn't allowed here. Turn it on for the event (Edit, under Format) or uncheck Middle typewrites.",
    );
  });

  it("a series event follows its series' rule unless it differs; the same value stays 'follow'", async () => {
    // Thursday's series allows single middle.
    const off = await t.ok(t.ctx(), updateEvent, { eventId: thu(), allowTypewriter: false });
    expect(off.houseRules).toMatchObject({ allowTypewriter: false, allowTypewriterOverride: false });
    const same = await t.ok(t.ctx(), updateEvent, { eventId: thu(), allowTypewriter: true });
    expect(same.houseRules).toMatchObject({ allowTypewriter: true, allowTypewriterOverride: null });
  });

  it("rejects the rule for formats without single middle", async () => {
    expect(
      (
        await t.err(t.ctx(), createEvent, {
          title: "Quads",
          kind: "pickup",
          format: "4s",
          date: "2026-12-11",
          time: "19:00",
          allowTypewriter: true,
        })
      ).code,
    ).toBe("invalid_input");
  });

  it("update_event switches 5-1 / 6-2 and the rule; undo puts both back", async () => {
    const ev = await oneOff({ format: "6s_5-1" });
    const up = await t.ok(t.ctx(), updateEvent, { eventId: ev.id, format: "6s_6-2", allowTypewriter: true });
    expect(up).toMatchObject({ format: "6s_6-2", houseRules: { allowTypewriter: true } });
    await t.ok(t.ctx(), undo, { activityId: (await lastActivity()).id });
    const back = await t.ok(t.ctx(), getEvent, { eventId: ev.id });
    expect(back).toMatchObject({
      format: "6s_5-1",
      houseRules: { allowTypewriter: false, allowTypewriterOverride: null },
    });
  });

  it("a format without single middle drops the rule", async () => {
    const ev = await oneOff({ allowTypewriter: true });
    const up = await t.ok(t.ctx(), updateEvent, { eventId: ev.id, format: "4s" });
    expect(up.houseRules).toMatchObject({ allowTypewriter: false, allowTypewriterOverride: null });
  });

  it("the format is locked while the event has lineups", async () => {
    const ev = await oneOff();
    const l = await t.ok(t.ctx(), upsertLineup, { eventId: ev.id, name: "Plan A" });
    expect((await t.err(t.ctx(), updateEvent, { eventId: ev.id, format: "6s_5-1" })).code).toBe("conflict");
    await t.ok(t.ctx(), deleteLineup, { lineupId: l.id });
    expect(await t.ok(t.ctx(), updateEvent, { eventId: ev.id, format: "6s_5-1" })).toMatchObject({ format: "6s_5-1" });
  });
});

describe("series", () => {
  it("creates a season with roster and weekly events, skipping holidays", async () => {
    await t.ok(t.ctx(), createVenue, { name: "Northside Gym" });
    const ser = await t.ok(t.ctx(), createSeries, {
      kind: "league",
      name: "Spring 6s",
      format: "6s_6-2",
      venue: "Northside Gym",
      chatUrl: "https://chat.example.com/spring",
      chatLabel: "Signal",
      allowTypewriter: true,
      roster: [{ person: "Maya" }, { person: "Diego" }, { person: "Omar", role: "sub" }],
      schedule: { firstDate: "2026-12-07", time: "18:30", weeks: 3, skipDates: ["2026-12-21"] },
    });
    expect(ser).toMatchObject({ regulars: 2, subs: 1, venue: { name: "Northside Gym" }, chat: { label: "Signal" } });
    expect(ser.upcoming.map((e) => `${e.title} ${e.localDate} ${e.localTime}`)).toEqual([
      "Week 1 2026-12-07 18:30",
      "Week 2 2026-12-14 18:30",
      "Week 3 2026-12-28 18:30",
    ]);
    expect(ser.upcoming[0]?.counts.invited).toBe(2); // regulars only, not subs
  });

  it("undoing create_series refuses once a season fee or template hangs off it; untouched, it deletes", async () => {
    const plain = await t.ok(t.ctx(), createSeries, { kind: "pickup", name: "Sun 4s", format: "4s" });
    const plainEntry = (await lastActivity()).id;
    const fee = await t.ok(t.ctx(), createSeries, { kind: "league", name: "Spring", format: "4s" });
    const feeEntry = (await lastActivity()).id;
    await t.ok(t.ctx(), addCharge, { seriesId: fee.id, label: "Season fee", totalCents: 10000 });
    const e = await t.err(t.ctx(), undo, { activityId: feeEntry });
    expect(e).toMatchObject({ code: "conflict", message: expect.stringMatching(/charges/) });
    expect((await t.ok(t.ctx(), getSeries, { seriesId: fee.id })).name).toBe("Spring");

    await t.ok(t.ctx(), undo, { activityId: plainEntry });
    expect((await t.err(t.ctx(), getSeries, { seriesId: plain.id })).code).toBe("not_found");
  });

  it("refuses dates that don't exist instead of rolling them into the next month", async () => {
    const bad = await t.err(t.ctx(), createEvent, {
      title: "Ghost",
      kind: "pickup",
      format: "4s",
      date: "2026-02-31",
      time: "19:00",
    });
    expect(bad.code).toBe("invalid_input");
    const season = await t.err(t.ctx(), createSeries, {
      kind: "league",
      name: "Bad",
      format: "4s",
      schedule: { firstDate: "2026-02-30", time: "19:00", weeks: 2 },
    });
    expect(season.code).toBe("invalid_input");
    expect((await t.err(t.ctx(), listEvents, { from: "2026-12-01", to: "2026-12-32" })).code).toBe("invalid_input");
  });

  it("rejects the typewriter house rule for formats without it", async () => {
    const e = await t.err(t.ctx(), createSeries, { kind: "pickup", name: "4s", format: "4s", allowTypewriter: true });
    expect(e.code).toBe("invalid_input");
  });

  it("roster changes are reported, idempotent and undoable", async () => {
    const ser = await t.ok(t.ctx(), createSeries, { kind: "open_gym", name: "Fri gym", format: "open" });
    const r1 = await execute(t.ctx(), setSeriesRoster, {
      seriesId: ser.id,
      add: [{ person: "Jess" }, { person: "Ben", role: "sub" }],
    });
    expect(r1).toMatchObject({ ok: true, summary: "Fri gym roster: +Jess, +Ben (sub)" });
    const r2 = await execute(t.ctx(), setSeriesRoster, { seriesId: ser.id, add: [{ person: "Jess" }] });
    expect(r2).toMatchObject({ ok: true, summary: "No roster changes for Fri gym" });
    await t.ok(t.ctx(), undo, { activityId: (await lastActivity()).id });
    expect((await t.ok(t.ctx(), getSeries, { seriesId: ser.id })).roster).toEqual([]);
  });

  it("undoing a create removes the series and its untouched events", async () => {
    await t.ok(t.ctx(), createSeries, {
      kind: "open_gym",
      name: "Tue gym",
      format: "open",
      schedule: { firstDate: "2026-12-08", time: "19:00", weeks: 2 },
    });
    await t.ok(t.ctx(), undo, { activityId: (await lastActivity()).id });
    expect((await t.ok(t.ctx(), listSeries, {})).some((x) => x.name === "Tue gym")).toBe(false);
    expect((await t.ok(t.ctx(), listEvents, {})).some((x) => x.title === "Tue gym")).toBe(false);
  });

  it("undoing a create refuses once a week has RSVPs, and points to archiving", async () => {
    const ser = await t.ok(t.ctx(), createSeries, {
      kind: "open_gym",
      name: "Wed gym",
      format: "open",
      schedule: { firstDate: "2026-12-09", time: "19:00", weeks: 2 },
    });
    const created = await lastActivity();
    const week1 = ser.upcoming[0]?.id ?? "";
    await t.ok(t.ctx(), setRsvps, { eventId: week1, rsvps: [{ person: "Maya", status: "in" }] });
    const e = await t.err(t.ctx(), undo, { activityId: created.id });
    expect(e).toMatchObject({ code: "conflict", hint: expect.stringMatching(/archive_series/) });
    expect(e.message).toMatch(/^Wed gym has .* Archive it instead\.$/);
  });
});

describe("archive_series", () => {
  const league = async () => {
    const [x] = (await t.ok(t.ctx(), listSeries, {})).filter((x) => x.kind === "league");
    if (!x) throw new Error("no league");
    return x;
  };

  it("hides the series from list_series, keeps its events, and restores", async () => {
    const before = await league();
    const upcoming = (await t.ok(t.ctx(), getSeries, { seriesId: before.id })).upcoming.length;
    const r = await execute(t.ctx(), archiveSeries, { seriesId: before.id, expectedVersion: before.version });
    if (!r.ok || r.status !== "done") throw new Error(JSON.stringify(r));
    expect(r.result).toMatchObject({ archived: true, version: before.version + 1 });
    expect(r.result.upcoming).toHaveLength(upcoming); // nothing cancelled
    expect(r.summary).toBe(`Archived ${before.name} (${upcoming} upcoming events are still scheduled)`);
    expect((await t.ok(t.ctx(), listSeries, {})).some((x) => x.id === before.id)).toBe(false);
    expect((await t.ok(t.ctx(), listSeries, { includeArchived: true })).find((x) => x.id === before.id)).toMatchObject({
      archived: true,
    });

    const again = await execute(t.ctx(), archiveSeries, { seriesId: before.id });
    expect(again).toMatchObject({ ok: true, summary: `${before.name} is already archived` });

    await t.ok(t.ctx(), archiveSeries, { seriesId: before.id, archived: false });
    expect((await t.ok(t.ctx(), listSeries, {})).find((x) => x.id === before.id)).toMatchObject({ archived: false });
  });

  it("refuses a stale expectedVersion", async () => {
    const x = await league();
    const e = await t.err(t.ctx(), archiveSeries, { seriesId: x.id, expectedVersion: x.version + 5 });
    expect(e.code).toBe("conflict");
    expect((await t.ok(t.ctx(), getSeries, { seriesId: x.id })).archived).toBe(false);
  });

  it("undo restores, and undoing a restore archives again", async () => {
    const x = await league();
    await t.ok(t.ctx(), archiveSeries, { seriesId: x.id });
    expect((await lastActivity()).summary).toMatch(new RegExp(`^Archived ${x.name}`));
    await t.ok(t.ctx(), undo, { activityId: (await lastActivity()).id });
    expect((await t.ok(t.ctx(), getSeries, { seriesId: x.id })).archived).toBe(false);

    await t.ok(t.ctx(), archiveSeries, { seriesId: x.id });
    await t.ok(t.ctx(), archiveSeries, { seriesId: x.id, archived: false });
    await t.ok(t.ctx(), undo, { activityId: (await lastActivity()).id });
    expect((await t.ok(t.ctx(), getSeries, { seriesId: x.id })).archived).toBe(true);
  });

  it("turns off the series RSVP link until restored", async () => {
    const x = await league();
    const nonce = "series-nonce-for-archive-test";
    await t.db.update(s.series).set({ rsvpLinkToken: nonce }).where(eq(s.series.id, x.id));
    const token = rsvpLinkToken(LINK_SECRET, "series", nonce);
    expect(await resolveRsvpLink(t.db, LINK_SECRET, token)).toMatchObject({ kind: "series", id: x.id });

    await t.ok(t.ctx(), archiveSeries, { seriesId: x.id });
    expect(await resolveRsvpLink(t.db, LINK_SECRET, token)).toBeNull();
    expect((await t.ok(t.ctx(), getRsvpLink, { seriesId: x.id })).url).toBeNull();

    await t.ok(t.ctx(), archiveSeries, { seriesId: x.id, archived: false });
    expect(await resolveRsvpLink(t.db, LINK_SECRET, token)).toMatchObject({ kind: "series", id: x.id });
  });
});

describe("people", () => {
  it("contact details need admin to read and to write", async () => {
    const reader = t.agent(["read", "schedule"]);
    const maya = await t.ok(reader, getPerson, { person: "Maya" });
    expect(maya).not.toHaveProperty("contact");
    expect((await t.ok(t.ctx(), getPerson, { person: "Maya" })).contact?.paymentHandle).toBe("Venmo @maya-sets");
    const e = await t.err(reader, createPerson, { name: "Kim", phone: "555-0100" });
    expect(e).toMatchObject({ code: "forbidden", details: { scope: "admin" } });
    await t.ok(reader, createPerson, { name: "Kim", positions: ["DS", "L"] });
  });

  it("refuses a duplicate active name", async () => {
    expect((await t.err(t.ctx(), createPerson, { name: "diego" })).code).toBe("conflict");
  });

  it("archive hides from lists and name matching; undo restores", async () => {
    await t.ok(t.ctx(), archivePerson, { person: "Jess" });
    expect((await t.ok(t.ctx(), listPeople, {})).some((p) => p.name === "Jess")).toBe(false);
    expect((await t.err(t.ctx(), getPerson, { person: "Jess" })).code).toBe("not_found");
    expect(await t.ok(t.ctx(), getPerson, { person: t.seeded.people.jess })).toMatchObject({ archived: true });
    await t.ok(t.ctx(), undo, { activityId: (await lastActivity()).id });
    expect((await t.ok(t.ctx(), getPerson, { person: "Jess" })).archived).toBe(false);
  });

  it("update then undo restores only the changed fields", async () => {
    await t.ok(t.ctx(), updatePerson, { person: "Diego", positions: ["MB", "OH"], nickname: "D" });
    expect((await t.ok(t.ctx(), getPerson, { person: "D" })).positions).toEqual(["MB", "OH"]);
    await t.ok(t.ctx(), undo, { activityId: (await lastActivity()).id });
    expect(await t.ok(t.ctx(), getPerson, { person: "Diego" })).toMatchObject({
      positions: ["OH", "MB"],
      nickname: null,
    });
  });

  it("a full form save logs only the fields that changed, and an unchanged save is a no-op", async () => {
    const diego = await t.ok(t.ctx(), getPerson, { person: "Diego" });
    const form = { person: "Diego", name: "Diego", nickname: null, phone: null, notes: null, showPaymentHandle: false };
    const before = (await t.activityRows()).length;
    await t.ok(t.ctx(), updatePerson, { ...form, positions: diego.positions });
    expect(await t.activityRows()).toHaveLength(before);

    await t.ok(t.ctx(), updatePerson, { ...form, positions: ["MB"], paymentHandle: "@diego" });
    expect((await lastActivity()).summary).toBe("Updated Diego (positions, payment handle)");
  });

  it("venues list alphabetically", async () => {
    expect((await t.ok(t.ctx(), listVenues, {})).map((v) => v.name)).toEqual([
      "Harbor Fieldhouse",
      "Lincoln High",
      "Rec Center",
      "Westside Sand Dome",
    ]);
  });
});

describe("feed", () => {
  it("get_attention flags tomorrow's short middle first", async () => {
    await t.shortAMiddle();
    const { items, generatedAt } = await t.ok(t.ctx(), getAttention, {});
    expect(generatedAt).toBe(NOW.toISOString());
    expect(items[0]).toMatchObject({
      kind: "short_positions",
      severity: "high",
      eventId: thu(),
      title: "Week 4 vs Net Results: short a middle",
      detail: "6 are in, but only Sam plays middle first (Diego is needed elsewhere).",
      when: "Thu 12/3 · 7:00 pm",
    });
  });

  it("draft_chat_update returns paste-ready text and the chat link", async () => {
    await t.shortAMiddle();
    const d = await t.ok(t.ctx(), draftChatUpdate, { eventId: thu() });
    expect(d.chat).toEqual({ url: "https://groupme.com/join_group/example", label: "GroupMe" });
    expect(d.text).toContain("Thu 12/3 · 7:00 pm · Rec Center Court 2 · Week 4 vs Net Results");
    expect(d.text).toContain("IN (6):");
    expect(d.text).toContain("NEED: 1 MB");
  });

  it("draft_chat_update names who hasn't answered unless nudge is off, and says when RSVPs close (Q7)", async () => {
    const pickup = t.seeded.pickupId;
    const on = await t.ok(t.ctx(), draftChatUpdate, { eventId: pickup });
    expect(on.text).toMatch(/No answer yet: Alex, Lena, Sam/);
    expect(on.text).toMatch(/Let us know by Fri/);
    expect(on.rsvpUrl).toMatch(/\/r\//);
    const off = await t.ok(t.ctx(), draftChatUpdate, { eventId: pickup, nudge: false });
    expect(off.text).not.toContain("No answer yet");
    // Nobody left to chase in the text, so no deadline line either.
    expect(off.text).not.toContain("Let us know");
  });

  it("list_activity: newest first, then a cursor to catch up oldest first", async () => {
    const c = t.agent(["read", "rsvp"]);
    await t.ok(c, setRsvps, { eventId: thu(), rsvps: [{ person: "Ren", status: "in" }] });
    const first = await t.ok(c, listActivity, {});
    expect(first.entries.map((e) => [e.actor, e.summary])).toEqual([
      ["Maya via Claude", "Week 4 vs Net Results: Ren in"],
    ]);
    const later = t.agent(["read", "rsvp"], { now: new Date(NOW.getTime() + 60_000) });
    await t.ok(later, setRsvps, { eventId: thu(), rsvps: [{ person: "Chloe", status: "in" }] });
    await t.ok(later, setRsvps, { eventId: thu(), rsvps: [{ person: "Ben", status: "maybe" }] });
    const page = await t.ok(c, listActivity, { since: first.cursor ?? "", limit: 1 });
    expect(page.entries.map((e) => e.summary)).toHaveLength(1);
    expect(page.hasMore).toBe(true);
    const rest = await t.ok(c, listActivity, { since: page.cursor ?? "" });
    expect([...page.entries, ...rest.entries].map((e) => e.summary).sort()).toEqual([
      "Week 4 vs Net Results: Ben maybe",
      "Week 4 vs Net Results: Chloe in",
    ]);
    expect(rest.hasMore).toBe(false);
  });
});
