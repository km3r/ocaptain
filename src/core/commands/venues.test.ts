import { beforeEach, describe, expect, it } from "vitest";
import { listActivity } from "./feed";
import { getEvent } from "./events";
import { setup } from "./testing";
import { undo } from "./undo";
import { createVenue, listVenues, updateVenue } from "./venues";

let t: Awaited<ReturnType<typeof setup>>;
beforeEach(async () => {
  t = await setup();
});

const lastActivity = async () => (await t.ok(t.ctx(), listActivity, { limit: 1 })).entries[0];
const rec = async () => (await t.ok(t.ctx(), listVenues, {})).find((v) => v.name.startsWith("Rec"));

describe("update_venue", () => {
  it("renames and edits by name; every event at the venue shows it", async () => {
    const v = await t.ok(t.ctx(), updateVenue, {
      venue: "rec center",
      name: "Rec Center (North)",
      mapUrl: "https://maps.example/rec",
      notes: "Court 2 is fixed now.",
    });
    expect(v).toMatchObject({ name: "Rec Center (North)", address: "100 Park Ave", version: 2 });
    expect((await lastActivity())?.summary).toBe("Updated venue Rec Center (North) (name, map link, court notes)");
    const ev = await t.ok(t.ctx(), getEvent, { eventId: t.seeded.thursdayId });
    expect(ev.venue?.name).toBe("Rec Center (North)");
  });

  it("clears a field with null or an empty string", async () => {
    expect(await t.ok(t.ctx(), updateVenue, { venue: "Rec Center", notes: null, address: "" })).toMatchObject({
      notes: null,
      address: null,
    });
  });

  it("a full form save of unchanged values is a no-op, and logs nothing", async () => {
    const before = (await t.activityRows()).length;
    const v = await t.ok(t.ctx(), updateVenue, {
      venue: "Rec Center",
      name: "Rec Center",
      address: "100 Park Ave",
      mapUrl: null,
      notes: "Court 2 has the low ceiling on the east side.",
    });
    expect(v.version).toBe(1);
    expect(await t.activityRows()).toHaveLength(before);
  });

  it("refuses a name another venue has, and an empty patch", async () => {
    expect(await t.err(t.ctx(), updateVenue, { venue: "Rec Center", name: "lincoln high" })).toMatchObject({
      code: "conflict",
    });
    expect(await t.err(t.ctx(), updateVenue, { venue: "Rec Center" })).toMatchObject({ code: "invalid_input" });
    // Changing only the case of its own name is fine.
    expect(await t.ok(t.ctx(), updateVenue, { venue: "Rec Center", name: "REC Center" })).toMatchObject({
      name: "REC Center",
    });
  });

  it("refuses a stale save instead of overwriting it", async () => {
    const opened = await rec();
    await t.ok(t.ctx(), updateVenue, { venue: "Rec Center", notes: "First edit", expectedVersion: opened?.version });
    const e = await t.err(t.ctx(), updateVenue, {
      venue: "Rec Center",
      notes: "Second edit",
      expectedVersion: opened?.version,
    });
    expect(e).toMatchObject({ code: "conflict", details: { currentVersion: 2 } });
    expect((await rec())?.notes).toBe("First edit");
  });

  it("undoes, unless it was edited again since", async () => {
    await t.ok(t.ctx(), updateVenue, { venue: "Rec Center", address: "1 New St" });
    const edit = await lastActivity();
    await t.ok(t.ctx(), undo, { activityId: edit?.id ?? "" });
    expect((await rec())?.address).toBe("100 Park Ave");

    await t.ok(t.ctx(), updateVenue, { venue: "Rec Center", address: "2 Newer St" });
    const again = await lastActivity();
    await t.ok(t.ctx(), updateVenue, { venue: "Rec Center", address: "3 Newest St" });
    expect(await t.err(t.ctx(), undo, { activityId: again?.id ?? "" })).toMatchObject({ code: "conflict" });
  });

  it("needs the schedule scope", async () => {
    expect(await t.err(t.agent(["read"]), updateVenue, { venue: "Rec Center", notes: "x" })).toMatchObject({
      code: "forbidden",
    });
  });

  it("only sees the crew's own venues", async () => {
    await t.ok(t.ctx(), createVenue, { name: "Bayside" });
    expect(
      await t.err(t.ctx({ crewId: "some-other-crew" }), updateVenue, { venue: "Bayside", notes: "x" }),
    ).toMatchObject({ code: "not_found" });
  });
});
