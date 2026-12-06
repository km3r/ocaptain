import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import * as s from "@/db/schema";
import { playerLinkToken, resolvePlayerLink, verifyPlayerLinkToken } from "../player-links";
import { getCrew, updateCrew } from "./crew";
import { getEvent, updateEvent } from "./events";
import type { AnyCommand, CommandContext } from "./core";
import { execute, type InputOf, type OutputOf } from "./execute";
import { listActivity } from "./feed";
import { archivePerson } from "./people";
import {
  getPlayerLink,
  getPlayerView,
  issuePlayerLink,
  revokePlayerLink,
  setMyCalendarFeed,
  setMyRsvp,
} from "./players";
import { allCommands, getCommand, playerOnlyCommands } from "./registry";
import { setRsvps } from "./rsvps";
import { updateSeries } from "./series";
import { LINK_SECRET, NOW, setup } from "./testing";
import { undo } from "./undo";

let t: Awaited<ReturnType<typeof setup>>;
let jordan: CommandContext;
beforeEach(async () => {
  t = await setup();
  jordan = t.player(t.seeded.people.jordan);
});

async function confirm<C extends AnyCommand>(c: CommandContext, cmd: C, input: InputOf<C>) {
  const preview = await execute(c, cmd, input);
  if (!preview.ok || preview.status !== "preview") throw new Error(`expected a preview: ${JSON.stringify(preview)}`);
  const done = await execute(c, cmd, input, { confirmToken: preview.confirmToken });
  if (!done.ok || done.status !== "done") throw new Error(`confirm failed: ${JSON.stringify(done)}`);
  return { preview, result: done.result as OutputOf<C> };
}

const tokenOf = async (personId: string) => {
  const p = await t.db.query.people.findFirst({ where: eq(s.people.id, personId) });
  return p?.playerToken ? playerLinkToken(LINK_SECRET, p.playerToken) : null;
};

