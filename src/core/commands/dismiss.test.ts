import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import * as s from "@/db/schema";
import { createEvent, updateEvent } from "./events";
import { dismissAttentionItem, getAttention, listActivity } from "./feed";
import { NOW, setup } from "./testing";
import { undo } from "./undo";

let t: Awaited<ReturnType<typeof setup>>;
let beach: string;
beforeEach(async () => {
  t = await setup();
  // Tomorrow 8am Chicago, 20 hours from NOW, nobody invited: a plain "see you tomorrow" reminder.
  beach = (
    await t.ok(t.ctx(), createEvent, {
      title: "Beach 2s",
      kind: "pickup",
      format: "2s",
      date: "2026-12-03",
      time: "08:00",
    })
  ).id;
});

const items = async (now = NOW) => (await t.ok(t.ctx({ now }), getAttention, {})).items;
const reminder = async (now = NOW) => (await items(now)).find((i) => i.kind === "game_soon" && i.eventId === beach);

describe("dismiss_attention_item (ADR 0021)", () => {
  it("takes a reminder off the brief for the whole crew, and records it", async () => {
    expect(await reminder()).toMatchObject({ dismissable: true, title: "Beach 2s is coming up: send a reminder?" });
    await t.ok(t.ctx(), dismissAttentionItem, { kind: "game_soon", eventId: beach });
    expect(await reminder()).toBeUndefined();
    // A co-captain and an agent see it gone too.
    const robin = (await t.ok(t.ctx({ actor: { kind: "user", userId: "user-robin" } }), getAttention, {})).items;
    expect(robin.find((i) => i.kind === "game_soon")).toBeUndefined();
    expect((await t.ok(t.agent(["read"]), getAttention, {})).items.find((i) => i.kind === "game_soon")).toBeUndefined();
    // Other items about the same game stay.
    expect((await items()).some((i) => i.kind === "short_positions" && i.eventId === beach)).toBe(true);
    const {
      entries: [entry],
    } = await t.ok(t.ctx(), listActivity, { limit: 1 });
    expect(entry).toMatchObject({
      command: "dismiss_attention_item",
      summary: "Dismissed the game reminder for Beach 2s",
      undoable: true,
    });
  });

  it("is idempotent: dismissing twice records one activity", async () => {
    await t.ok(t.ctx(), dismissAttentionItem, { kind: "game_soon", eventId: beach });
    await t.ok(t.ctx(), dismissAttentionItem, { kind: "game_soon", eventId: beach });
    const rows = (await t.activityRows()).filter((a) => a.command === "dismiss_attention_item");
    expect(rows).toHaveLength(1);
  });

  it("undo brings it back", async () => {
    await t.ok(t.ctx(), dismissAttentionItem, { kind: "game_soon", eventId: beach });
    const {
      entries: [entry],
    } = await t.ok(t.ctx(), listActivity, { limit: 1 });
    await t.ok(t.ctx(), undo, { activityId: entry?.id ?? "" });
    expect(await reminder()).toBeDefined();
  });

  it("comes back when the game moves, and the next game's reminder still shows", async () => {
    await t.ok(t.ctx(), dismissAttentionItem, { kind: "game_soon", eventId: beach });
    await t.ok(t.ctx(), updateEvent, { eventId: beach, time: "09:00" });
    expect(await reminder()).toBeDefined();
    // Dismissing again holds for the new time.
    await t.ok(t.ctx(), dismissAttentionItem, { kind: "game_soon", eventId: beach });
    expect(await reminder()).toBeUndefined();

    const next = await t.ok(t.ctx(), createEvent, {
      title: "Beach 2s again",
      kind: "pickup",
      format: "2s",
      date: "2026-12-03",
      time: "10:00",
    });
    expect((await items()).find((i) => i.kind === "game_soon" && i.eventId === next.id)).toBeDefined();
  });

  it("dismisses recap_ready separately from the game's reminder", async () => {
    await t.ok(t.ctx(), dismissAttentionItem, { kind: "game_soon", eventId: beach });
    await t.db.update(s.events).set({ albumUrl: "https://photos.example.test/beach" }).where(eq(s.events.id, beach));
    const after = new Date(NOW.getTime() + 24 * 3_600_000);
    const recap = async () => (await items(after)).find((i) => i.kind === "recap_ready" && i.eventId === beach);
    expect(await recap()).toMatchObject({ dismissable: true });
    await t.ok(t.ctx({ now: after }), dismissAttentionItem, { kind: "recap_ready", eventId: beach });
    expect(await recap()).toBeUndefined();
    const {
      entries: [entry],
    } = await t.ok(t.ctx({ now: after }), listActivity, { limit: 1 });
    expect(entry?.summary).toBe("Dismissed the recap reminder for Beach 2s");
  });

  it("refuses kinds that aren't reminders, other crews' events, and agents without the schedule scope", async () => {
    const thursday = t.seeded.thursdayId;
    // maybes_pending can turn urgent: fix it, don't dismiss it.
    const bad = await t.err(t.ctx(), dismissAttentionItem, {
      kind: "maybes_pending" as "game_soon",
      eventId: thursday,
    });
    expect(bad.code).toBe("invalid_input");
    expect((await items()).find((i) => i.kind === "maybes_pending")?.dismissable).toBe(false);
    expect((await t.err(t.ctx(), dismissAttentionItem, { kind: "game_soon", eventId: "nope" })).code).toBe("not_found");
    expect(
      (await t.err(t.agent(["read", "rsvp"]), dismissAttentionItem, { kind: "game_soon", eventId: beach })).code,
    ).toBe("forbidden");
    expect(await reminder()).toBeDefined();
  });
});
