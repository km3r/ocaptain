import { beforeEach, describe, expect, it } from "vitest";
import * as s from "@/db/schema";
import { cancelEvent, getEvent, updateEvent } from "./events";
import { execute } from "./execute";
import { draftRecap } from "./feed";
import { getSeries, updateSeries } from "./series";
import { setup } from "./testing";

let t: Awaited<ReturnType<typeof setup>>;
let leagueId: string;
beforeEach(async () => {
  t = await setup();
  leagueId = (await t.db.select().from(s.series)).find((x) => x.name === "Coed 6s Winter")?.id ?? "";
});

describe("draft_recap (M9)", () => {
  it("says how many played, what each owes and how to pay", async () => {
    const r = await t.ok(t.ctx(), draftRecap, { eventId: t.seeded.tournamentId });
    expect(r.text.split("\n").slice(0, 3)).toEqual([
      "Good game! 5 played.",
      "Entry fee $160 → $32 each",
      "Pay Maya · Venmo @maya-sets",
    ]);
    expect(r.payUrl).toMatch(/^https:\/\/venmo\.com\/maya-sets\?txn=pay&amount=32\.00/);
    expect(r.unfinalized).toEqual([]);
  });

  it("flags draft charges, so they can be finalized first", async () => {
    const r = await t.ok(t.ctx(), draftRecap, { eventId: t.seeded.pickupId });
    expect(r.unfinalized).toEqual([expect.objectContaining({ label: "Court rental" })]);
    expect(r.text).toMatch(/Court rental \$96 → est\. \$\d+(\.\d\d)? each \(not final yet\)/);
  });

  it("links the album (the event's over its series') and the series' next game with its RSVP link", async () => {
    await t.ok(t.ctx(), updateSeries, {
      seriesId: leagueId,
      albumUrl: "https://photos.app.goo.gl/winter",
      albumLabel: "Winter photos",
    });
    expect((await t.ok(t.ctx(), getSeries, { seriesId: leagueId })).album).toEqual({
      url: "https://photos.app.goo.gl/winter",
      label: "Winter photos",
    });
    const r = await t.ok(t.ctx(), draftRecap, { eventId: t.seeded.thursdayId });
    expect(r.text).toContain("Winter photos: https://photos.app.goo.gl/winter");
    expect(r.next).toMatchObject({ title: expect.stringMatching(/^Week 5/) });
    expect(r.text).toMatch(/Next: .* · Week 5/);

    await t.ok(t.ctx(), updateEvent, { eventId: t.seeded.thursdayId, albumUrl: "https://example.com/wk4" });
    expect((await t.ok(t.ctx(), getEvent, { eventId: t.seeded.thursdayId })).album).toEqual({
      url: "https://example.com/wk4",
      label: "Photos",
    });
    expect((await t.ok(t.ctx(), draftRecap, { eventId: t.seeded.thursdayId })).text).toContain(
      "Photos: https://example.com/wk4",
    );
  });

  it("refuses a cancelled event", async () => {
    const p = await execute(t.ctx(), cancelEvent, { eventId: t.seeded.pickupId });
    if (!p.ok || p.status !== "preview") throw new Error("expected a preview");
    await t.ok(t.ctx(), cancelEvent, { eventId: t.seeded.pickupId }, { confirmToken: p.confirmToken });
    expect((await t.err(t.ctx(), draftRecap, { eventId: t.seeded.pickupId })).code).toBe("rejected");
  });
});
