/** A crew's look: emoji, decorative colour and covers (ADR 0014). */
import { beforeEach, describe, expect, it } from "vitest";
import { getCrew, updateCrew } from "./crew";
import { createEvent, getEvent, listEvents, updateEvent } from "./events";
import { listActivity } from "./feed";
import { getPlayerView } from "./players";
import { getRsvpLinkView } from "./rsvp-links";
import { createSeries, getSeries, updateSeries } from "./series";
import { setup } from "./testing";
import { undo } from "./undo";

let t: Awaited<ReturnType<typeof setup>>;
beforeEach(async () => {
  t = await setup();
});

const lastActivity = async () => (await t.ok(t.ctx(), listActivity, { limit: 1 })).entries[0];
const thursday = () => t.ok(t.ctx(), getEvent, { eventId: t.seeded.thursdayId });

describe("update_crew: emoji and colour", () => {
  it("defaults to a volleyball on sand", async () => {
    // The demo crew has 🦈 and the default colour.
    expect(await t.ok(t.ctx(), getCrew, {})).toMatchObject({ emoji: "🦈", color: "sand" });
    await t.ok(t.ctx(), updateCrew, { emoji: "" });
    expect(await t.ok(t.ctx(), getCrew, {})).toMatchObject({ emoji: null, color: "sand" });
    expect((await thursday()).cover).toBe("🏐");
  });

  it("sets both, logs them, and undoes", async () => {
    const crew = await t.ok(t.ctx(), updateCrew, { emoji: " 🔥 ", color: "clay" });
    expect(crew).toMatchObject({ emoji: "🔥", color: "clay" });
    const entry = await lastActivity();
    expect(entry?.summary).toBe("Crew settings: emoji 🔥; colour clay");
    await t.ok(t.ctx(), undo, { activityId: entry?.id ?? "" });
    expect(await t.ok(t.ctx(), getCrew, {})).toMatchObject({ emoji: "🦈", color: "sand" });
  });

  it("clears the emoji with null or an empty string", async () => {
    expect(await t.ok(t.ctx(), updateCrew, { emoji: "" })).toMatchObject({ emoji: null });
    await t.ok(t.ctx(), updateCrew, { emoji: "🦈" });
    expect(await t.ok(t.ctx(), updateCrew, { emoji: null })).toMatchObject({ emoji: null });
  });

  it("saving the default colour on a crew that never picked one is a no-op", async () => {
    const before = (await t.activityRows()).length;
    await t.ok(t.ctx(), updateCrew, { color: "sand", emoji: "🦈" });
    expect(await t.activityRows()).toHaveLength(before);
  });

  it("refuses text, two emoji and unknown colours", async () => {
    for (const emoji of ["sharks", "🦈🦈", "🦈 go"])
      expect(await t.err(t.ctx(), updateCrew, { emoji })).toMatchObject({ code: "invalid_input" });
    expect(await t.err(t.ctx(), updateCrew, { color: "red" } as never)).toMatchObject({ code: "invalid_input" });
  });

  it("needs admin", async () => {
    expect(await t.err(t.agent(["read", "schedule"]), updateCrew, { emoji: "🦈" })).toMatchObject({
      code: "forbidden",
    });
  });
});

describe("covers: event, then series, then crew", () => {
  it("inherits and overrides", async () => {
    await t.ok(t.ctx(), updateCrew, { emoji: "🦈" });
    expect((await thursday()).cover).toBe("🦈");

    const seriesId = (await thursday()).series?.id ?? "";
    const series = await t.ok(t.ctx(), updateSeries, { seriesId, coverEmoji: "🏆" });
    expect(series.coverEmoji).toBe("🏆");
    expect((await thursday()).cover).toBe("🏆");
    expect((await t.ok(t.ctx(), getSeries, { seriesId })).upcoming.every((e) => e.cover === "🏆")).toBe(true);

    const ev = await t.ok(t.ctx(), updateEvent, { eventId: t.seeded.thursdayId, coverEmoji: "🎂" });
    expect(ev).toMatchObject({ cover: "🎂", coverOverride: "🎂" });
    expect((await lastActivity())?.summary).toContain("coverEmoji");

    // Clearing the event's own falls back to the series again.
    expect(await t.ok(t.ctx(), updateEvent, { eventId: t.seeded.thursdayId, coverEmoji: "" })).toMatchObject({
      cover: "🏆",
      coverOverride: null,
    });
  });

  it("is set at creation", async () => {
    const s = await t.ok(t.ctx(), createSeries, {
      kind: "pickup",
      name: "Beach Sundays",
      format: "2s",
      coverEmoji: "🌊",
    });
    expect(s.coverEmoji).toBe("🌊");
    const ev = await t.ok(t.ctx(), createEvent, { seriesId: s.id, date: "2026-12-13", time: "10:00" });
    expect(ev.cover).toBe("🌊");
    const one = await t.ok(t.ctx(), createEvent, {
      title: "Bday game",
      kind: "pickup",
      format: "4s",
      date: "2026-12-14",
      time: "18:00",
      coverEmoji: "🎂",
    });
    expect(one.cover).toBe("🎂");
    expect((await t.ok(t.ctx(), listEvents, { from: "2026-12-14", to: "2026-12-14" }))[0]?.cover).toBe("🎂");
  });

  it("refuses more than one emoji", async () => {
    expect(await t.err(t.ctx(), updateEvent, { eventId: t.seeded.thursdayId, coverEmoji: "☀️🏐" })).toMatchObject({
      code: "invalid_input",
    });
  });
});

describe("links carry the look", () => {
  it("player view and shared RSVP link view", async () => {
    await t.ok(t.ctx(), updateCrew, { emoji: "🦈", color: "sky" });
    const jordan = t.seeded.people.jordan;
    const pv = await t.ok(t.player(jordan), getPlayerView, {});
    expect(pv.look).toEqual({ emoji: "🦈", color: "sky" });
    expect(pv.events.every((e) => e.cover.length > 0)).toBe(true);

    const rv = await t.ok(t.ctx(), getRsvpLinkView, { eventId: t.seeded.pickupId });
    expect(rv.look).toEqual({ emoji: "🦈", color: "sky" });
    expect(rv.events[0]?.cover).toBe("☀️");
  });
});
