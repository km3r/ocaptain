import { and, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import * as s from "@/db/schema";
import { acceptInvite, inviteInfo } from "../account";
import { createAgentToken, resolveAgentToken } from "../agent-tokens";
import { inviteHash, MAX_OPEN_INVITES } from "../invites";
import {
  addMe,
  inviteCoCaptain,
  removeCoCaptain,
  revokeCoCaptainInvite,
  transferOwnership,
  unlinkAccount,
} from "./captains";
import type { AnyCommand, CommandContext } from "./core";
import { getCrew } from "./crew";
import { execute, type InputOf, type OutputOf } from "./execute";
import { getPerson, listPeople, updatePerson } from "./people";
import { updateSeries } from "./series";
import { MAYA_USER, NOW, ROBIN_USER, setup } from "./testing";
import { undo } from "./undo";

let t: Awaited<ReturnType<typeof setup>>;
let robin: CommandContext;
beforeEach(async () => {
  t = await setup();
  robin = t.ctx({ actor: { kind: "user", userId: ROBIN_USER } });
});

async function confirm<C extends AnyCommand>(c: CommandContext, cmd: C, input: InputOf<C>) {
  const preview = await execute(c, cmd, input);
  if (!preview.ok || preview.status !== "preview") throw new Error(`expected a preview: ${JSON.stringify(preview)}`);
  const done = await execute(c, cmd, input, { confirmToken: preview.confirmToken });
  if (!done.ok || done.status !== "done") throw new Error(`confirm failed: ${JSON.stringify(done)}`);
  return { preview, result: done.result as OutputOf<C>, activityId: done.activityId };
}

const tokenOf = (url: string) => url.split("/join/")[1] ?? "";

describe("add_me", () => {
  it("adds the captain as a new person linked to their account, once", async () => {
    const me = await t.ok(robin, addMe, { positions: ["MB"] });
    expect(me).toMatchObject({ name: "Robin", positions: ["MB"], hasAccount: true, isYou: true });
    // Maya sees Robin as someone with an account, not as herself, and never which account.
    const seen = await t.ok(t.ctx(), getPerson, { person: me.id });
    expect(seen).toMatchObject({ hasAccount: true, isYou: false });
    expect(JSON.stringify(seen)).not.toContain(ROBIN_USER);
    expect(await t.ok(robin, getCrew, {})).toMatchObject({ you: { role: "organizer", personId: me.id } });

    const again = await t.err(robin, addMe, {});
    expect(again).toMatchObject({ code: "conflict", message: expect.stringContaining("already on the list as Robin") });
  });

  it("asks before adding a second person with the captain's name, and can mark an existing one", async () => {
    const clash = await t.err(t.ctx(), addMe, {});
    expect(clash.code).toBe("conflict");
    expect(clash.hint).toContain(t.seeded.people.maya);

    const me = await t.ok(t.ctx(), addMe, { person: "Maya" });
    expect(me).toMatchObject({ id: t.seeded.people.maya, isYou: true });
    const taken = await t.err(robin, addMe, { person: "Maya" });
    expect(taken).toMatchObject({ code: "conflict", message: expect.stringContaining("already linked") });
  });

  it("undoes: a new person is archived and unlinked, a marked one only unlinked", async () => {
    const made = await execute(robin, addMe, {});
    if (!made.ok || made.status !== "done") throw new Error("add_me failed");
    const created = made.result;
    await t.ok(robin, undo, { activityId: made.activityId ?? "" });
    const after = await t.db.query.people.findFirst({ where: eq(s.people.id, created?.id ?? "") });
    expect(after).toMatchObject({ userId: null, archivedAt: expect.any(Date) });

    await t.ok(t.ctx(), addMe, { person: "Maya" });
    const [linked] = await t.db
      .select()
      .from(s.activity)
      .where(and(eq(s.activity.command, "add_me"), eq(s.activity.actorUserId, MAYA_USER)));
    await t.ok(t.ctx(), undo, { activityId: linked?.id ?? "" });
    const maya = await t.ok(t.ctx(), getPerson, { person: "Maya" });
    expect(maya).toMatchObject({ archived: false, hasAccount: false });
  });

  it("is for accounts only: a player can't, an agent adds the organizer it acts for", async () => {
    expect((await t.err(t.player(t.seeded.people.jordan), addMe, {})).code).toBe("forbidden");
    const viaAgent = await t.ok(
      t.agent(["read", "schedule"], { actor: { kind: "agent", userId: ROBIN_USER, clientName: "Claude" } }),
      addMe,
      {},
    );
    expect(viaAgent).toMatchObject({ name: "Robin", isYou: true });
  });
});

describe("unlink_account", () => {
  it("unlinks, is a no-op when there's nothing to unlink, and undoes", async () => {
    const me = await t.ok(robin, addMe, {});
    const r = await execute(t.ctx(), unlinkAccount, { person: me.id });
    if (!r.ok || r.status !== "done") throw new Error("unlink failed");
    expect(r.result).toMatchObject({ hasAccount: false });
    expect(await t.ok(t.ctx(), unlinkAccount, { person: me.id })).toMatchObject({ hasAccount: false });
    await t.ok(t.ctx(), undo, { activityId: r.activityId ?? "" });
    expect(await t.ok(robin, getPerson, { person: me.id })).toMatchObject({ isYou: true });
  });

  it("needs admin", async () => {
    expect((await t.err(t.agent(["read", "schedule"]), unlinkAccount, { person: "Jordan" })).code).toBe("forbidden");
  });
});

describe("co-captain invites", () => {
  it("previews, then returns a one-time link it stores only as a hash and never logs", async () => {
    const { preview, result, activityId } = await confirm(t.ctx(), inviteCoCaptain, {});
    expect(preview.summary).toMatch(/whoever opens it a co-captain .* full access/);
    expect(result.url).toMatch(/\/join\/[A-Za-z0-9_-]{32}$/);
    const token = tokenOf(result.url);
    const [row] = await t.db.select().from(s.crewInvites);
    expect(row?.tokenHash).toBe(inviteHash(token));
    expect(JSON.stringify(row)).not.toContain(token);
    const [entry] = await t.db
      .select()
      .from(s.activity)
      .where(eq(s.activity.id, activityId ?? ""));
    expect(entry?.result).toBeNull();
    expect(JSON.stringify(entry)).not.toContain(token);
    expect((await t.ok(t.ctx(), getCrew, {})).openInvites).toEqual([
      { id: result.inviteId, invitedBy: "Maya", invitedById: MAYA_USER, expiresAt: "2026-12-09T18:00:00.000Z" },
    ]);
  });

  it("lets a new account join once; the invite is then spent", async () => {
    const { result } = await confirm(robin, inviteCoCaptain, {});
    const token = tokenOf(result.url);
    await t.db.insert(s.user).values([
      { id: "u-kim", name: "Kim", email: "kim@example.test" },
      { id: "u-lee", name: "Lee", email: "lee@example.test" },
    ]);
    expect(await inviteInfo(t.db, token, NOW)).toMatchObject({
      crewName: "Thursday Crew",
      invitedBy: "Robin",
      status: "open",
    });

    // Someone already in the crew opening it changes nothing and doesn't spend it.
    expect(await acceptInvite(t.db, MAYA_USER, token, NOW)).toMatchObject({ joined: false });
    expect(await acceptInvite(t.db, "u-kim", token, NOW)).toMatchObject({ crewId: t.seeded.crewId, joined: true });
    await expect(acceptInvite(t.db, "u-lee", token, NOW)).rejects.toThrow(/already used/);

    const crew = await t.ok(t.ctx(), getCrew, {});
    expect(crew.organizers.map((o) => [o.name, o.role])).toEqual([
      ["Maya", "owner"],
      ["Kim", "organizer"],
      ["Robin", "organizer"],
    ]);
    expect(crew.openInvites).toEqual([]);
    const [joined] = await t.db.select().from(s.activity).where(eq(s.activity.command, "join_as_co_captain"));
    expect(joined).toMatchObject({ actorKind: "user", actorUserId: "u-kim", summary: "Joined as a co-captain" });
  });

  it("refuses expired, revoked and made-up invites", async () => {
    const { result } = await confirm(t.ctx(), inviteCoCaptain, {});
    const token = tokenOf(result.url);
    await t.db.insert(s.user).values({ id: "u-kim", name: "Kim", email: "kim@example.test" });
    const later = new Date(NOW.getTime() + 8 * 86_400_000);
    await expect(acceptInvite(t.db, "u-kim", token, later)).rejects.toThrow(/expired/);

    await t.ok(t.ctx(), revokeCoCaptainInvite, { inviteId: result.inviteId });
    expect(await inviteInfo(t.db, token, NOW)).toMatchObject({ status: "revoked" });
    await expect(acceptInvite(t.db, "u-kim", token, NOW)).rejects.toThrow(/turned off/);

    expect(await inviteInfo(t.db, "A".repeat(32), NOW)).toBeNull();
    expect(await inviteInfo(t.db, "../../etc", NOW)).toBeNull();
    await expect(acceptInvite(t.db, "u-kim", "nope", NOW)).rejects.toThrow(/isn't right/);
  });

  it("caps open invites and won't revoke a used one", async () => {
    for (let i = 0; i < MAX_OPEN_INVITES; i++) await confirm(t.ctx(), inviteCoCaptain, {});
    expect((await execute(t.ctx(), inviteCoCaptain, {})).ok).toBe(false);

    const [first] = await t.db.select().from(s.crewInvites);
    await t.db
      .update(s.crewInvites)
      .set({ usedAt: NOW })
      .where(eq(s.crewInvites.id, first?.id ?? ""));
    expect((await t.err(t.ctx(), revokeCoCaptainInvite, { inviteId: first?.id ?? "" })).code).toBe("conflict");
  });

  it("needs admin and an account", async () => {
    expect((await t.err(t.agent(["read", "schedule", "lineup", "rsvp", "money"]), inviteCoCaptain, {})).code).toBe(
      "forbidden",
    );
    expect((await t.err(t.player(t.seeded.people.jordan), inviteCoCaptain, {})).code).toBe("forbidden");
  });
});

describe("remove_co_captain", () => {
  it("only the owner removes others; it revokes their agent tokens", async () => {
    await t.db.insert(s.user).values({ id: "u-kim", name: "Kim", email: "kim@example.test" });
    await t.db.insert(s.crewMembers).values({ crewId: t.seeded.crewId, userId: "u-kim", role: "organizer" });
    expect((await t.err(robin, removeCoCaptain, { organizer: "Kim" })).message).toMatch(/Only the crew's owner/);
    expect((await t.err(robin, removeCoCaptain, { organizer: "Maya" })).message).toMatch(/owner and can't be removed/);
    expect((await t.err(t.ctx(), removeCoCaptain, { organizer: "Maya" })).message).toMatch(/owner can't leave/);
    expect((await t.err(t.ctx(), removeCoCaptain, { organizer: "Nobody" })).code).toBe("not_found");

    const { token } = await createAgentToken(
      t.db,
      { crewId: t.seeded.crewId, userId: ROBIN_USER },
      { name: "Robin's Claude", scopes: ["read"] },
    );
    expect(await resolveAgentToken(t.db, token)).not.toBeNull();

    const { preview } = await confirm(t.ctx(), removeCoCaptain, { organizer: "Robin" });
    expect(preview.summary).toMatch(/Remove Robin as co-captain/);
    const crew = await t.ok(t.ctx(), getCrew, {});
    expect(crew.organizers.map((o) => o.name)).toEqual(["Maya", "Kim"]);
    expect(await resolveAgentToken(t.db, token)).toBeNull();
  });

  it("turns off the invites they made unless the owner keeps them, and drops their agent connections", async () => {
    const made = await confirm(robin, inviteCoCaptain, {});
    const robinInvite = tokenOf(made.result.url);
    await t.db.insert(s.oauthClient).values({ id: "c1", clientId: "client-1", redirectUris: "[]" });
    await t.db.insert(s.oauthConsent).values({
      id: "consent-1",
      clientId: "client-1",
      userId: ROBIN_USER,
      referenceId: t.seeded.crewId,
      scopes: "read",
    });

    const { preview, result } = await confirm(t.ctx(), removeCoCaptain, { organizer: "Robin" });
    expect(preview.summary).toMatch(/The 1 unused invite link they made will stop working too/);
    expect(result).toMatchObject({ invitesCancelled: 1, invitesKept: 0 });
    // Robin can't come back with an invite made before being removed.
    await expect(acceptInvite(t.db, ROBIN_USER, robinInvite, NOW)).rejects.toThrow(/turned off/);
    expect(await t.db.query.oauthConsent.findFirst({ where: eq(s.oauthConsent.userId, ROBIN_USER) })).toBeUndefined();
  });

  it("can keep their invites working when asked to, and says so in the preview", async () => {
    const made = await confirm(robin, inviteCoCaptain, {});
    const { preview, result } = await confirm(t.ctx(), removeCoCaptain, { organizer: "Robin", cancelInvites: false });
    expect(preview.summary).toMatch(/will keep working: whoever opens one can join as a co-captain/);
    expect(result).toMatchObject({ invitesCancelled: 0, invitesKept: 1 });
    await t.db.insert(s.user).values({ id: "u-kim", name: "Kim", email: "kim@example.test" });
    expect(await acceptInvite(t.db, "u-kim", tokenOf(made.result.url), NOW)).toMatchObject({ joined: true });
  });

  it("refuses a confirm when they made an invite after the preview", async () => {
    const preview = await execute(t.ctx(), removeCoCaptain, { organizer: "Robin" });
    if (!preview.ok || preview.status !== "preview") throw new Error("expected a preview");
    await confirm(robin, inviteCoCaptain, {});
    const done = await execute(
      t.ctx(),
      removeCoCaptain,
      { organizer: "Robin" },
      { confirmToken: preview.confirmToken },
    );
    expect(done).toMatchObject({ ok: false, error: { code: "confirm_invalid" } });
  });

  it("lets a co-captain leave", async () => {
    const { preview } = await confirm(robin, removeCoCaptain, { organizer: ROBIN_USER });
    expect(preview.summary).toMatch(/^Leave Thursday Crew/);
    const left = await t.db.query.crewMembers.findFirst({ where: eq(s.crewMembers.userId, ROBIN_USER) });
    expect(left).toBeUndefined();
    // People and history stay.
    expect((await t.ok(t.ctx(), listPeople, {})).length).toBeGreaterThan(5);
  });
});

describe("transfer_ownership", () => {
  it("hands the crew to a co-captain; the old owner becomes a co-captain who can leave", async () => {
    expect((await t.err(robin, transferOwnership, { organizer: "Maya" })).message).toMatch(/Only the crew's owner/);
    expect((await t.err(t.ctx(), transferOwnership, { organizer: "Maya" })).code).toBe("invalid_input");

    const { preview } = await confirm(t.ctx(), transferOwnership, { organizer: "Robin" });
    expect(preview.summary).toMatch(/Make Robin the owner of Thursday Crew. You become a co-captain/);
    const crew = await t.ok(t.ctx(), getCrew, {});
    expect(crew.organizers.map((o) => [o.name, o.role])).toEqual([
      ["Robin", "owner"],
      ["Maya", "organizer"],
    ]);
    expect(crew.you.role).toBe("organizer");

    // The new owner is in charge now; the old one can't take it back, but can leave.
    expect((await t.err(t.ctx(), transferOwnership, { organizer: "Robin" })).code).toBe("forbidden");
    await confirm(t.ctx(), removeCoCaptain, { organizer: MAYA_USER });
    expect((await t.ok(robin, getCrew, {})).organizers.map((o) => o.name)).toEqual(["Robin"]);
  });

  it("points a leaving owner at the handover", async () => {
    const e = await t.err(t.ctx(), removeCoCaptain, { organizer: MAYA_USER });
    expect(e.hint).toMatch(/transfer_ownership/);
  });
});

describe("edit conflicts between co-captains", () => {
  it("refuses a person edit made from a stale version, and bumps on every change", async () => {
    const p = await t.ok(t.ctx(), getPerson, { person: "Diego" });
    const first = await t.ok(robin, updatePerson, { person: p.id, nickname: "D", expectedVersion: p.version });
    expect(first.version).toBe(p.version + 1);
    const stale = await t.err(t.ctx(), updatePerson, { person: p.id, nickname: "Dee", expectedVersion: p.version });
    expect(stale).toMatchObject({
      code: "conflict",
      message: expect.stringMatching(/Diego changed since you opened it/),
    });
    // Without expectedVersion it's last-write-wins, as before (agents may not pass it).
    expect((await t.ok(t.ctx(), updatePerson, { person: p.id, nickname: "Dee" })).version).toBe(p.version + 2);
    // A no-op save from a stale form still says so.
    expect(
      (await t.err(t.ctx(), updatePerson, { person: p.id, nickname: "Dee", expectedVersion: p.version })).code,
    ).toBe("conflict");
  });

  it("does the same for series settings", async () => {
    const league = await t.db.query.series.findFirst({ where: eq(s.series.kind, "league") });
    const id = league?.id ?? "";
    const v = league?.version ?? 0;
    await t.ok(robin, updateSeries, { seriesId: id, chatLabel: "Group chat", expectedVersion: v });
    const stale = await t.err(t.ctx(), updateSeries, { seriesId: id, name: "Renamed", expectedVersion: v });
    expect(stale.code).toBe("conflict");
    expect((await t.ok(t.ctx(), updateSeries, { seriesId: id, name: "Renamed", expectedVersion: v + 1 })).version).toBe(
      v + 2,
    );
  });
});
