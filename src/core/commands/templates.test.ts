import { and, eq, ne } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import * as s from "@/db/schema";
import { getEvent } from "./events";
import { getLineup } from "./lineups";
import { getSeries } from "./series";
import { applyLineupTemplate, deleteLineupTemplate, saveLineupTemplate } from "./templates";
import { setup } from "./testing";
import { undo } from "./undo";
import { execute } from "./execute";

let t: Awaited<ReturnType<typeof setup>>;
let leagueId: string;
let week5: string;
let planA: string;
beforeEach(async () => {
  t = await setup();
  const league = await t.db.query.series.findFirst({ where: eq(s.series.kind, "league") });
  leagueId = league?.id ?? "";
  const next = await t.db.query.events.findFirst({
    where: and(eq(s.events.seriesId, leagueId), ne(s.events.id, t.seeded.thursdayId)),
  });
  week5 = next?.id ?? "";
  const plans = await t.db.query.lineups.findMany({ where: eq(s.lineups.eventId, t.seeded.thursdayId) });
  planA = plans.find((p) => p.isPrimary)?.id ?? plans[0]?.id ?? "";
});

describe("lineup templates", () => {
  it("saves an event lineup on its series and applies it to another week", async () => {
    const source = await t.ok(t.ctx(), getLineup, { lineupId: planA });
    const tpl = await t.ok(t.ctx(), saveLineupTemplate, { lineupId: planA, name: "League 5-1" });
    expect(tpl).toMatchObject({ seriesId: leagueId, name: "League 5-1", system: source.system });

    const series = await t.ok(t.ctx(), getSeries, { seriesId: leagueId });
    expect(series.lineupTemplates.map((x) => x.name)).toEqual(["League 5-1"]);
    // Templates never show up as an event's lineups.
    expect((await t.ok(t.ctx(), getEvent, { eventId: t.seeded.thursdayId })).lineups.map((l) => l.name)).not.toContain(
      "League 5-1",
    );

    const applied = await t.ok(t.ctx(), applyLineupTemplate, { eventId: week5, templateId: tpl?.id ?? "" });
    expect(applied).toMatchObject({ eventId: week5, name: "League 5-1", system: source.system });
    const names = (sl: { key: string; person: { name: string } | null }[]) =>
      Object.fromEntries(sl.map((x) => [x.key, x.person?.name ?? null]));
    expect(names(applied.slots)).toEqual(names(source.slots));

    // Applying again doesn't clash with the first copy.
    const again = await t.ok(t.ctx(), applyLineupTemplate, { eventId: week5, templateId: tpl?.id ?? "" });
    expect(again.name).toBe("League 5-1 (2)");
  });

  it("won't undo a save once the template was saved over again", async () => {
    const first = await execute(t.ctx(), saveLineupTemplate, { lineupId: planA, name: "Base" });
    if (!first.ok || first.status !== "done") throw new Error("save failed");
    const plans = await t.db.query.lineups.findMany({ where: eq(s.lineups.eventId, t.seeded.thursdayId) });
    const other = plans.find((p) => p.id !== planA && p.system !== "standard")?.id ?? "";
    await t.ok(t.ctx(), saveLineupTemplate, { lineupId: other, name: "Base" });
    expect((await t.err(t.ctx(), undo, { activityId: first.activityId ?? "" })).code).toBe("conflict");
    expect((await t.ok(t.ctx(), getSeries, { seriesId: leagueId })).lineupTemplates).toHaveLength(1);
  });

  it("replaces a template saved under the same name, and undoes either way", async () => {
    const first = await execute(t.ctx(), saveLineupTemplate, { lineupId: planA, name: "Base" });
    if (!first.ok || first.status !== "done") throw new Error("save failed");
    const second = await execute(t.ctx(), saveLineupTemplate, { lineupId: planA, name: "Base" });
    if (!second.ok || second.status !== "done") throw new Error("save failed");
    expect(second.summary).toMatch(/Replaced/);
    expect((await t.ok(t.ctx(), getSeries, { seriesId: leagueId })).lineupTemplates).toHaveLength(1);
    await t.ok(t.ctx(), undo, { activityId: second.activityId ?? "" });
    expect((await t.ok(t.ctx(), getSeries, { seriesId: leagueId })).lineupTemplates).toHaveLength(1);
    await t.ok(t.ctx(), undo, { activityId: first.activityId ?? "" });
    expect((await t.ok(t.ctx(), getSeries, { seriesId: leagueId })).lineupTemplates).toEqual([]);
  });

  it("leaves out archived people, and refuses events outside the series", async () => {
    const tpl = await t.ok(t.ctx(), saveLineupTemplate, { lineupId: planA });
    const [slot] = await t.db
      .select()
      .from(s.lineupSlots)
      .where(eq(s.lineupSlots.lineupId, tpl?.id ?? ""));
    await t.db
      .update(s.people)
      .set({ archivedAt: new Date() })
      .where(eq(s.people.id, slot?.personId ?? ""));
    const r = await execute(t.ctx(), applyLineupTemplate, { eventId: week5, templateId: tpl?.id ?? "" });
    if (!r.ok || r.status !== "done") throw new Error("apply failed");
    expect(r.summary).toMatch(/1 archived person left out/);
    expect(r.result.slots.find((x) => x.key === slot?.slotKey)?.person).toBeNull();

    const pickup = await t.err(t.ctx(), applyLineupTemplate, { eventId: t.seeded.pickupId, templateId: tpl?.id ?? "" });
    expect(pickup.code).toBe("rejected");
  });

  it("deletes with undo, and needs the lineup scope", async () => {
    const tpl = await t.ok(t.ctx(), saveLineupTemplate, { lineupId: planA });
    const del = await execute(t.ctx(), deleteLineupTemplate, { templateId: tpl?.id ?? "" });
    if (!del.ok || del.status !== "done") throw new Error("delete failed");
    expect((await t.ok(t.ctx(), getSeries, { seriesId: leagueId })).lineupTemplates).toEqual([]);
    await t.ok(t.ctx(), undo, { activityId: del.activityId ?? "" });
    expect((await t.ok(t.ctx(), getSeries, { seriesId: leagueId })).lineupTemplates).toHaveLength(1);

    expect((await t.err(t.agent(["read", "schedule"]), saveLineupTemplate, { lineupId: planA })).code).toBe(
      "forbidden",
    );
    // A template id isn't an event lineup.
    expect((await t.err(t.ctx(), getLineup, { lineupId: tpl?.id ?? "" })).code).toBe("not_found");
  });
});