describe("get_player_view", () => {
  it("shows a player their games, whether they can answer, and what they'll owe", async () => {
    const v = await t.ok(jordan, getPlayerView, {});
    expect(v.person).toMatchObject({ name: "Jordan", greeting: "Jordan" });
    const byTitle = new Map(v.events.map((e) => [e.title, e]));

    // League: on the roster, organizer tracks RSVPs.
    const league = v.events.find((e) => e.id === t.seeded.thursdayId);
    expect(league).toMatchObject({ canRsvp: false, rsvpMode: "organizer" });
    expect(league?.blocked).toMatch(/organizer tracks/);
    // Pickup: self-RSVP by link, Jordan is in.
    const sat = byTitle.get("Saturday 4s");
    expect(sat).toMatchObject({ canRsvp: true, myStatus: "in", capacity: 8, chat: { label: "WhatsApp" } });
    expect(sat?.counts.in).toBe(6);
    expect(sat?.whoIsIn).toContain("Priya");
    expect(sat?.cost).toBe("Est. $16 each");
    // Open gym: players mode, no roster, so open to the crew.
    expect(byTitle.get("Lincoln HS open gym")).toMatchObject({ canRsvp: true, myStatus: null });

    // Money: the draft court rental is an estimate with Maya's opted-in handle. Entry fee already paid.
    expect(v.money.owedCents).toBe(0);
    expect(v.money.lines).toEqual([
      expect.objectContaining({
        kind: "estimate",
        amount: "Est. $16",
        collector: { name: "Maya", paymentHandle: "Venmo @maya-sets" },
      }),
    ]);
    expect(v.money.lines[0]?.note).toMatch(/^Final when RSVPs close Fri/);
  });

  it("says what the court needs, how many spots are left, and a waitlisted player's place (Q6)", async () => {
    const sat = (await t.ok(jordan, getPlayerView, {})).events.find((e) => e.id === t.seeded.pickupId);
    expect(sat).toMatchObject({ capacity: 8, spotsLeft: 2, waitlistPlace: null });
    expect(Array.isArray(sat?.needs)).toBe(true);
    await t.ok(t.ctx(), updateEvent, { eventId: t.seeded.pickupId, capacity: 6 });
    await t.ok(t.player(t.seeded.people.lena), setMyRsvp, { eventId: t.seeded.pickupId, status: "in" });
    await t.ok(t.player(t.seeded.people.ren, { now: new Date(NOW.getTime() + 1000) }), setMyRsvp, {
      eventId: t.seeded.pickupId,
      status: "in",
    });
    const ren = (await t.ok(t.player(t.seeded.people.ren), getPlayerView, {})).events.find(
      (e) => e.id === t.seeded.pickupId,
    );
    expect(ren).toMatchObject({ spotsLeft: 0, waitlistPlace: 2, myStatus: "waitlist" });
  });

  it("lists finalized shares a player still owes", async () => {
    const ben = await t.ok(t.player(t.seeded.people.ben), getPlayerView, {});
    expect(ben.money.owedCents).toBeGreaterThan(0);
    expect(ben.money.lines.some((l) => l.kind === "owed" && l.title.includes("season fee"))).toBe(true);
    // Maya shows her Venmo handle, so an owed line gets a pay link with the amount (Q8); estimates don't.
    for (const l of ben.money.lines)
      if (l.kind === "owed" && l.collector?.paymentHandle?.includes("Venmo"))
        expect(l.payUrl).toContain(`amount=${(l.amountCents / 100).toFixed(2)}`);
      else expect(l.payUrl).toBeNull();
    expect(ben.money.lines.some((l) => l.payUrl)).toBe(true);
  });

  it("never leaks contact details, notes or categories", async () => {
    await t.ok(t.ctx(), setRsvps, {
      eventId: t.seeded.pickupId,
      rsvps: [{ person: "Priya", status: "in", note: "private knee note" }],
    });
    const json = JSON.stringify(await t.ok(jordan, getPlayerView, { days: 60 }));
    expect(json).not.toMatch(/lineupCategory|Zelle|priya@example|private knee note|phone/);
  });

  it("previews exactly what the player sees, even for an organizer with admin", async () => {
    const asOrganizer = await t.ok(t.ctx(), getPlayerView, { person: "Jordan" });
    // Everything but the player's own calendar link, which only the player gets.
    const { calendarFeed, ...asPlayer } = await t.ok(jordan, getPlayerView, {});
    expect(calendarFeed).toBeNull();
    expect(asOrganizer).toEqual(asPlayer);
    expect((await t.err(t.ctx(), getPlayerView, {})).code).toBe("invalid_input");
  });

  it("only shows a player their own view", async () => {
    expect((await t.err(jordan, getPlayerView, { person: t.seeded.people.maya })).code).toBe("forbidden");
  });
});

describe("set_my_rsvp", () => {
  it("lets a player answer for themselves, logged as a player", async () => {
    const r = await t.ok(jordan, setMyRsvp, { eventId: t.seeded.pickupId, status: "out", note: "away" });
    expect(r).toMatchObject({ status: "out", waitlisted: false, event: { myStatus: "out", myNote: "away" } });
    const row = await t.db.query.rsvps.findFirst({
      where: (x, { and, eq }) => and(eq(x.eventId, t.seeded.pickupId), eq(x.personId, t.seeded.people.jordan)),
    });
    expect(row).toMatchObject({ status: "out", setBy: "player" });
    const feed = await t.ok(t.ctx(), listActivity, {});
    expect(feed.entries[0]).toMatchObject({ actor: "Jordan (player link)", summary: "Saturday 4s: Jordan out" });
  });

  it("puts 'in' on the waitlist when the event is full", async () => {
    await t.ok(t.ctx(), setRsvps, {
      eventId: t.seeded.pickupId,
      rsvps: [
        { person: "Diego", status: "in" },
        { person: "Sam", status: "in" },
      ],
    });
    const r = await t.ok(t.player(t.seeded.people.ren), setMyRsvp, { eventId: t.seeded.pickupId, status: "in" });
    expect(r).toMatchObject({ status: "waitlist", waitlisted: true });
  });

  it("refuses where the organizer tracks RSVPs, and after RSVPs close", async () => {
    expect(await t.err(jordan, setMyRsvp, { eventId: t.seeded.thursdayId, status: "in" })).toMatchObject({
      code: "rejected",
      message: expect.stringMatching(/organizer tracks/),
    });
    const late = t.player(t.seeded.people.jordan, { now: new Date("2026-12-05T01:00:00Z") });
    expect((await t.err(late, setMyRsvp, { eventId: t.seeded.pickupId, status: "out" })).code).toBe("rejected");
  });

  it("follows the series RSVP mode", async () => {
    const league = (await t.db.query.series.findFirst({ where: eq(s.series.kind, "league") }))?.id ?? "";
    await t.ok(t.ctx(), updateSeries, { seriesId: league, rsvpMode: "players" });
    const r = await t.ok(jordan, setMyRsvp, { eventId: t.seeded.thursdayId, status: "maybe" });
    expect(r.event).toMatchObject({ canRsvp: true, myStatus: "maybe" });
  });

  it("hides events a player isn't part of", async () => {
    // Snowball is organizer-tracked with a roster Ren isn't on.
    expect(
      (await t.err(t.player(t.seeded.people.ren), setMyRsvp, { eventId: t.seeded.tournamentId, status: "in" })).code,
    ).toBe("not_found");
  });

  it("is for player links only", async () => {
    expect((await t.err(t.ctx(), setMyRsvp, { eventId: t.seeded.pickupId, status: "in" })).code).toBe("forbidden");
  });

  it("can be undone by an organizer", async () => {
    await t.ok(jordan, setMyRsvp, { eventId: t.seeded.pickupId, status: "out" });
    const [last] = (await t.ok(t.ctx(), listActivity, {})).entries;
    await t.ok(t.ctx(), undo, { activityId: last?.id ?? "" });
    const ev = await t.ok(t.ctx(), getEvent, { eventId: t.seeded.pickupId });
    expect(ev.rsvps.find((r) => r.name === "Jordan")?.status).toBe("in");
  });
});

