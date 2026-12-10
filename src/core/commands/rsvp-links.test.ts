import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import * as s from "@/db/schema";
import { playerLinkToken, resolveRsvpLink, rsvpLinkToken, verifyPlayerLinkToken } from "../player-links";
import { LINK_SCOPES, type AnyCommand, type CommandContext } from "./core";
import { updateCrew } from "./crew";
import { getEvent, updateEvent } from "./events";
import { execute, type InputOf, type OutputOf } from "./execute";
import { draftChatUpdate, listActivity } from "./feed";
import { createPerson } from "./people";
import { getPlayerView, setMyRsvp } from "./players";
import { allCommands, getCommand, linkOnlyCommands } from "./registry";
import { answerByLink, getRsvpLink, getRsvpLinkView, issueRsvpLink, joinByLink, revokeRsvpLink } from "./rsvp-links";
import { setRsvps } from "./rsvps";
import { updateSeries } from "./series";
import { LINK_SECRET, NOW, setup } from "./testing";
import { undo } from "./undo";

let t: Awaited<ReturnType<typeof setup>>;
let gymId: string;
let leagueId: string;
beforeEach(async () => {
  t = await setup();
  const series = await t.db.select().from(s.series);
  gymId = series.find((x) => x.name === "Lincoln HS open gym")?.id ?? "";
  leagueId = series.find((x) => x.name === "Coed 6s Winter")?.id ?? "";
});

async function confirm<C extends AnyCommand>(c: CommandContext, cmd: C, input: InputOf<C>) {
  const preview = await execute(c, cmd, input);
  if (!preview.ok || preview.status !== "preview") throw new Error(`expected a preview: ${JSON.stringify(preview)}`);
  const done = await execute(c, cmd, input, { confirmToken: preview.confirmToken });
  if (!done.ok || done.status !== "done") throw new Error(`confirm failed: ${JSON.stringify(done)}`);
  return { preview, result: done.result as OutputOf<C> };
}

/** What /r/<token> runs as (see src/lib/rsvp-link.ts). */
const onLink = (kind: "event" | "series", id: string) =>
  t.ctx({ actor: { kind: "link", link: { kind, id } }, scopes: LINK_SCOPES });

/** The token: the last segment of /r/<slug>/<token> (or of an old /r/<token>). */
const tokenFromUrl = (url: string | null) => url?.split("/").at(-1) ?? "";

