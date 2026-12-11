import { createECDH, randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as s from "@/db/schema";
import { claimPlayerLink } from "./account";
import {
  answerPlayerInvite,
  getProfile,
  hideAccount,
  hideInviter,
  listHidden,
  listMyInvites,
  loadPlayedWith,
  setAccountCalendarFeed,
  unhideAccount,
  updateProfile,
} from "./community";
import { guessOnList, invitePlayer, revokePlayerInvite, suggestPeople } from "./commands/community";
import { getCrew, updateCrew } from "./commands/crew";
import { execute } from "./commands/execute";
import { createPerson, getPerson } from "./commands/people";
import { setRsvps } from "./commands/rsvps";
import { LINK_SECRET, MAYA_USER, NOW, setup } from "./commands/testing";
import { undo } from "./commands/undo";
import { playerLinkToken, resolveAccountCalendarFeed } from "./player-links";
import { deliverInviteNotices, deliverPending, saveAccountPushSubscription } from "./push";
import { generateVapidKeys, type VapidKeys } from "./webpush";

let t: Awaited<ReturnType<typeof setup>>;
beforeEach(async () => {
  t = await setup();
  vi.stubEnv("PLAYER_LINK_SECRET", LINK_SECRET);
});

const DAY = 86_400_000;
const SAM = "user-sam";
const ALEX = "user-alex";

async function account(id: string, name: string) {
  await t.db.insert(s.user).values({ id, name, email: `${id}@example.test` });
}
async function crew(name: string, owner: string, more: Partial<typeof s.crews.$inferInsert> = {}) {
  const [c] = await t.db
    .insert(s.crews)
    .values({ name, timezone: "America/Chicago", ...more })
    .returning();
  if (!c) throw new Error("no crew");
  await t.db.insert(s.crewMembers).values({ crewId: c.id, userId: owner, role: "owner" });
  return c.id;
}
async function person(crewId: string, name: string, userId: string | null = null, more = {}) {
  const [p] = await t.db
    .insert(s.people)
    .values({ crewId, name, userId, ...more })
    .returning();
  if (!p) throw new Error("no person");
  return p.id;
}
async function game(crewId: string, startsAt: Date, ins: string[], status: "scheduled" | "cancelled" = "scheduled") {
  const [e] = await t.db
    .insert(s.events)
    .values({ crewId, kind: "pickup", title: "Tuesday game", format: "6s_rec", startsAt, status })
    .returning();
  if (!e) throw new Error("no event");
  for (const personId of ins)
    await t.db.insert(s.rsvps).values({ eventId: e.id, personId, status: "in", setBy: "organizer" });
  return e.id;
}

/**
 * Tuesday coed, run by Alex: Maya and Sam both played there (both linked to accounts). Maya also runs the
 * demo crew, where Sam isn't. So in the demo crew, Maya may be shown Sam.
 */
async function tuesdayCoed() {
  await account(SAM, "Sam Rivera");
  await account(ALEX, "Alex");
  const tue = await crew("Tuesday coed", ALEX);
  const maya = await person(tue, "Maya", MAYA_USER);
  const sam = await person(tue, "Sam Rivera", SAM, { positions: ["OH"] });
  const games = [
    await game(tue, new Date(NOW.getTime() - 10 * DAY), [maya, sam]),
    await game(tue, new Date(NOW.getTime() - 40 * DAY), [maya, sam]),
  ];
  return { tue, maya, sam, games };
}

describe("profiles", () => {
  it("defaults to the account name and findable until saved", async () => {
    await account(SAM, "Sam Rivera");
    expect(await getProfile(t.db, SAM)).toMatchObject({
      displayName: "Sam Rivera",
      findable: "played_with",
      positions: [],
      saved: false,
    });
  });

  it("carries the name and payment handle to the account's people, where the crew allows", async () => {
    const { tue, sam } = await tuesdayCoed();
    const beach = await crew("Beach 2s", ALEX);
    const beachSam = await person(beach, "Sammy", SAM, { paymentHandle: "Venmo @crew-typed" });
    // Someone else in Tuesday coed already goes by the new name: Sam keeps theirs there.
    await person(tue, "Sam R");
    await updateProfile(
      t.db,
      SAM,
      {
        displayName: "Sam R",
        positions: ["S", "OH"],
        paymentHandle: "Venmo @sam",
        showPaymentHandle: true,
        openToSub: true,
        subNote: "weeknights",
      },
      NOW,
    );
    const rows = new Map((await t.db.select().from(s.people)).map((p) => [p.id, p]));
    expect(rows.get(sam)).toMatchObject({ name: "Sam Rivera", paymentHandle: "Venmo @sam", showPaymentHandle: true });
    // The crew typed its own handle: that wins. The name follows.
    expect(rows.get(beachSam)).toMatchObject({ name: "Sam R", paymentHandle: "Venmo @crew-typed" });
    // Positions are a hint, never written to crews.
    expect(rows.get(sam)?.positions).toEqual(["OH"]);
    const log = await t.db.select().from(s.activity).where(eq(s.activity.command, "update_profile"));
    expect(log.map((a) => [a.summary, a.actorUserId])).toEqual([
      ["Updated their profile: name, positions, payment handle, happy to sub", SAM],
      ["Updated their profile: name, positions, payment handle, happy to sub", SAM],
    ]);

    // A handle that came from the profile follows the profile.
    const v = (await getProfile(t.db, SAM)).version;
    await updateProfile(t.db, SAM, { displayName: "Sam R", paymentHandle: "Venmo @sam-new", expectedVersion: v }, NOW);
    const [after] = await t.db.select().from(s.people).where(eq(s.people.id, sam));
    expect(after?.paymentHandle).toBe("Venmo @sam-new");
    // A stale form is a conflict, not a silent overwrite.
    await expect(updateProfile(t.db, SAM, { displayName: "X", expectedVersion: v }, NOW)).rejects.toThrow(
      /another tab/,
    );
  });

  it("shows captains the profile as a hint and happy to sub, in crews the player is in", async () => {
    await account(SAM, "Sam Rivera");
    const sam = await person(t.seeded.crewId, "Sam Rivera", SAM);
    expect((await t.ok(t.ctx(), getPerson, { person: sam })).profile).toBeNull();
    await updateProfile(t.db, SAM, { displayName: "Sam Rivera", positions: ["S"], openToSub: true, subNote: "Thu" });
    expect((await t.ok(t.ctx(), getPerson, { person: sam })).profile).toEqual({
      positions: ["S"],
      openToSub: true,
      subNote: "Thu",
    });
  });

  it("names a claimed link after the profile", async () => {
    await account(SAM, "Sam Rivera");
    await updateProfile(t.db, SAM, { displayName: "Sam R", paymentHandle: "Venmo @sam", showPaymentHandle: true });
    const nonce = "abcdefghijklmnopqrstuv";
    const p = await person(t.seeded.crewId, "Sam", null, { playerToken: nonce });
    await claimPlayerLink(t.db, SAM, LINK_SECRET, playerLinkToken(LINK_SECRET, nonce), NOW);
    const [row] = await t.db.select().from(s.people).where(eq(s.people.id, p));
    expect(row).toMatchObject({ name: "Sam R", userId: SAM, paymentHandle: "Venmo @sam" });
  });
});

describe("people you've played with", () => {
  it("finds accounts from games you were both in for, with plain facts", async () => {
    await tuesdayCoed();
    const r = await t.ok(t.ctx(), suggestPeople, {});
    expect(r.playedWith).toHaveLength(1);
    expect(r.playedWith[0]).toMatchObject({
      profileId: SAM,
      name: "Sam Rivera",
      playedTogether: 2,
      crews: ["Tuesday coed"],
      reason: "Played together twice · last in Nov 2026 · Tuesday coed",
      invite: null,
    });
  });

  it("leaves out anyone who isn't findable, hid you, was hidden, or played only in a crew that opted out", async () => {
    const { tue } = await tuesdayCoed();
    await updateProfile(t.db, SAM, { displayName: "Sam Rivera", findable: "off" });
    expect(await loadPlayedWith(t.db, MAYA_USER, NOW)).toEqual([]);
    await updateProfile(t.db, SAM, { displayName: "Sam Rivera", findable: "played_with" });
    expect(await loadPlayedWith(t.db, MAYA_USER, NOW)).toHaveLength(1);

    await hideAccount(t.db, SAM, MAYA_USER, NOW);
    expect(await loadPlayedWith(t.db, MAYA_USER, NOW)).toEqual([]);
    expect(await loadPlayedWith(t.db, SAM, NOW)).toEqual([]);
    await t.db.delete(s.profileHides);

    await t.db.update(s.crews).set({ playedWithSuggestions: false }).where(eq(s.crews.id, tue));
    expect(await loadPlayedWith(t.db, MAYA_USER, NOW)).toEqual([]);
  });

  it("skips people already in this crew, and never shows people without accounts", async () => {
    const { tue, maya } = await tuesdayCoed();
    const noAccount = await person(tue, "Pat");
    await game(tue, new Date(NOW.getTime() - 5 * DAY), [maya, noAccount]);
    await person(t.seeded.crewId, "Sam Rivera", SAM);
    expect((await t.ok(t.ctx(), suggestPeople, {})).playedWith).toEqual([]);
  });

  it("for a short game: only people happy to sub", async () => {
    // The league allows a single middle, so one middle in is covered (DESIGN §5.1). Without the rule: short.
    await t.db.update(s.series).set({ allowTypewriter: false });
    await tuesdayCoed();
    const forGame = () => t.ok(t.ctx(), suggestPeople, { eventId: t.seeded.thursdayId });
    expect((await forGame()).playedWith).toEqual([]);
    await updateProfile(t.db, SAM, { displayName: "Sam Rivera", openToSub: true, subNote: "weeknights" });
    const r = await forGame();
    expect(r.event?.id).toBe(t.seeded.thursdayId);
    expect(r.playedWith.map((p) => [p.name, p.subNote])).toEqual([["Sam Rivera", "weeknights"]]);
  });

  it("needs the community scope from an agent", async () => {
    await tuesdayCoed();
    const err = await t.err(t.agent(["read", "schedule"]), suggestPeople, {});
    expect(err.code).toBe("forbidden");
    expect((await t.ok(t.agent(["read", "community"]), suggestPeople, {})).playedWith).toHaveLength(1);
  });
});

describe("invites", () => {
  it("reaches the player's My games; joining adds them linked, with their profile, and says in for the game", async () => {
    await tuesdayCoed();
    await updateProfile(t.db, SAM, { displayName: "Sam Rivera", positions: ["S"], paymentHandle: "Venmo @sam" });
    const inv = await t.ok(t.ctx(), invitePlayer, { profileId: SAM, eventId: t.seeded.thursdayId });
    expect(inv).toMatchObject({ name: "Sam Rivera", event: { id: t.seeded.thursdayId } });
    // It lapses when the game starts, if that's sooner than 30 days.
    const [ev] = await t.db.select().from(s.events).where(eq(s.events.id, t.seeded.thursdayId));
    expect(inv.expiresAt).toBe(ev?.startsAt.toISOString());

    const [mine] = await listMyInvites(t.db, SAM, NOW);
    expect(mine).toMatchObject({ invitedBy: "Maya", event: { title: ev?.title, open: true } });
    const { personId, closed } = await answerPlayerInvite(t.db, SAM, inv.inviteId, "join_in", NOW);
    expect(closed).toBeNull();
    const [p] = await t.db
      .select()
      .from(s.people)
      .where(eq(s.people.id, personId ?? ""));
    expect(p).toMatchObject({ crewId: t.seeded.crewId, name: "Sam Rivera", userId: SAM, positions: ["S"] });
    expect(p?.paymentHandle).toBe("Venmo @sam");
    const [rsvp] = await t.db
      .select()
      .from(s.rsvps)
      .where(eq(s.rsvps.personId, personId ?? ""));
    expect(rsvp).toMatchObject({ eventId: t.seeded.thursdayId, status: "in", setBy: "player" });
    expect(await listMyInvites(t.db, SAM, NOW)).toEqual([]);
    // Now in the crew: no longer suggested, and can't be invited again.
    expect((await t.ok(t.ctx(), suggestPeople, {})).playedWith).toEqual([]);
    expect((await t.err(t.ctx(), invitePlayer, { profileId: SAM })).message).toMatch(/already in/);
  });

  it("'Join · I'm in' after RSVPs closed joins without the answer, and says why (review 2026-12-10 #6)", async () => {
    await tuesdayCoed();
    const inv = await t.ok(t.ctx(), invitePlayer, { profileId: SAM, eventId: t.seeded.thursdayId });
    await t.db
      .update(s.events)
      .set({ rsvpDeadline: new Date(NOW.getTime() - 60_000) })
      .where(eq(s.events.id, t.seeded.thursdayId));
    const [mine] = await listMyInvites(t.db, SAM, NOW);
    expect(mine?.event?.open).toBe(false);
    const r = await answerPlayerInvite(t.db, SAM, inv.inviteId, "join_in", NOW);
    expect(r.closed).toMatch(/RSVPs are closed/);
    const answers = await t.db
      .select()
      .from(s.rsvps)
      .where(eq(s.rsvps.personId, r.personId ?? ""));
    expect(answers.filter((a) => a.eventId === t.seeded.thursdayId)).toEqual([]);
  });

  it("links an unlinked person with exactly their name instead of adding a second one", async () => {
    await tuesdayCoed();
    const existing = await person(t.seeded.crewId, "sam rivera");
    const inv = await t.ok(t.ctx(), invitePlayer, { profileId: SAM });
    expect((await answerPlayerInvite(t.db, SAM, inv.inviteId, "join", NOW)).personId).toBe(existing);
  });

  it("merges with someone the captain added by hand: guessed by name, linked on joining, history kept", async () => {
    await tuesdayCoed();
    // The demo crew's "Sam", typed in by hand: the same Sam Rivera, who has an account from Tuesday coed.
    const [seededSam] = await t.db.select().from(s.people).where(eq(s.people.name, "Sam"));
    const sam = seededSam?.id ?? "";
    await game(t.seeded.crewId, new Date(NOW.getTime() - 3 * DAY), [sam]);
    const history = (await t.db.select().from(s.rsvps).where(eq(s.rsvps.personId, sam))).length;
    // Still suggested (no account here yet), with a guess of who they are on the list.
    const s0 = await t.ok(t.ctx(), suggestPeople, {});
    expect(s0.playedWith[0]).toMatchObject({ profileId: SAM, onList: { personId: sam, name: "Sam" } });
    expect(s0.unlinked.map((p) => p.personId)).toContain(sam);

    const inv = await t.ok(t.ctx(), invitePlayer, { profileId: SAM, personId: sam });
    expect(inv.asName).toBe("Sam");
    expect((await t.ok(t.ctx(), suggestPeople, {})).playedWith[0]?.invite).toMatchObject({
      status: "invited",
      asName: "Sam",
    });
    expect((await t.ok(t.ctx(), getCrew, {})).playerInvites[0]?.asName).toBe("Sam");
    // The player is told which name they're on the list as.
    expect((await listMyInvites(t.db, SAM, NOW))[0]?.asName).toBe("Sam");

    const { personId } = await answerPlayerInvite(t.db, SAM, inv.inviteId, "join", NOW);
    expect(personId).toBe(sam);
    const mine = await t.db.select().from(s.people).where(eq(s.people.crewId, t.seeded.crewId));
    expect(mine.filter((p) => p.userId === SAM).map((p) => p.id)).toEqual([sam]);
    // No saved profile, so the crew's name for them stays; the games they were in stay theirs.
    expect(mine.find((p) => p.id === sam)?.name).toBe("Sam");
    expect(await t.db.select().from(s.rsvps).where(eq(s.rsvps.personId, sam))).toHaveLength(history);
  });

  it("only links someone on this crew's list who has no account", async () => {
    await tuesdayCoed();
    const linked = await person(t.seeded.crewId, "Alex", ALEX);
    expect((await t.err(t.ctx(), invitePlayer, { profileId: SAM, personId: linked })).message).toMatch(
      /already linked/,
    );
    const elsewhere = await person(await crew("Beach 2s", ALEX), "Sam");
    expect((await t.err(t.ctx(), invitePlayer, { profileId: SAM, personId: elsewhere })).code).toBe("not_found");
    // Claimed by someone else before they joined: they get a person of their own instead.
    const sam = await person(t.seeded.crewId, "Sammy");
    const inv = await t.ok(t.ctx(), invitePlayer, { profileId: SAM, personId: sam });
    await t.db.delete(s.people).where(eq(s.people.id, linked));
    await t.db.update(s.people).set({ userId: ALEX }).where(eq(s.people.id, sam));
    expect((await listMyInvites(t.db, SAM, NOW))[0]?.asName).toBeNull();
    const { personId } = await answerPlayerInvite(t.db, SAM, inv.inviteId, "join", NOW);
    expect(personId).not.toBe(sam);
  });

  it("never tells the captain no: Not now reads as a lapsed invite, with a wait before the next", async () => {
    await tuesdayCoed();
    const inv = await t.ok(t.ctx(), invitePlayer, { profileId: SAM });
    expect((await t.err(t.ctx(), invitePlayer, { profileId: SAM })).message).toMatch(/already invited/);
    expect((await t.ok(t.ctx(), suggestPeople, {})).playedWith[0]?.invite).toMatchObject({ status: "invited" });
    await answerPlayerInvite(t.db, SAM, inv.inviteId, "not_now", NOW);
    const after = (await t.ok(t.ctx(), suggestPeople, {})).playedWith[0]?.invite;
    expect(after).toEqual({ status: "wait", againFrom: new Date(NOW.getTime() + 60 * DAY).toISOString() });
    expect(JSON.stringify(await t.ok(t.ctx(), getCrew, {}))).not.toMatch(/declin|not_now|accepted/);
    expect((await t.err(t.ctx(), invitePlayer, { profileId: SAM })).message).toMatch(/again from/);
    // After the wait, fine again.
    await t.ok(t.ctx({ now: new Date(NOW.getTime() + 61 * DAY) }), invitePlayer, { profileId: SAM });
  });

  it("only reaches people you played with or run a crew with, who are findable and haven't hidden you", async () => {
    await account(SAM, "Sam Rivera");
    expect((await t.err(t.ctx(), invitePlayer, { profileId: SAM })).code).toBe("not_found");
    expect((await t.err(t.ctx(), invitePlayer, { profileId: "nobody" })).code).toBe("not_found");
    await t.db.delete(s.user).where(eq(s.user.id, SAM));
    await tuesdayCoed();
    await hideAccount(t.db, SAM, MAYA_USER, NOW);
    expect((await t.err(t.ctx(), invitePlayer, { profileId: SAM })).code).toBe("not_found");
  });

  it("is limited to 10 open per captain, and undo or revoke takes one back", async () => {
    await tuesdayCoed();
    const inv = await t.ok(t.ctx(), invitePlayer, { profileId: SAM });
    const [row] = await t.db.select().from(s.activity).where(eq(s.activity.command, "invite_player"));
    await t.ok(t.ctx(), undo, { activityId: row?.id ?? "" });
    expect(await listMyInvites(t.db, SAM, NOW)).toEqual([]);
    expect((await t.err(t.ctx(), revokePlayerInvite, { inviteId: inv.inviteId })).message).toMatch(/isn't open/);

    for (let i = 0; i < 10; i++)
      await t.db.insert(s.crewPlayerInvites).values({
        crewId: t.seeded.crewId,
        userId: SAM,
        invitedBy: MAYA_USER,
        createdAt: NOW,
        expiresAt: new Date(NOW.getTime() + DAY),
      });
    await account("user-kit", "Kit");
    const other = await crew("Kit's crew", MAYA_USER);
    await person(other, "Kit", "user-kit");
    expect((await t.err(t.ctx(), invitePlayer, { profileId: "user-kit" })).message).toMatch(/10 invites waiting/);
  });

  it("hiding the captain from the invite card closes it and stops suggestions both ways", async () => {
    await tuesdayCoed();
    const inv = await t.ok(t.ctx(), invitePlayer, { profileId: SAM });
    await hideInviter(t.db, SAM, inv.inviteId, NOW);
    expect(await listMyInvites(t.db, SAM, NOW)).toEqual([]);
    expect((await t.ok(t.ctx(), suggestPeople, {})).playedWith).toEqual([]);
  });

  it("can't be answered by someone else, or twice", async () => {
    await tuesdayCoed();
    const inv = await t.ok(t.ctx(), invitePlayer, { profileId: SAM });
    await expect(answerPlayerInvite(t.db, ALEX, inv.inviteId, "join", NOW)).rejects.toThrow(/isn't yours/);
    await answerPlayerInvite(t.db, SAM, inv.inviteId, "join", NOW);
    await expect(answerPlayerInvite(t.db, SAM, inv.inviteId, "join", NOW)).rejects.toThrow(/isn't open/);
  });
});

describe("guessing who a suggestion is on the list", () => {
  const list = [
    { personId: "a", name: "Sam" },
    { personId: "b", name: "Jo Park" },
    { personId: "c", name: "Jo Lee" },
  ];
  it("takes the same name, else the only one with that first name", () => {
    expect(guessOnList("sam", list)?.personId).toBe("a");
    expect(guessOnList("Sam Rivera", list)?.personId).toBe("a");
    expect(guessOnList("Jo Lee", list)?.personId).toBe("c");
    // Two Jos and no exact match: no guess.
    expect(guessOnList("Jo Kim", list)).toBeNull();
    expect(guessOnList("Pat", list)).toBeNull();
  });
});

describe("from your other crews", () => {
  it("copies name and positions only, from a crew you organize", async () => {
    const beach = await crew("Beach 2s", MAYA_USER);
    const dana = await person(beach, "Dana Kim", null, {
      positions: ["MB", "OPP"],
      phone: "555",
      notes: "private",
      lineupCategory: "f",
      paymentHandle: "Venmo @dana",
    });
    const r = await t.ok(t.ctx(), suggestPeople, {});
    expect(r.fromYourCrews).toEqual([
      {
        personId: dana,
        name: "Dana Kim",
        positions: ["MB", "OPP"],
        crew: "Beach 2s",
        profileId: null,
        onList: null,
        invite: null,
      },
    ]);
    await t.ok(t.ctx(), createPerson, { copyFrom: dana });
    const copy = (await t.db.select().from(s.people).where(eq(s.people.crewId, t.seeded.crewId))).find(
      (p) => p.name === "Dana Kim",
    );
    expect(copy).toMatchObject({ positions: ["MB", "OPP"], phone: null, notes: null, lineupCategory: null });
    expect(copy?.paymentHandle).toBeNull();
    expect((await t.ok(t.ctx(), suggestPeople, {})).fromYourCrews).toEqual([]);
  });

  it("refuses crews you don't organize, and agents without the community scope", async () => {
    await account(ALEX, "Alex");
    const theirs = await crew("Alex's crew", ALEX);
    const pat = await person(theirs, "Pat");
    expect((await t.err(t.ctx(), createPerson, { copyFrom: pat })).code).toBe("not_found");
    const mine = await crew("Beach 2s", MAYA_USER);
    const dana = await person(mine, "Dana");
    expect((await t.err(t.agent(["read", "schedule"]), createPerson, { copyFrom: dana })).code).toBe("forbidden");
  });
});

describe("crew setting", () => {
  it("update_crew turns played-with off and back (undoable)", async () => {
    await t.ok(t.ctx(), updateCrew, { playedWithSuggestions: false });
    expect((await t.ok(t.ctx(), getCrew, {})).playedWithSuggestions).toBe(false);
    const [row] = await t.db.select().from(s.activity).where(eq(s.activity.command, "update_crew"));
    await t.ok(t.ctx(), undo, { activityId: row?.id ?? "" });
    expect((await t.ok(t.ctx(), getCrew, {})).playedWithSuggestions).toBe(true);
  });
});

describe("account-wide push and calendar (Part B)", () => {
  const keys: VapidKeys = { ...generateVapidKeys(), subject: "https://ocaptain.test" };
  const device = () => {
    const ecdh = createECDH("prime256v1");
    ecdh.generateKeys();
    return {
      endpoint: `https://fcm.googleapis.com/fcm/send/${randomBytes(6).toString("hex")}`,
      p256dh: ecdh.getPublicKey().toString("base64url"),
      auth: randomBytes(16).toString("base64url"),
    };
  };

  it("one device for the account gets every crew's notifications, crews joined later too", async () => {
    await account(SAM, "Sam Rivera");
    await saveAccountPushSubscription(t.db, SAM, device());
    // Joined after subscribing.
    const ren = t.seeded.people.ren;
    await t.db.update(s.people).set({ userId: SAM }).where(eq(s.people.id, ren));
    await t.ok(t.ctx(), setRsvps, { eventId: t.seeded.pickupId, rsvps: [{ person: "Ren", status: "waitlist" }] });
    await t.ok(t.ctx(), setRsvps, { eventId: t.seeded.pickupId, rsvps: [{ person: "Ren", status: "in" }] });
    const fetchImpl = vi.fn(async () => new Response(null, { status: 201 }));
    expect(await deliverPending(t.db, keys, NOW, { fetchImpl })).toMatchObject({ sent: 1 });
    expect((await t.ok(t.ctx(), getCrew, {})).push.people).toBe(1);
  });

  it("announces an invite only to people who turned invite notices on, once", async () => {
    await tuesdayCoed();
    await saveAccountPushSubscription(t.db, SAM, device());
    const fetchImpl = vi.fn(async () => new Response(null, { status: 201 }));
    await t.ok(t.ctx(), invitePlayer, { profileId: SAM });
    expect(await deliverInviteNotices(t.db, keys, NOW, { fetchImpl })).toMatchObject({ sent: 0 });
    await t.db.update(s.crewPlayerInvites).set({ notifiedAt: null });
    await updateProfile(t.db, SAM, { displayName: "Sam Rivera", inviteNotices: true });
    expect(await deliverInviteNotices(t.db, keys, NOW, { fetchImpl })).toMatchObject({ sent: 1 });
    expect(await deliverInviteNotices(t.db, keys, NOW, { fetchImpl })).toMatchObject({ sent: 0 });
  });

  it("retries an invite notice that didn't get through, once a device takes it", async () => {
    await tuesdayCoed();
    await updateProfile(t.db, SAM, { displayName: "Sam Rivera", inviteNotices: true });
    await saveAccountPushSubscription(t.db, SAM, device());
    await t.ok(t.ctx(), invitePlayer, { profileId: SAM });
    const down = vi.fn(async () => new Response(null, { status: 500 }));
    expect(await deliverInviteNotices(t.db, keys, NOW, { fetchImpl: down })).toMatchObject({ sent: 0, failed: 1 });
    const up = vi.fn(async () => new Response(null, { status: 201 }));
    expect(await deliverInviteNotices(t.db, keys, NOW, { fetchImpl: up })).toMatchObject({ sent: 1 });
    expect(await deliverInviteNotices(t.db, keys, NOW, { fetchImpl: up })).toMatchObject({ sent: 0 });
  });

  it("gives the account one calendar feed that resolves only as an account feed", async () => {
    await account(SAM, "Sam Rivera");
    const url = await setAccountCalendarFeed(t.db, SAM, false, LINK_SECRET, NOW);
    expect(await setAccountCalendarFeed(t.db, SAM, false, LINK_SECRET, NOW)).toBe(url);
    const token = url.split("/cal/")[1]?.split("/")[0] ?? "";
    expect(await resolveAccountCalendarFeed(t.db, LINK_SECRET, token)).toBe(SAM);
    const reset = await setAccountCalendarFeed(t.db, SAM, true, LINK_SECRET, NOW);
    expect(reset).not.toBe(url);
    expect(await resolveAccountCalendarFeed(t.db, LINK_SECRET, token)).toBeNull();
    // Saving a calendar link doesn't count as setting up a profile's name.
    expect((await getProfile(t.db, SAM)).displayName).toBe("Sam Rivera");
  });
});

describe("cancelled games and the window", () => {
  it("don't count", async () => {
    await account(SAM, "Sam Rivera");
    await account(ALEX, "Alex");
    const tue = await crew("Tuesday coed", ALEX);
    const maya = await person(tue, "Maya", MAYA_USER);
    const sam = await person(tue, "Sam", SAM);
    await game(tue, new Date(NOW.getTime() - 5 * DAY), [maya, sam], "cancelled");
    await game(tue, new Date(NOW.getTime() - 800 * DAY), [maya, sam]);
    expect(await execute(t.ctx(), suggestPeople, {})).toMatchObject({ ok: true, result: { playedWith: [] } });
  });
});

describe("answering invites: the rarer paths", () => {
  const invite = async () => {
    const [i] = await t.db
      .insert(s.crewPlayerInvites)
      .values({
        crewId: t.seeded.crewId,
        userId: SAM,
        invitedBy: MAYA_USER,
        createdAt: NOW,
        expiresAt: new Date(NOW.getTime() + 7 * DAY),
      })
      .returning();
    if (!i) throw new Error("no invite");
    return i.id;
  };

  it("brings back an archived person already linked to the account, instead of adding another", async () => {
    await account(SAM, "Sam Rivera");
    const old = await person(t.seeded.crewId, "Sam Rivera", SAM, { archivedAt: new Date(NOW.getTime() - DAY) });
    const { personId } = await answerPlayerInvite(t.db, SAM, await invite(), "join", NOW);
    expect(personId).toBe(old);
    const [p] = await t.db.select().from(s.people).where(eq(s.people.id, old));
    expect(p?.archivedAt).toBeNull();
    expect((await t.db.select().from(s.activity)).some((x) => x.summary.includes("Came back from an invite"))).toBe(
      true,
    );
  });

  it("numbers the name when another account's person in the crew has it", async () => {
    await account(SAM, "Sam Rivera");
    await account(ALEX, "Alex");
    await person(t.seeded.crewId, "Sam Rivera", ALEX);
    const { personId } = await answerPlayerInvite(t.db, SAM, await invite(), "join", NOW);
    const [p] = await t.db
      .select()
      .from(s.people)
      .where(eq(s.people.id, personId ?? ""));
    expect(p).toMatchObject({ name: "Sam Rivera (2)", userId: SAM });
  });

  it("an invite the player already answered can't be answered again", async () => {
    await account(SAM, "Sam Rivera");
    const id = await invite();
    await answerPlayerInvite(t.db, SAM, id, "not_now", NOW);
    await expect(answerPlayerInvite(t.db, SAM, id, "join", NOW)).rejects.toThrow(/isn't open anymore/);
  });

  it("hiding the inviter from an invite nobody sent just closes it", async () => {
    await account(SAM, "Sam Rivera");
    const id = await invite();
    await t.db.update(s.crewPlayerInvites).set({ invitedBy: null }).where(eq(s.crewPlayerInvites.id, id));
    await hideInviter(t.db, SAM, id, NOW);
    const [i] = await t.db.select().from(s.crewPlayerInvites).where(eq(s.crewPlayerInvites.id, id));
    expect(i).toMatchObject({ accepted: false, answeredAt: NOW });
    await expect(hideInviter(t.db, ALEX, id, NOW)).rejects.toThrow(/isn't yours/);
  });

  it("lists who an account hid, by name, until unhidden", async () => {
    await account(SAM, "Sam Rivera");
    await account(ALEX, "Alex");
    await hideAccount(t.db, SAM, ALEX, NOW);
    expect(await listHidden(t.db, SAM)).toEqual([{ userId: ALEX, name: "Alex" }]);
    await hideAccount(t.db, SAM, SAM, NOW); // yourself: nothing to hide
    await unhideAccount(t.db, SAM, ALEX);
    expect(await listHidden(t.db, SAM)).toEqual([]);
  });
});