describe("what a player link can run", () => {
  it("refuses every command not marked for players", async () => {
    for (const cmd of allCommands().filter((c) => !c.forPlayers)) {
      const r = await execute(jordan, cmd, {} as never);
      expect(r, cmd.name).toMatchObject({ ok: false, error: { code: "forbidden" } });
    }
  });

  it("keeps player-only commands out of the agent tool list but findable by name", () => {
    const tools = new Set(allCommands().map((c) => c.name));
    for (const c of playerOnlyCommands()) {
      expect(tools.has(c.name)).toBe(false);
      expect(c.forPlayers).toBe(true);
      expect(getCommand(c.name)).toBe(c);
    }
  });
});

describe("player links", () => {
  it("issues a link that resolves to its person", async () => {
    const { preview } = await confirm(t.ctx(), issuePlayerLink, { person: "Omar" });
    expect(preview.summary).toBe("Create a player link for Omar.");
    const { links } = await t.ok(t.ctx(), getPlayerLink, { person: "Omar" });
    const token = links[0]?.url.split("/p/")[1] ?? "";
    expect((await resolvePlayerLink(t.db, LINK_SECRET, token))?.name).toBe("Omar");
  });

  it("rotating replaces the old link, and can't be undone", async () => {
    const old = (await tokenOf(t.seeded.people.jordan)) ?? "";
    expect((await resolvePlayerLink(t.db, LINK_SECRET, old))?.name).toBe("Jordan");
    const { preview } = await confirm(t.ctx(), issuePlayerLink, { person: "Jordan" });
    expect(preview.summary).toMatch(/old link stops working/);
    expect(await resolvePlayerLink(t.db, LINK_SECRET, old)).toBeNull();
    const fresh = (await tokenOf(t.seeded.people.jordan)) ?? "";
    expect((await resolvePlayerLink(t.db, LINK_SECRET, fresh))?.name).toBe("Jordan");

    // An undo would bring back a link replaced because it leaked.
    const [last] = (await t.ok(t.ctx(), listActivity, {})).entries;
    expect((await t.err(t.ctx(), undo, { activityId: last?.id ?? "" })).code).toBe("rejected");
    expect(await resolvePlayerLink(t.db, LINK_SECRET, old)).toBeNull();
  });

  it("replacing or turning off a link stops its calendar feed, and unlinks a claim only when asked", async () => {
    await t.ok(jordan, setMyCalendarFeed, {});
    await t.db.insert(s.user).values({ id: "u-jordan", name: "Jordan", email: "jordan@example.test" });
    await t.db.update(s.people).set({ userId: "u-jordan" }).where(eq(s.people.id, t.seeded.people.jordan));

    const replaced = await confirm(t.ctx(), issuePlayerLink, { person: "Jordan" });
    expect(replaced.preview.summary).toMatch(/calendar subscription from it stops too/);
    expect(replaced.preview.summary).toMatch(/keeps access \(at \/me\)\. Unlink it too/);
    let row = await t.db.query.people.findFirst({ where: eq(s.people.id, t.seeded.people.jordan) });
    expect(row).toMatchObject({ calendarToken: null, userId: "u-jordan" });

    const off = await confirm(t.ctx(), revokePlayerLink, { person: "Jordan", unlinkAccount: true });
    expect(off.preview.summary).toMatch(/is unlinked too/);
    expect(off.result).toMatchObject({ hasPlayerLink: false, accountUnlinked: true });
    row = await t.db.query.people.findFirst({ where: eq(s.people.id, t.seeded.people.jordan) });
    expect(row).toMatchObject({ playerToken: null, userId: null });
  });

  it("revoking stops the link at once", async () => {
    const old = (await tokenOf(t.seeded.people.jordan)) ?? "";
    await confirm(t.ctx(), revokePlayerLink, { person: "Jordan" });
    expect(await resolvePlayerLink(t.db, LINK_SECRET, old)).toBeNull();
    expect((await t.err(t.ctx(), getPlayerLink, { person: "Jordan" })).hint).toMatch(/issue_player_link/);
    expect((await t.err(t.ctx(), revokePlayerLink, { person: "Jordan" })).code).toBe("rejected");
  });

  it("stops working while the person is archived", async () => {
    const token = (await tokenOf(t.seeded.people.jordan)) ?? "";
    await t.ok(t.ctx(), archivePerson, { person: "Jordan" });
    expect(await resolvePlayerLink(t.db, LINK_SECRET, token)).toBeNull();
  });

  it("needs admin to read or change links", async () => {
    const agent = t.agent(["read", "rsvp", "lineup", "schedule", "money"]);
    expect((await t.err(agent, getPlayerLink, {})).code).toBe("forbidden");
    expect((await t.err(agent, issuePlayerLink, { person: "Omar" })).code).toBe("forbidden");
  });

  it("rejects tampered, foreign and malformed tokens before touching the database", async () => {
    const token = (await tokenOf(t.seeded.people.jordan)) ?? "";
    const [nonce, sig] = token.split(".") as [string, string];
    const flipped = `${nonce}.${sig.startsWith("A") ? "B" : "A"}${sig.slice(1)}`;
    expect(verifyPlayerLinkToken(LINK_SECRET, token)).toBe(nonce);
    expect(verifyPlayerLinkToken(LINK_SECRET, flipped)).toBeNull();
    expect(verifyPlayerLinkToken("another-secret-another-secret-another", token)).toBeNull();
    for (const bad of ["", nonce, `${nonce}.`, "../../etc/passwd", `${nonce}.${sig}x`])
      expect(verifyPlayerLinkToken(LINK_SECRET, bad)).toBeNull();
  });
});