describe("always on (ADR 0018), and replacing", () => {
  it("every event, series and the crew has a link, with a readable name, made the first time it's asked for", async () => {
    // The demo league and crew have no nonce yet: asking makes one, and asking again gives the same link.
    const [before] = await t.db.select().from(s.series).where(eq(s.series.id, leagueId));
    expect(before?.rsvpLinkToken).toBeNull();
    const league = await t.ok(t.ctx(), getRsvpLink, { seriesId: leagueId });
    expect(league).toEqual({ kind: "series", id: leagueId, title: "Coed 6s Winter", url: expect.any(String) });
    expect(league.url).toMatch(/\/r\/coed-6s-winter\/[\w-]+\.[\w-]+$/);
    expect((await t.ok(t.ctx(), getRsvpLink, { seriesId: leagueId })).url).toBe(league.url);
    expect(await resolveRsvpLink(t.db, LINK_SECRET, tokenFromUrl(league.url))).toMatchObject({
      kind: "series",
      id: leagueId,
    });

    const crew = await t.ok(t.ctx(), getRsvpLink, { crew: true });
    expect(crew.url).toMatch(/\/r\/thursday-crew\/[\w-]+\.[\w-]+$/);
    const ev = await t.ok(t.ctx(), getRsvpLink, { eventId: t.seeded.thursdayId });
    expect(ev.url).toMatch(/\/r\/week-\d+[\w-]*-[a-z]{3}-\d{1,2}\/[\w-]+\.[\w-]+$/);
    // Making it isn't an edit: nothing in Activity.
    expect((await t.ok(t.ctx(), listActivity, {})).entries.some((e) => e.command === "get_rsvp_link")).toBe(false);
  });

  it("keeps working under a stale name and without one", async () => {
    const url = (await t.ok(t.ctx(), getRsvpLink, { seriesId: gymId })).url ?? "";
    await t.ok(t.ctx(), updateSeries, { seriesId: gymId, name: "Tuesday open gym" });
    const renamed = (await t.ok(t.ctx(), getRsvpLink, { seriesId: gymId })).url ?? "";
    expect(renamed).toMatch(/\/r\/tuesday-open-gym\//);
    // Same token, so the old URL (and the bare /r/<token> form) still open it.
    expect(tokenFromUrl(renamed)).toBe(tokenFromUrl(url));
    expect(await resolveRsvpLink(t.db, LINK_SECRET, tokenFromUrl(url))).toMatchObject({ id: gymId });
  });

  it("an archived series' link is off", async () => {
    const url = (await t.ok(t.ctx(), getRsvpLink, { seriesId: gymId })).url;
    await t.db.update(s.series).set({ archivedAt: NOW }).where(eq(s.series.id, gymId));
    expect((await t.ok(t.ctx(), getRsvpLink, { seriesId: gymId })).url).toBeNull();
    expect(await resolveRsvpLink(t.db, LINK_SECRET, tokenFromUrl(url))).toBeNull();
  });

  it("replaces a link that leaked; can't be undone", async () => {
    const first = (await t.ok(t.ctx(), getRsvpLink, { eventId: t.seeded.pickupId })).url;
    const made = await confirm(t.ctx(), issueRsvpLink, { eventId: t.seeded.pickupId });
    expect(made.preview.summary).toMatch(/^Replace the RSVP link for Saturday 4s/);
    const second = (await t.ok(t.ctx(), getRsvpLink, { eventId: t.seeded.pickupId })).url;
    expect(second).not.toBe(first);
    expect(await resolveRsvpLink(t.db, LINK_SECRET, tokenFromUrl(first))).toBeNull();
    expect(await resolveRsvpLink(t.db, LINK_SECRET, tokenFromUrl(second))).toMatchObject({
      kind: "event",
      id: t.seeded.pickupId,
    });

    // Undo would bring back a link replaced because it leaked.
    const [entry] = (await t.ok(t.ctx(), listActivity, {})).entries;
    expect(entry?.summary).toBe("Replaced the RSVP link for Saturday 4s");
    expect((await t.err(t.ctx(), undo, { activityId: entry?.id ?? "" })).code).toBe("rejected");
  });

  it("revoke_rsvp_link is deprecated: it replaces the link instead of turning it off", async () => {
    const first = (await t.ok(t.ctx(), getRsvpLink, { eventId: t.seeded.pickupId })).url;
    const r = await confirm(t.ctx(), revokeRsvpLink, { eventId: t.seeded.pickupId });
    expect(r.result).toMatchObject({ hasRsvpLink: true, replaced: true });
    expect(await resolveRsvpLink(t.db, LINK_SECRET, tokenFromUrl(first))).toBeNull();
    const second = (await t.ok(t.ctx(), getRsvpLink, { eventId: t.seeded.pickupId })).url;
    expect(second).not.toBeNull();
    expect(second).not.toBe(first);
  });

  it("needs admin, and one of eventId or seriesId", async () => {
    expect((await t.err(t.agent(["read", "rsvp"]), getRsvpLink, { eventId: t.seeded.pickupId })).code).toBe(
      "forbidden",
    );
    expect((await t.err(t.agent(["read", "schedule"]), issueRsvpLink, { seriesId: gymId })).code).toBe("forbidden");
    expect((await t.err(t.ctx(), getRsvpLink, {})).code).toBe("invalid_input");
    expect((await t.err(t.ctx(), getRsvpLink, { eventId: t.seeded.pickupId, seriesId: gymId })).code).toBe(
      "invalid_input",
    );
  });

  it("signs event, series and player links apart, so none passes for another", async () => {
    await confirm(t.ctx(), issueRsvpLink, { eventId: t.seeded.pickupId });
    const [ev] = await t.db.select().from(s.events).where(eq(s.events.id, t.seeded.pickupId));
    const nonce = ev?.rsvpLinkToken ?? "";
    expect(nonce).not.toBe("");
    // The same nonce signed as a series link or a player link opens nothing.
    expect(await resolveRsvpLink(t.db, LINK_SECRET, rsvpLinkToken(LINK_SECRET, "series", nonce))).toBeNull();
    expect(verifyPlayerLinkToken(LINK_SECRET, rsvpLinkToken(LINK_SECRET, "event", nonce))).toBeNull();
    expect(await resolveRsvpLink(t.db, LINK_SECRET, playerLinkToken(LINK_SECRET, nonce))).toBeNull();
    expect(
      await resolveRsvpLink(t.db, "another-secret-another-secret-another", rsvpLinkToken(LINK_SECRET, "event", nonce)),
    ).toBeNull();
  });
});

describe("what a shared link shows", () => {
  it("an event link: the event, who's in, and every name to pick from when there's no roster", async () => {
    const v = await t.ok(onLink("event", t.seeded.pickupId), getRsvpLinkView, {});
    expect(v.link).toEqual({ kind: "event", id: t.seeded.pickupId, title: "Saturday 4s" });
    expect(v.me).toBeNull();
    expect(v.open).toBe(true);
    expect(v.events).toHaveLength(1);
    expect(v.events[0]).toMatchObject({ canRsvp: true, myStatus: null, capacity: 8 });
    expect(v.events[0]?.whoIsIn).toContain("Priya");
    // No roster on a one-off pickup: the whole crew can pick their name.
    const crew = await t.db.select().from(s.people).where(eq(s.people.crewId, t.seeded.crewId));
    expect(v.people).toHaveLength(crew.filter((p) => !p.archivedAt).length);
  });

  it("lists people who answered lately first, then everyone else by name (Q9)", async () => {
    const zed = await t.ok(t.ctx(), createPerson, { name: "Zed" });
    const aaron = await t.ok(t.ctx(), createPerson, { name: "Aaron" });
    const v = await t.ok(onLink("event", t.seeded.pickupId), getRsvpLinkView, {});
    expect(v.people.slice(-2).map((p) => [p.name, p.recent])).toEqual([
      ["Aaron", false],
      ["Zed", false],
    ]);
    expect(v.people[0]?.recent).toBe(true);
    // Answering moves someone up into the recent group.
    await t.ok(onLink("event", t.seeded.pickupId), answerByLink, {
      person: aaron.id,
      eventId: t.seeded.pickupId,
      status: "maybe",
    });
    const after = (await t.ok(t.ctx(), getRsvpLinkView, { eventId: t.seeded.pickupId })).people;
    const at = after.findIndex((p) => p.id === aaron.id);
    expect(after[at]?.recent).toBe(true);
    expect(after.slice(0, at).every((p) => p.recent)).toBe(true);
    expect(after.at(-1)).toMatchObject({ id: zed.id, recent: false });
  });

  it("a series link lists the whole rest of the series, however far out", async () => {
    const [first] = await t.db.select().from(s.events).where(eq(s.events.seriesId, leagueId));
    if (!first) throw new Error("no league event");
    const farOut = new Date(NOW.getTime() + 200 * 86_400_000);
    const [late] = await t.db
      .insert(s.events)
      .values({ ...first, id: undefined, rsvpLinkToken: null, title: "Playoffs", startsAt: farOut, endsAt: null })
      .returning();
    const v = await t.ok(onLink("series", leagueId), getRsvpLinkView, {});
    expect(v.events.at(-1)).toMatchObject({ id: late?.id, title: "Playoffs" });
  });

  it("a series link: its upcoming events, and the roster plus anyone who answered", async () => {
    const v = await t.ok(onLink("series", leagueId), getRsvpLinkView, {});
    expect(v.events.length).toBeGreaterThan(1);
    expect(v.events.every((e) => e.series === "Coed 6s Winter")).toBe(true);
    expect(new Date(v.events[0]?.startsAt ?? 0).getTime()).toBeGreaterThan(NOW.getTime() - 3 * 3600_000);
    // Anyone can answer on a link (ADR 0018), the league too.
    expect(v.open).toBe(true);
    expect(v.events.some((e) => e.canRsvp)).toBe(true);
    const names = v.people.map((p) => p.name);
    expect(names).toContain("Jordan");
    expect(names).not.toContain("Marcus"); // pickup regular, not on the league roster
  });

  it("shows the picked person's answers, never their own money or anyone's notes", async () => {
    await t.ok(t.ctx(), setRsvps, {
      eventId: t.seeded.pickupId,
      rsvps: [{ person: "Priya", status: "in", note: "private knee note" }],
    });
    const v = await t.ok(onLink("event", t.seeded.pickupId), getRsvpLinkView, { person: t.seeded.people.jordan });
    expect(v.me).toMatchObject({ id: t.seeded.people.jordan, greeting: "Jordan" });
    expect(v.events[0]).toMatchObject({ myStatus: "in" });
    const json = JSON.stringify(v);
    expect(json).not.toContain("private knee note");
    expect(json).not.toMatch(/phone|paymentHandle|lineupCategory|money/);
  });

  it("a link only shows its own event or series", async () => {
    const e = await t.err(onLink("event", t.seeded.pickupId), getRsvpLinkView, { eventId: t.seeded.thursdayId });
    expect(e.code).toBe("forbidden");
  });

  it("organizers and agents preview it by naming the event or series", async () => {
    const v = await t.ok(t.agent(["read"]), getRsvpLinkView, { seriesId: gymId, person: t.seeded.people.sam });
    expect(v.open).toBe(true);
    expect(v.events[0]).toMatchObject({ myStatus: "in" });
  });
});

describe("answering on a shared link", () => {
  it("answers as the picked person, marked as their own answer, and an organizer can undo it", async () => {
    const link = onLink("event", t.seeded.pickupId);
    const r = await t.ok(link, answerByLink, {
      person: t.seeded.people.sam,
      eventId: t.seeded.pickupId,
      status: "in",
      note: "bringing a ball",
    });
    expect(r).toEqual({ status: "in", waitlisted: false });
    const ev = await t.ok(t.ctx(), getEvent, { eventId: t.seeded.pickupId });
    expect(ev.rsvps.find((x) => x.name === "Sam")).toMatchObject({
      status: "in",
      setBy: "player",
      note: "bringing a ball",
    });

    const [entry] = (await t.ok(t.ctx(), listActivity, {})).entries;
    expect(entry).toMatchObject({ actor: "Shared RSVP link", actorKind: "link", summary: "Saturday 4s: Sam in" });
    await t.ok(t.ctx(), undo, { activityId: entry?.id ?? "" });
    const after = await t.ok(t.ctx(), getEvent, { eventId: t.seeded.pickupId });
    expect(after.rsvps.find((x) => x.name === "Sam")?.status).toBe("invited");
  });

  it("puts 'in' on a full event on the waitlist", async () => {
    const link = onLink("event", t.seeded.pickupId);
    await t.ok(link, answerByLink, { person: t.seeded.people.sam, eventId: t.seeded.pickupId, status: "in" });
    await t.ok(link, answerByLink, { person: t.seeded.people.alex, eventId: t.seeded.pickupId, status: "in" });
    const r = await t.ok(link, answerByLink, {
      person: t.seeded.people.lena,
      eventId: t.seeded.pickupId,
      status: "in",
    });
    expect(r).toEqual({ status: "waitlist", waitlisted: true });
  });

  it("answers any event of a series link, and only those", async () => {
    const link = onLink("series", gymId);
    const v = await t.ok(link, getRsvpLinkView, {});
    const second = v.events[1];
    if (!second) throw new Error("expected several open gym nights");
    await t.ok(link, answerByLink, { person: t.seeded.people.jordan, eventId: second.id, status: "maybe" });
    const seen = await t.ok(link, getRsvpLinkView, { person: t.seeded.people.jordan });
    expect(seen.events[1]?.myStatus).toBe("maybe");

    const other = await t.err(link, answerByLink, {
      person: t.seeded.people.jordan,
      eventId: t.seeded.pickupId,
      status: "in",
    });
    expect(other.code).toBe("not_found");
  });

  it("answers any game until it starts or RSVPs close, even where the crew once had organizers record RSVPs", async () => {
    // The demo crew and league are stored as "organizer": that setting is retired (ADR 0018).
    const league = await t.ok(onLink("event", t.seeded.thursdayId), answerByLink, {
      person: t.seeded.people.jordan,
      eventId: t.seeded.thursdayId,
      status: "in",
    });
    expect(league.status).toBe("in");

    const closed = await t.err(
      t.ctx({
        actor: { kind: "link", link: { kind: "event", id: t.seeded.pickupId } },
        scopes: LINK_SCOPES,
        now: new Date(NOW.getTime() + 10 * 86_400_000),
      }),
      answerByLink,
      { person: t.seeded.people.sam, eventId: t.seeded.pickupId, status: "in" },
    );
    expect(closed.code).toBe("rejected");
  });

  it("refuses archived people and people from other crews", async () => {
    const e = await t.err(onLink("event", t.seeded.pickupId), answerByLink, {
      person: "someone-else",
      eventId: t.seeded.pickupId,
      status: "in",
    });
    expect(e.code).toBe("rejected");
  });

  it("can't run anything but its own commands", async () => {
    const link = onLink("event", t.seeded.pickupId);
    expect(
      (await t.err(link, setRsvps, { eventId: t.seeded.pickupId, rsvps: [{ person: "Sam", status: "in" }] })).code,
    ).toBe("forbidden");
    // Not the player commands either: picking a name mustn't open that person's player view.
    expect((await t.err(link, getPlayerView, { person: t.seeded.people.jordan })).code).toBe("forbidden");
    expect((await t.err(link, setMyRsvp, { eventId: t.seeded.pickupId, status: "in" })).code).toBe("forbidden");
    expect((await t.err(link, updateEvent, { eventId: t.seeded.pickupId, title: "x" })).code).toBe("forbidden");
  });

  it("is link-only: not an agent tool, and refuses organizers", async () => {
    const names = allCommands().map((c) => c.name);
    expect(names).toEqual(
      expect.arrayContaining(["get_rsvp_link", "issue_rsvp_link", "revoke_rsvp_link", "get_rsvp_link_view"]),
    );
    for (const c of linkOnlyCommands()) {
      expect(names).not.toContain(c.name);
      expect(getCommand(c.name)).toBe(c);
    }
    const e = await t.err(t.ctx(), answerByLink, {
      person: t.seeded.people.sam,
      eventId: t.seeded.pickupId,
      status: "in",
    });
    expect(e.code).toBe("forbidden");
  });
});

describe("adding a name on a shared link", () => {
  it("adds a new person, who can then answer; undo archives them", async () => {
    const link = onLink("event", t.seeded.pickupId);
    const r = await t.ok(link, joinByLink, { name: "  Kai   Lee " });
    expect(r).toMatchObject({ person: { name: "Kai Lee" }, created: true });
    await t.ok(link, answerByLink, { person: r.person.id, eventId: t.seeded.pickupId, status: "maybe" });
    const v = await t.ok(link, getRsvpLinkView, {});
    expect(v.people.map((p) => p.name)).toContain("Kai Lee");

    const entries = (await t.ok(t.ctx(), listActivity, {})).entries;
    const joined = entries.find((e) => e.command === "join_by_link");
    expect(joined?.summary).toBe("Kai Lee added their name on the link for Saturday 4s");
    await t.ok(t.ctx(), undo, { activityId: entries.find((e) => e.command === "answer_by_link")?.id ?? "" });
    await t.ok(t.ctx(), undo, { activityId: joined?.id ?? "" });
    const [kai] = await t.db.select().from(s.people).where(eq(s.people.id, r.person.id));
    expect(kai?.archivedAt).not.toBeNull();
  });

  it("picks an existing person with that name or nickname instead of adding a duplicate", async () => {
    const link = onLink("series", gymId);
    const before = (await t.db.select().from(s.people)).length;
    const r = await t.ok(link, joinByLink, { name: "jordan" });
    expect(r).toEqual({ person: { id: t.seeded.people.jordan, name: "Jordan" }, created: false, restored: false });
    expect((await t.db.select().from(s.people)).length).toBe(before);
  });

  it("brings back an archived person with that name instead of adding a second one; undo archives them again", async () => {
    const jordan = t.seeded.people.jordan;
    await t.db.update(s.people).set({ archivedAt: NOW, userId: null }).where(eq(s.people.id, jordan));
    const before = (await t.db.select().from(s.people)).length;
    const link = onLink("series", gymId);
    const r = await t.ok(link, joinByLink, { name: "Jordan" });
    expect(r).toEqual({ person: { id: jordan, name: "Jordan" }, created: false, restored: true });
    expect((await t.db.select().from(s.people)).length).toBe(before);
    const [back] = await t.db.select().from(s.people).where(eq(s.people.id, jordan));
    expect(back?.archivedAt).toBeNull();
    const entry = (await t.ok(t.ctx(), listActivity, {})).entries.find((e) => e.command === "join_by_link");
    expect(entry?.summary).toBe("Jordan came back on the Lincoln HS open gym link");
    await t.ok(t.ctx(), undo, { activityId: entry?.id ?? "" });
    const [again] = await t.db.select().from(s.people).where(eq(s.people.id, jordan));
    expect(again?.archivedAt).not.toBeNull();
  });

  it("refuses spammy names, and links where nobody can answer", async () => {
    const link = onLink("event", t.seeded.pickupId);
    expect((await t.err(link, joinByLink, { name: "visit www.example.com" })).code).toBe("invalid_input");
    expect((await t.err(link, joinByLink, { name: "x" })).code).toBe("invalid_input");
    await t.db.update(s.events).set({ status: "cancelled" }).where(eq(s.events.id, t.seeded.pickupId));
    const cancelled = await t.err(onLink("event", t.seeded.pickupId), joinByLink, { name: "Kai" });
    expect(cancelled.code).toBe("rejected");
  });
});

describe("in the chat update draft", () => {
  it("ends with the event's own link, for callers with admin", async () => {
    const pickup = await t.ok(t.ctx(), draftChatUpdate, { eventId: t.seeded.pickupId });
    const url = (await t.ok(t.ctx(), getRsvpLink, { eventId: t.seeded.pickupId })).url;
    expect(pickup.text.split("\n").at(-1)).toBe(`RSVP: ${url}`);
    expect(pickup.rsvpUrl).toBe(url);
    // Without admin the draft leaves the link out.
    const agent = await t.ok(t.agent(["read"]), draftChatUpdate, { eventId: t.seeded.thursdayId });
    expect(agent.text).not.toContain("RSVP:");

    // A league night too: every event has its own link, made the first time it's needed (ADR 0018).
    const league = await t.ok(t.ctx(), draftChatUpdate, { eventId: t.seeded.thursdayId });
    const leagueUrl = (await t.ok(t.ctx(), getRsvpLink, { eventId: t.seeded.thursdayId })).url;
    expect(league.rsvpUrl).toBe(leagueUrl);
    expect(league.text).toContain(`RSVP: ${leagueUrl}`);
  });

  it("can be one short line and the link (details: false)", async () => {
    const short = await t.ok(t.ctx(), draftChatUpdate, { eventId: t.seeded.pickupId, details: false });
    const url = (await t.ok(t.ctx(), getRsvpLink, { eventId: t.seeded.pickupId })).url ?? "";
    const lines = short.text.split("\n");
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatch(/^Saturday 4s · /);
    expect(lines[1]).toBe(`In or out? Tap your name: ${url}`);
    expect(short.text).not.toContain("Priya");
  });
});

describe("the crew link (ADR 0014)", () => {
  const crewLink = () =>
    t.ctx({ actor: { kind: "link", link: { kind: "crew", id: t.seeded.crewId } }, scopes: LINK_SCOPES });

  it("is read and replaced like the others, with crew: true", async () => {
    const url = (await t.ok(t.ctx(), getRsvpLink, { crew: true })).url;
    expect(await resolveRsvpLink(t.db, LINK_SECRET, tokenFromUrl(url))).toMatchObject({
      kind: "crew",
      id: t.seeded.crewId,
    });
    // A crew token can't pass as an event or series link.
    expect(tokenFromUrl(url)).not.toBe(rsvpLinkToken(LINK_SECRET, "event", tokenFromUrl(url).split(".")[0] ?? ""));
    const replaced = await confirm(t.ctx(), issueRsvpLink, { crew: true });
    expect(replaced.preview.summary).toMatch(
      /^Replace the RSVP link for Thursday Crew: every game in the next 30 days/,
    );
    expect(await resolveRsvpLink(t.db, LINK_SECRET, tokenFromUrl(url))).toBeNull();
    expect((await t.err(t.ctx(), getRsvpLink, { crew: true, eventId: t.seeded.pickupId })).code).toBe("invalid_input");
  });

  it("lists the crew's upcoming games, minus hidden events and series, to the whole crew", async () => {
    const v = await t.ok(crewLink(), getRsvpLinkView, {});
    expect(v.link).toMatchObject({ kind: "crew", title: "Thursday Crew" });
    const titles = v.events.map((e) => e.title);
    expect(titles).toContain("Saturday 4s");
    expect(titles).toContain("Lincoln HS open gym");
    // League nights too: there's no "organizers record RSVPs" anymore (ADR 0018).
    expect(v.events.some((e) => e.series === "Coed 6s Winter")).toBe(true);
    const crew = await t.db.select().from(s.people).where(eq(s.people.crewId, t.seeded.crewId));
    expect(v.people).toHaveLength(crew.filter((p) => !p.archivedAt).length);

    await t.ok(t.ctx(), updateEvent, { eventId: t.seeded.pickupId, hideFromCrewLink: true });
    await t.ok(t.ctx(), updateSeries, { seriesId: gymId, hideFromCrewLink: true });
    const hidden = await t.ok(crewLink(), getRsvpLinkView, {});
    expect(hidden.events.map((e) => e.title)).not.toContain("Saturday 4s");
    expect(hidden.events.map((e) => e.title)).not.toContain("Lincoln HS open gym");
    // Hidden events still work on their own links.
    expect((await t.ok(onLink("event", t.seeded.pickupId), getRsvpLinkView, {})).events).toHaveLength(1);
    await t.ok(onLink("event", t.seeded.pickupId), answerByLink, {
      person: t.seeded.people.lena,
      eventId: t.seeded.pickupId,
      status: "in",
    });
    expect(
      (
        await t.err(crewLink(), answerByLink, {
          person: t.seeded.people.lena,
          eventId: t.seeded.pickupId,
          status: "out",
        })
      ).code,
    ).toBe("not_found");
  });

  it("answers its games; once a name is picked it shows that person's games, like their player link", async () => {
    const before = await t.ok(crewLink(), getRsvpLinkView, {});
    const league = before.events.filter((e) => e.series === "Coed 6s Winter");
    expect(league.length).toBeGreaterThan(0);
    // Marcus isn't on the league roster: picked, he sees the pickup and open gym but not league nights.
    const asMarcus = await t.ok(crewLink(), getRsvpLinkView, { person: t.seeded.people.marcus });
    expect(asMarcus.events.some((e) => e.series === "Coed 6s Winter")).toBe(false);
    expect(asMarcus.events.some((e) => e.title === "Saturday 4s")).toBe(true);
    const leagueGame = league.find((e) => e.canRsvp)?.id ?? "";
    expect(
      (await t.err(crewLink(), answerByLink, { person: t.seeded.people.marcus, eventId: leagueGame, status: "in" }))
        .code,
    ).toBe("not_found");
    // Jordan is on the roster.
    const r = await t.ok(crewLink(), answerByLink, {
      person: t.seeded.people.jordan,
      eventId: leagueGame,
      status: "in",
    });
    expect(r.status).toBe("in");
    // A crew link can't name another link's event or series.
    expect((await t.err(crewLink(), getRsvpLinkView, { seriesId: leagueId })).code).toBe("forbidden");
  });
});

describe("retired RSVP mode (ADR 0018)", () => {
  it("an agent that still passes rsvpMode isn't refused; it's dropped, and outputs no longer have it", async () => {
    // Spread, so TypeScript allows a key the commands no longer declare (z.object strips it).
    const legacy = { rsvpMode: "organizer" };
    const crew = await t.ok(t.ctx(), updateCrew, { name: "Thursday Crew", ...legacy });
    expect(crew).not.toHaveProperty("rsvpMode");
    const series = await t.ok(t.ctx(), updateSeries, { seriesId: gymId, ...legacy });
    expect(series).not.toHaveProperty("rsvpMode");
    const ev = await t.ok(t.ctx(), updateEvent, { eventId: t.seeded.pickupId, ...legacy });
    expect(ev).not.toHaveProperty("rsvpMode");
    expect(ev).not.toHaveProperty("rsvpModeOverride");
    // Nothing changed, so nothing to undo.
    const edits = (await t.ok(t.ctx(), listActivity, {})).entries.filter((e) => e.command.startsWith("update_"));
    expect(edits).toEqual([]);
    await t.ok(onLink("event", t.seeded.pickupId), answerByLink, {
      person: t.seeded.people.sam,
      eventId: t.seeded.pickupId,
      status: "in",
    });
  });
});
