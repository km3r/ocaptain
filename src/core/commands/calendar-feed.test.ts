import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import * as s from "@/db/schema";
import {
  calendarFeedToken,
  playerLinkToken,
  resolveCalendarFeed,
  resolvePlayerLink,
  verifyPlayerLinkToken,
} from "../player-links";
import { execute } from "./execute";
import { getPlayerView, setMyCalendarFeed } from "./players";
import { allCommands } from "./registry";
import { LINK_SECRET, setup } from "./testing";

let t: Awaited<ReturnType<typeof setup>>;
beforeEach(async () => {
  t = await setup();
});

const tokenIn = (url: string) => /\/cal\/([^/]+)\/games\.ics$/.exec(url)?.[1] ?? "";

describe("calendar feeds", () => {
  it("are made by the player, shown only to them, and reset on request", async () => {
    const jordan = t.player(t.seeded.people.jordan);
    expect((await t.ok(jordan, getPlayerView, {})).calendarFeed).toBeNull();

    const first = await t.ok(jordan, setMyCalendarFeed, {});
    expect(first.url).toMatch(/\/cal\/[^/]+\/games\.ics$/);
    expect(first.webcal).toBe(first.url.replace(/^https?:/, "webcal:"));
    expect(await t.ok(jordan, setMyCalendarFeed, {})).toEqual(first); // unchanged without reset
    expect((await t.ok(jordan, getPlayerView, {})).calendarFeed).toEqual(first);
    // Organizers and agents never see it.
    expect((await t.ok(t.ctx(), getPlayerView, { person: "Jordan" })).calendarFeed).toBeUndefined();

    const p = await resolveCalendarFeed(t.db, LINK_SECRET, tokenIn(first.url));
    expect(p?.id).toBe(t.seeded.people.jordan);

    const second = await t.ok(jordan, setMyCalendarFeed, { reset: true });
    expect(second.url).not.toBe(first.url);
    expect(await resolveCalendarFeed(t.db, LINK_SECRET, tokenIn(first.url))).toBeNull();
    expect(await resolveCalendarFeed(t.db, LINK_SECRET, tokenIn(second.url))).not.toBeNull();

    // The link is never kept in the activity log.
    const entries = await t.db.select().from(s.activity).where(eq(s.activity.command, "set_my_calendar_feed"));
    expect(entries).toHaveLength(2);
    for (const e of entries) expect(JSON.stringify(e)).not.toContain(tokenIn(second.url));
  });

  it("can only read: a feed token is not a player link, and a player link is not a feed", async () => {
    const nonce = "AAAAAAAAAAAAAAAAAAAAAA";
    await t.db
      .update(s.people)
      .set({ calendarToken: nonce, playerToken: nonce })
      .where(eq(s.people.id, t.seeded.people.jordan));
    const feed = calendarFeedToken(LINK_SECRET, nonce);
    const link = playerLinkToken(LINK_SECRET, nonce);
    expect(feed).not.toBe(link);
    expect(verifyPlayerLinkToken(LINK_SECRET, feed)).toBeNull();
    expect(await resolvePlayerLink(t.db, LINK_SECRET, feed)).toBeNull();
    expect(await resolveCalendarFeed(t.db, LINK_SECRET, link)).toBeNull();
    expect(await resolveCalendarFeed(t.db, LINK_SECRET, feed)).not.toBeNull();
  });

  it("stop working when the person is archived", async () => {
    const f = await t.ok(t.player(t.seeded.people.jordan), setMyCalendarFeed, {});
    await t.db.update(s.people).set({ archivedAt: new Date() }).where(eq(s.people.id, t.seeded.people.jordan));
    expect(await resolveCalendarFeed(t.db, LINK_SECRET, tokenIn(f.url))).toBeNull();
  });

  it("is a player-only command, not an agent tool", async () => {
    expect(allCommands().map((c) => c.name)).not.toContain("set_my_calendar_feed");
    const r = await execute(t.ctx(), setMyCalendarFeed, {});
    expect(r).toMatchObject({ ok: false, error: { code: "forbidden" } });
  });
});
