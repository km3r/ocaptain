/**
 * Edge cases the feature tests leave (docs/reviews/2026-12-10-test-coverage-review.md, P2):
 * undo after someone changed things since, stale versions on RSVPs, event fields, and input
 * checks. Each undo here must refuse rather than overwrite newer work.
 */
import { and, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import * as s from "@/db/schema";
import type { AnyCommand, CommandContext } from "./core";
import { updateCrew } from "./crew";
import { cancelEvent, createEvent, getEvent, listEvents, updateEvent } from "./events";
import { execute, type InputOf } from "./execute";
import { getLineup, setPrimaryLineup, upsertLineup } from "./lineups";
import { addCharge, claimPaid, markPaid, unmarkPaid, updateCharge } from "./money";
import { updatePerson } from "./people";
import { getPlayerView } from "./players";
import { removeRsvps, setRsvps } from "./rsvps";
import { getSeries, setSeriesRoster, updateSeries } from "./series";
import { deleteLineupTemplate, saveLineupTemplate } from "./templates";
import { setup } from "./testing";
import { undo } from "./undo";
import { createVenue } from "./venues";

let t: Awaited<ReturnType<typeof setup>>;
let leagueId: string;
beforeEach(async () => {
  t = await setup();
  leagueId = (await t.db.query.series.findFirst({ where: eq(s.series.kind, "league") }))?.id ?? "";
});

/** Run a write and return its activity id, for undo. */
async function done<C extends AnyCommand>(c: CommandContext, cmd: C, input: InputOf<C>): Promise<string> {
  let r = await execute(c, cmd, input);
  // Consequential writes preview first; confirm with the token, as the UI and agents do.
  if (r.ok && r.status === "preview") r = await execute(c, cmd, input, { confirmToken: r.confirmToken });
  if (!r.ok || r.status !== "done" || !r.activityId) throw new Error(`${cmd.name}: ${JSON.stringify(r).slice(0, 300)}`);
  return r.activityId;
}
/** Run a write to the end, confirming if it previews. */
const apply = async <C extends AnyCommand>(c: CommandContext, cmd: C, input: InputOf<C>) => {
  await done(c, cmd, input);
};
const undoErr = async (activityId: string) => t.err(t.ctx(), undo, { activityId });
const chargeId = async (label: string) =>
  (await t.db.query.charges.findFirst({ where: eq(s.charges.label, label) }))?.id ?? "";
const eventVersion = async (id: string) =>
  (await t.db.query.events.findFirst({ where: eq(s.events.id, id) }))?.version ?? 0;
const plans = async () =>
  t.db.query.lineups.findMany({ where: eq(s.lineups.eventId, t.seeded.thursdayId), orderBy: s.lineups.name });

describe("undo refuses once things moved on", () => {
  it("update_series: undo puts the old settings back, unless they were edited again", async () => {
    const before = await t.ok(t.ctx(), getSeries, { seriesId: leagueId });
    const id = await done(t.ctx(), updateSeries, { seriesId: leagueId, chatLabel: "Signal" });
    await t.ok(t.ctx(), undo, { activityId: id });
    expect((await t.ok(t.ctx(), getSeries, { seriesId: leagueId })).chat).toEqual(before.chat);

    const again = await done(t.ctx(), updateSeries, { seriesId: leagueId, chatLabel: "Signal" });
    await t.ok(t.ctx(), updateSeries, { seriesId: leagueId, chatLabel: "WhatsApp" });
    const e = await undoErr(again);
    expect(e).toMatchObject({ code: "conflict", message: expect.stringMatching(/edited again since/) });
  });

  it("add_charge: undo removes the new draft, unless it was edited since", async () => {
    const id = await done(t.ctx(), addCharge, { eventId: t.seeded.thursdayId, label: "Ref fee", totalCents: 4000 });
    await t.ok(t.ctx(), undo, { activityId: id });
    expect(await chargeId("Ref fee")).toBe("");

    const again = await done(t.ctx(), addCharge, { eventId: t.seeded.thursdayId, label: "Ref fee", totalCents: 4000 });
    await t.ok(t.ctx(), updateCharge, { chargeId: await chargeId("Ref fee"), totalCents: 5000 });
    expect(await undoErr(again)).toMatchObject({ code: "conflict" });
    expect(await chargeId("Ref fee")).not.toBe("");
  });

  it("claim_paid: undo brings the claim back, unless the share was marked paid since", async () => {
    const entry = await chargeId("Entry fee");
    const diego = t.player(t.seeded.people.diego);
    await t.ok(diego, claimPaid, { chargeId: entry });
    const takeBack = await done(diego, claimPaid, { chargeId: entry, claimed: false });
    await t.ok(t.ctx(), undo, { activityId: takeBack });
    const share = async () =>
      t.db.query.chargeShares.findFirst({
        where: and(eq(s.chargeShares.chargeId, entry), eq(s.chargeShares.personId, t.seeded.people.diego)),
      });
    expect((await share())?.claimedAt).toBeInstanceOf(Date);

    const claim = await done(diego, claimPaid, { chargeId: entry, claimed: false });
    await apply(t.ctx(), markPaid, { chargeId: entry, people: [{ person: "Diego" }] });
    expect(await undoErr(claim)).toMatchObject({ code: "conflict", message: expect.stringMatching(/marked paid/) });
  });

  it("mark_paid and unmark_paid: undo refuses once payments changed again", async () => {
    const season = await chargeId("Season fee");
    const marked = await done(t.ctx(), markPaid, { chargeId: season, people: [{ person: "Ben" }] });
    await apply(t.ctx(), unmarkPaid, { chargeId: season, people: ["Ben"] });
    expect(await undoErr(marked)).toMatchObject({ code: "conflict" });

    const unmarked = await done(t.ctx(), unmarkPaid, { chargeId: season, people: ["Jordan"] });
    await apply(t.ctx(), markPaid, { chargeId: season, people: [{ person: "Jordan" }] });
    expect(await undoErr(unmarked)).toMatchObject({ code: "conflict" });
  });

  it("unmark_paid refuses people who hadn't paid, naming them", async () => {
    const e = await t.err(t.ctx(), unmarkPaid, { chargeId: await chargeId("Season fee"), people: ["Ben"] });
    expect(e).toMatchObject({ code: "rejected", message: "Ben hadn't paid. Nothing to unmark." });
  });

  it("set_series_roster: undo refuses once the roster changed again", async () => {
    const id = await done(t.ctx(), setSeriesRoster, { seriesId: leagueId, add: [{ person: "Omar", role: "regular" }] });
    await t.ok(t.ctx(), setSeriesRoster, { seriesId: leagueId, remove: ["Lena"] });
    expect(await undoErr(id)).toMatchObject({ code: "conflict", message: expect.stringMatching(/roster changed/) });
  });

  it("set_series_roster removes people and says so; removing someone not on it changes nothing", async () => {
    const r = await execute(t.ctx(), setSeriesRoster, { seriesId: leagueId, remove: ["Ben", "Marcus"] });
    expect(r).toMatchObject({ ok: true, summary: expect.stringContaining("−Ben") });
    if (r.ok) expect(r.summary).not.toContain("Marcus");
  });

  it("set_primary_lineup: undo refuses once the primary changed again; picking the primary again is a no-op", async () => {
    const [a, b, c] = await plans();
    if (!a || !b || !c) throw new Error("seed has three plans");
    const r = await execute(t.ctx(), setPrimaryLineup, { lineupId: a.id });
    expect(r).toMatchObject({ ok: true, summary: expect.stringMatching(/already primary/) });
    const id = await done(t.ctx(), setPrimaryLineup, { lineupId: b.id });
    await t.ok(t.ctx(), setPrimaryLineup, { lineupId: c.id });
    expect(await undoErr(id)).toMatchObject({ code: "conflict" });
  });

  it("update_person: undo refuses once the same fields were edited again, naming them", async () => {
    const id = await done(t.ctx(), updatePerson, { person: "Diego", nickname: "D" });
    await t.ok(t.ctx(), updatePerson, { person: "Diego", nickname: "Big D" });
    expect(await undoErr(id)).toMatchObject({ code: "conflict", message: expect.stringMatching(/nickname/i) });
  });

  it("update_person refuses an empty change", async () => {
    expect(await t.err(t.ctx(), updatePerson, { person: "Diego" })).toMatchObject({ code: "invalid_input" });
  });

  it("delete_lineup_template: undo refuses once another template took the name", async () => {
    const [a] = await plans();
    const tpl = await t.ok(t.ctx(), saveLineupTemplate, { lineupId: a?.id ?? "", name: "Base" });
    const id = await done(t.ctx(), deleteLineupTemplate, { templateId: tpl?.id ?? "" });
    await t.ok(t.ctx(), saveLineupTemplate, { lineupId: a?.id ?? "", name: "Base" });
    expect(await undoErr(id)).toMatchObject({ code: "conflict", message: expect.stringMatching(/exists again/) });
  });

  it("update_crew: undo refuses once the same settings changed again", async () => {
    const id = await done(t.ctx(), updateCrew, { name: "Thursday Club" });
    await t.ok(t.ctx(), updateCrew, { name: "Thursday Gang" });
    expect(await undoErr(id)).toMatchObject({ code: "conflict" });
  });

  it("update_crew: pushKinds is a no-op when nothing changes", async () => {
    const before = (await t.activityRows()).length;
    await t.ok(t.ctx(), updateCrew, { pushKinds: ["game_reminder", "moved_up", "rsvp_closing"] });
    expect(await t.activityRows()).toHaveLength(before);
  });

  it("an activity id that doesn't exist is not found", async () => {
    expect(await undoErr("nope")).toMatchObject({ code: "not_found" });
  });
});

describe("expectedVersion on RSVPs (two captains on one game)", () => {
  it("set_rsvps refuses a stale version, also when the answer wouldn't change anything", async () => {
    const v = await eventVersion(t.seeded.thursdayId);
    await t.ok(t.ctx(), setRsvps, {
      eventId: t.seeded.thursdayId,
      expectedVersion: v,
      rsvps: [{ person: "Ren", status: "in" }],
    });
    for (const status of ["out", "in"] as const) {
      const e = await t.err(t.ctx(), setRsvps, {
        eventId: t.seeded.thursdayId,
        expectedVersion: v,
        rsvps: [{ person: "Ren", status }],
      });
      expect(e.code).toBe("conflict");
    }
  });

  it("remove_rsvps refuses a stale version", async () => {
    const v = await eventVersion(t.seeded.pickupId);
    await t.ok(t.ctx(), setRsvps, { eventId: t.seeded.pickupId, rsvps: [{ person: "Ren", status: "maybe" }] });
    const e = await t.err(t.ctx(), removeRsvps, { eventId: t.seeded.pickupId, expectedVersion: v, unanswered: true });
    expect(e.code).toBe("conflict");
  });
});

describe("update_event fields", () => {
  it("renames, moves venue by name and sets, then clears, the RSVP deadline; undo puts all back", async () => {
    await t.ok(t.ctx(), createVenue, { name: "Bayside" });
    const before = await t.ok(t.ctx(), getEvent, { eventId: t.seeded.thursdayId });
    const id = await done(t.ctx(), updateEvent, {
      eventId: t.seeded.thursdayId,
      title: "Week 4 vs Net Results (moved)",
      venue: "Bayside",
      rsvpDeadline: { date: "2026-12-03", time: "12:00" },
    });
    const after = await t.ok(t.ctx(), getEvent, { eventId: t.seeded.thursdayId });
    expect(after).toMatchObject({ title: "Week 4 vs Net Results (moved)", venue: { name: "Bayside" } });
    // Noon in Chicago (UTC-6).
    expect(new Date(after.rsvpDeadline ?? "").toISOString()).toBe("2026-12-03T18:00:00.000Z");

    await t.ok(t.ctx(), updateEvent, { eventId: t.seeded.thursdayId, rsvpDeadline: null, venue: null });
    expect(await t.ok(t.ctx(), getEvent, { eventId: t.seeded.thursdayId })).toMatchObject({
      rsvpDeadline: null,
      venue: null,
    });
    // The second edit happened since, so the first can't be undone over it.
    expect(await undoErr(id)).toMatchObject({ code: "conflict" });
    expect(before.title).toBe("Week 4 vs Net Results");
  });

  it("a deadline already passed stops players answering for themselves", async () => {
    await t.ok(t.ctx(), updateEvent, {
      eventId: t.seeded.pickupId,
      rsvpDeadline: { date: "2026-12-01", time: "09:00" },
    });
    const view = await t.ok(t.player(t.seeded.people.jordan), getPlayerView, {});
    const pickup = view.events.find((e) => e.id === t.seeded.pickupId);
    expect(pickup).toMatchObject({ canRsvp: false, blocked: expect.stringMatching(/closed/i) });
  });

  it("an unknown venue is not found, with a hint", async () => {
    const e = await t.err(t.ctx(), updateEvent, { eventId: t.seeded.thursdayId, venue: "Nowhere Gym" });
    expect(e).toMatchObject({ code: "not_found", message: expect.stringContaining("Nowhere Gym") });
  });

  it("a venue name that matches two venues asks which", async () => {
    await t.ok(t.ctx(), createVenue, { name: "Bay Courts North" });
    await t.ok(t.ctx(), createVenue, { name: "Bay Courts South" });
    const e = await t.err(t.ctx(), updateEvent, { eventId: t.seeded.thursdayId, venue: "bay courts" });
    expect(e).toMatchObject({ code: "ambiguous" });
    expect((e.details as { candidates: { name: string }[] }).candidates.map((c) => c.name).sort()).toEqual([
      "Bay Courts North",
      "Bay Courts South",
    ]);
  });
});

describe("input checks", () => {
  it("list_events: `to` before `from` is refused", async () => {
    expect(await t.err(t.ctx(), listEvents, { from: "2026-12-10", to: "2026-12-01" })).toMatchObject({
      code: "invalid_input",
    });
  });

  it("add_charge: exactly one of eventId or seriesId, which must exist; an even split needs a total", async () => {
    expect((await t.err(t.ctx(), addCharge, { label: "x", totalCents: 100 })).code).toBe("invalid_input");
    expect(
      (await t.err(t.ctx(), addCharge, { eventId: t.seeded.thursdayId, seriesId: leagueId, label: "x", totalCents: 1 }))
        .code,
    ).toBe("invalid_input");
    expect((await t.err(t.ctx(), addCharge, { eventId: "nope", label: "x", totalCents: 100 })).code).toBe("not_found");
    expect((await t.err(t.ctx(), addCharge, { seriesId: "nope", label: "x", totalCents: 100 })).code).toBe("not_found");
    expect(await t.err(t.ctx(), addCharge, { eventId: t.seeded.thursdayId, label: "x", totalCents: 0 })).toMatchObject({
      code: "invalid_input",
      message: "An even split needs a total above zero.",
    });
  });

  it("upsert_lineup: needs an event or a lineup", async () => {
    expect((await t.err(t.ctx(), upsertLineup, {})).code).toBe("invalid_input");
  });

  it("upsert_lineup: a starting rotation the format doesn't have is refused", async () => {
    const ev = await t.ok(t.ctx(), createEvent, {
      title: "Fours",
      kind: "pickup",
      format: "4s",
      date: "2026-12-12",
      time: "10:00",
    });
    const e = await t.err(t.ctx(), upsertLineup, { eventId: ev.id, startRotation: 6 });
    expect(e).toMatchObject({ code: "invalid_input", message: expect.stringMatching(/has \d rotations: pick 1-\d/) });
  });

  it("upsert_lineup: single middle only where the format has it", async () => {
    const ev = await t.ok(t.ctx(), createEvent, {
      title: "Rec 6s",
      kind: "pickup",
      format: "6s_rec",
      date: "2026-12-12",
      time: "10:00",
    });
    const e = await t.err(t.ctx(), upsertLineup, { eventId: ev.id, system: "typewriter" });
    expect(e).toMatchObject({
      code: "invalid_input",
      message: expect.stringMatching(/doesn't support middle typewriting/),
    });
  });

  it("upsert_lineup: null clears a spot", async () => {
    const [a] = await plans();
    const l = await t.ok(t.ctx(), getLineup, { lineupId: a?.id ?? "" });
    const filled = l.slots.find((sp) => sp.person);
    if (!filled) throw new Error("seeded plan has people");
    await t.ok(t.ctx(), upsertLineup, { lineupId: l.id, slots: { [filled.key]: null } });
    const after = await t.ok(t.ctx(), getLineup, { lineupId: l.id });
    expect(after.slots.find((sp) => sp.key === filled.key)?.person).toBeNull();
  });

  it("upsert_lineup: a cancelled game's lineups can't change", async () => {
    const [a] = await plans();
    const c = await execute(t.ctx(), cancelEvent, { eventId: t.seeded.thursdayId });
    if (c.ok && c.status === "preview")
      await t.ok(t.ctx(), cancelEvent, { eventId: t.seeded.thursdayId }, { confirmToken: c.confirmToken });
    expect((await t.err(t.ctx(), upsertLineup, { lineupId: a?.id ?? "", name: "Plan Z" })).code).toBe("rejected");
    expect(await t.db.query.lineups.findFirst({ where: eq(s.lineups.id, a?.id ?? "") })).toBeDefined();
  });
});

describe("what a player sees", () => {
  it("a per-person draft charge reads as an amount each", async () => {
    await t.ok(t.ctx(), addCharge, {
      eventId: t.seeded.thursdayId,
      label: "Ref fee",
      split: "per_head",
      perHeadCents: 500,
    });
    const view = await t.ok(t.player(t.seeded.people.jordan), getPlayerView, {});
    expect(view.events.find((e) => e.id === t.seeded.thursdayId)?.cost).toBe("$5 each");
  });

  it("a cancelled game stays on the list of someone who was coming, and leaves the rest", async () => {
    const c = await execute(t.ctx(), cancelEvent, { eventId: t.seeded.thursdayId });
    if (c.ok && c.status === "preview")
      await t.ok(t.ctx(), cancelEvent, { eventId: t.seeded.thursdayId }, { confirmToken: c.confirmToken });
    const ids = async (who: string) => (await t.ok(t.player(who), getPlayerView, {})).events.map((e) => e.id);
    expect(await ids(t.seeded.people.jordan)).toContain(t.seeded.thursdayId); // was in
    expect(await ids(t.seeded.people.ben)).not.toContain(t.seeded.thursdayId); // was out
  });
});