describe("crew settings", () => {
  it("changes the default RSVP mode, which events without their own follow", async () => {
    expect((await t.ok(t.ctx(), getCrew, {})).rsvpMode).toBe("organizer");
    const crew = await t.ok(t.ctx(), updateCrew, { rsvpMode: "players" });
    expect(crew).toMatchObject({ rsvpMode: "players", playerLinks: 12 });
    // Snowball's series and event set no mode, so it now follows the crew.
    const v = await t.ok(jordan, getPlayerView, {});
    expect(v.events.find((e) => e.id === t.seeded.tournamentId)).toMatchObject({ canRsvp: true });
    // The league says "organizer" itself, so it doesn't move.
    expect(v.events.find((e) => e.id === t.seeded.thursdayId)).toMatchObject({ canRsvp: false });
  });

  it("is admin only, and shows organizer emails only to admin", async () => {
    expect((await t.err(t.agent(["read", "schedule"]), updateCrew, { name: "X" })).code).toBe("forbidden");
    const plain = await t.ok(t.agent(["read"]), getCrew, {});
    expect(plain.organizers[0]).toEqual({ id: "user-maya", name: "Maya", role: "owner", isYou: true });
    expect(plain.openInvites).toBeUndefined();
    expect((await t.ok(t.ctx(), getCrew, {})).organizers[0]?.email).toBe("maya@example.test");
  });
});
