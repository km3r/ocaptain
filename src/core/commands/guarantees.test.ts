/**
 * The cross-cutting guarantees from DESIGN §11.7. These iterate over the
 * registry, so a new command is covered automatically, and fails here until
 * it has a sample input.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { annotationsFor, SCOPES, type AnyCommand, type Scope } from "./core";
import { execute } from "./execute";
import { allCommands } from "./registry";
import { MAYA_USER, NOW, setup } from "./testing";
import * as s from "@/db/schema";
import { crossCrewRows } from "../integrity";
import { undo as undoCommand } from "./undo";

let t: Awaited<ReturnType<typeof setup>>;
beforeEach(async () => {
  t = await setup();
});

/** A valid call for every command, against the demo crew. */
const samples = (): Record<string, unknown> => ({
  get_attention: {},
  list_events: {},
  get_event: { eventId: t.seeded.thursdayId },
  list_people: { includeArchived: true },
  get_person: { person: "Maya" },
  list_series: {},
  get_series: { seriesId: "__league__" },
  list_venues: {},
  list_activity: {},
  draft_chat_update: { eventId: t.seeded.thursdayId },
  draft_recap: { eventId: t.seeded.tournamentId },
  get_money_summary: {},
  get_charge: { chargeId: "__final__" },
  list_charges: { eventId: t.seeded.tournamentId },
  draft_who_owes: { chargeId: "__final__" },
  add_charge: { eventId: t.seeded.thursdayId, label: "Court", totalCents: 9600 },
  update_charge: { chargeId: "__draft__", label: "Court rental, 2 courts" },
  delete_charge: { chargeId: "__draft__" },
  finalize_charge: { chargeId: "__draft__" },
  resplit_charge: { chargeId: "__final__" },
  mark_paid: { chargeId: "__final__", people: [{ person: "Diego", method: "Venmo" }] },
  unmark_paid: { chargeId: "__final__", people: ["Jordan"] },
  get_lineup: { lineupId: "__lineup__" },
  suggest_lineup: { eventId: t.seeded.thursdayId },
  upsert_lineup: { lineupId: "__lineup__", slots: { OPP: "Jordan" } },
  set_primary_lineup: { lineupId: "__lineup2__" },
  delete_lineup: { lineupId: "__lineup2__" },
  set_rsvps: { eventId: t.seeded.thursdayId, rsvps: [{ person: "Ren", status: "in" }] },
  remove_rsvps: { eventId: t.seeded.pickupId, unanswered: true },
  dismiss_attention_item: { kind: "game_soon", eventId: t.seeded.thursdayId },
  create_event: { title: "Pickup", kind: "pickup", format: "6s_rec", date: "2026-12-13", time: "15:00" },
  update_event: { eventId: t.seeded.thursdayId, court: "Court 4" },
  cancel_event: { eventId: t.seeded.thursdayId },
  repeat_event: { eventId: t.seeded.pickupId },
  create_series: { kind: "pickup", name: "Sun pickup", format: "6s_rec", roster: [{ person: "Maya" }] },
  set_series_roster: { seriesId: "__league__", add: [{ person: "Jess" }] },
  create_person: { name: "Kim" },
  update_person: { person: "Diego", nickname: "D" },
  archive_person: { person: "Jess" },
  merge_people: { keep: "Sam", duplicate: "Ren" },
  create_venue: { name: "Bayside" },
  update_venue: { venue: "Rec Center", notes: "Bring a ball pump." },
  get_crew: {},
  get_player_view: { person: "Jordan" },
  get_player_link: {},
  update_series: { seriesId: "__league__", allowTypewriter: false, chatLabel: "League chat" },
  archive_series: { seriesId: "__league__" },
  update_crew: { name: "Thursday Crew 2" },
  issue_player_link: { person: "Omar" },
  revoke_player_link: { person: "Jordan" },
  get_rsvp_link: { eventId: t.seeded.pickupId },
  get_rsvp_link_view: { eventId: t.seeded.pickupId },
  issue_rsvp_link: { seriesId: "__league__" },
  revoke_rsvp_link: { eventId: t.seeded.pickupId },
  add_me: { person: "Maya" },
  unlink_account: { person: "Jordan" },
  invite_co_captain: {},
  revoke_co_captain_invite: { inviteId: "__invite__" },
  remove_co_captain: { organizer: "Robin" },
  transfer_ownership: { organizer: "Robin" },
  save_lineup_template: { lineupId: "__lineup__" },
  apply_lineup_template: { eventId: t.seeded.thursdayId, templateId: "__template__" },
  delete_lineup_template: { templateId: "__template__" },
  suggest_people: {},
  invite_player: { profileId: "__profile__" },
  revoke_player_invite: { inviteId: "__pinvite__" },
  undo: { activityId: "__last__" },
});

/** Sam: an account in another crew Maya runs, so she may invite them here (ADR 0017). */
async function otherCrewAccount(): Promise<string> {
  await t.db.insert(s.user).values({ id: "user-sam", name: "Sam Rivera", email: "sam@example.test" });
  const [other] = await t.db.insert(s.crews).values({ name: "Beach 2s", timezone: "America/Chicago" }).returning();
  if (!other) throw new Error("no crew");
  await t.db.insert(s.crewMembers).values({ crewId: other.id, userId: MAYA_USER, role: "owner" });
  await t.db.insert(s.people).values({ crewId: other.id, name: "Sam Rivera", userId: "user-sam" });
  return "user-sam";
}

async function sampleFor(name: string): Promise<unknown> {
  const raw = JSON.stringify(samples()[name]);
  if (raw === undefined) throw new Error(`No sample input for ${name}: add one to guarantees.test.ts`);
  const league = (await t.db.query.series.findFirst({ where: (x, { eq }) => eq(x.kind, "league") }))?.id ?? "";
  const last = (await t.db.query.activity.findFirst({ orderBy: (x, { desc }) => desc(x.createdAt) }))?.id ?? "";
  const plans = await t.db.query.lineups.findMany({
    where: (x, { eq }) => eq(x.eventId, t.seeded.thursdayId),
    orderBy: (x, { asc }) => asc(x.name),
  });
  const entry = await t.db.query.charges.findFirst({ where: (x, { eq }) => eq(x.label, "Entry fee") });
  const court = await t.db.query.charges.findFirst({ where: (x, { eq }) => eq(x.label, "Court rental") });
  const template = raw.includes("__template__")
    ? await t.db.insert(s.lineups).values({ seriesId: league, name: "League 5-1" }).returning()
    : [];
  const invite = raw.includes("__invite__")
    ? await t.db
        .insert(s.crewInvites)
        .values({ crewId: t.seeded.crewId, tokenHash: "sample", expiresAt: new Date(NOW.getTime() + 86_400_000) })
        .returning()
    : [];
  const profile = raw.includes("__profile__") || raw.includes("__pinvite__") ? await otherCrewAccount() : "";
  const playerInvite = raw.includes("__pinvite__")
    ? await t.db
        .insert(s.crewPlayerInvites)
        .values({
          crewId: t.seeded.crewId,
          userId: profile,
          invitedBy: MAYA_USER,
          createdAt: NOW,
          expiresAt: new Date(NOW.getTime() + 86_400_000),
        })
        .returning()
    : [];
  return JSON.parse(
    raw
      .replaceAll("__profile__", profile)
      .replaceAll("__pinvite__", playerInvite[0]?.id ?? "")
      .replaceAll("__final__", entry?.id ?? "")
      .replaceAll("__draft__", court?.id ?? "")
      .replaceAll("__league__", league)
      .replaceAll("__last__", last)
      .replaceAll("__invite__", invite[0]?.id ?? "")
      .replaceAll("__template__", template[0]?.id ?? "")
      .replaceAll("__lineup2__", plans[1]?.id ?? "")
      .replaceAll("__lineup__", plans[0]?.id ?? ""),
  ) as unknown;
}

const commands = allCommands();

/** One undoable entry, so `undo`'s sample has something to reverse. */
async function seedUndoable() {
  await execute(t.ctx(), commands.find((c) => c.name === "set_rsvps") as AnyCommand, {
    eventId: t.seeded.thursdayId,
    rsvps: [{ person: "Chloe", status: "in" }],
  });
}

describe("registry", () => {
  it("has unique snake_case names, a description and a scope for every command", () => {
    const names = commands.map((c) => c.name);
    expect(new Set(names).size).toBe(names.length);
    for (const c of commands) {
      expect(c.name).toMatch(/^[a-z]+(_[a-z]+)*$/);
      expect(c.description.length, c.name).toBeGreaterThan(30);
      expect(SCOPES).toContain(c.scope);
    }
  });

  it("derives MCP annotations from the command kind", () => {
    for (const c of commands) {
      const a = annotationsFor(c);
      expect(a.openWorldHint).toBe(false);
      expect(a.readOnlyHint, c.name).toBe(c.kind === "read");
      if (c.kind === "read") expect(c.scope, `${c.name} is a read`).toBe("read");
    }
    expect(annotationsFor(commands.find((c) => c.name === "cancel_event") as AnyCommand)).toMatchObject({
      destructiveHint: true,
      idempotentHint: false,
    });
  });

  it("has a sample input for every command", () => {
    const missing = commands.map((c) => c.name).filter((n) => !(n in samples()));
    expect(missing).toEqual([]);
  });
});

describe("scopes", () => {
  it.each(commands.map((c) => [c.name, c] as const))("%s is refused without its scope", async (_n, cmd) => {
    const others = SCOPES.filter((x) => x !== cmd.scope) as Scope[];
    const r = await execute(t.agent(others), cmd, (await sampleFor(cmd.name)) as never);
    expect(r).toMatchObject({ ok: false, error: { code: "forbidden" } });
  });

  it.each(commands.map((c) => [c.name, c] as const))("%s works with the default organizer scopes", async (_n, cmd) => {
    await seedUndoable();
    const r = await execute(t.ctx(), cmd, (await sampleFor(cmd.name)) as never);
    expect(r.ok ? "ok" : r.error).toBe("ok");
  });
});

describe("privacy and output shape", () => {
  // Priya never opted in to showing her handle: it must never appear without admin.
  // Maya opted in (showPaymentHandle), so as a collector her handle may appear in money results only.
  const SECRETS = ["Zelle priya@example.com"];
  const OPTED_IN = "Venmo @maya-sets";
  const money = new Set(commands.filter((c) => c.scope === "money").map((c) => c.name));
  for (const n of [
    "get_money_summary",
    "get_charge",
    "list_charges",
    "draft_who_owes",
    "draft_chat_update",
    "draft_recap",
    "get_player_view",
  ])
    money.add(n);

  it.each(commands.map((c) => [c.name, c] as const))(
    "%s: plain JSON, no lineupCategory, no contact without admin",
    async (_n, cmd) => {
      await seedUndoable();
      const noAdmin = t.agent(SCOPES.filter((x) => x !== "admin"));
      const r = await execute(noAdmin, cmd, (await sampleFor(cmd.name)) as never);
      if (!r.ok) {
        // e.g. create_person is fine without admin; anything refused must say why.
        expect(r.error.code).toBe("forbidden");
        return;
      }
      const json = JSON.stringify(r);
      expect(JSON.parse(json)).toEqual(r);
      expect(json).not.toMatch(/lineupCategory|lineup_category/);
      for (const secret of SECRETS) expect(json).not.toContain(secret);
      if (!money.has(cmd.name)) expect(json).not.toContain(OPTED_IN);
    },
  );
});

/**
 * The crew's own state, for comparing before and after an undo: every crew table except the log and the push
 * queues (a queued "you moved up" isn't taken back). Versions and edit times are left out: an undo is a new
 * write, so it bumps them.
 */
async function crewState() {
  const tables = {
    crews: s.crews,
    people: s.people,
    venues: s.venues,
    series: s.series,
    seriesRoster: s.seriesRoster,
    events: s.events,
    rsvps: s.rsvps,
    lineups: s.lineups,
    lineupSlots: s.lineupSlots,
    charges: s.charges,
    chargeShares: s.chargeShares,
    crewMembers: s.crewMembers,
    crewInvites: s.crewInvites,
    crewPlayerInvites: s.crewPlayerInvites,
    attentionDismissals: s.attentionDismissals,
  };
  const out: Record<string, string[]> = {};
  for (const [name, table] of Object.entries(tables)) {
    const rows = (await t.db.select().from(table)) as Record<string, unknown>[];
    out[name] = rows
      .map((r) => JSON.stringify(Object.entries(r).filter(([k]) => k !== "version" && k !== "updatedAt")))
      .sort();
  }
  return out;
}

/** Run a write, confirming a consequential one the way the UI does (preview, then the token). */
async function runWrite(cmd: AnyCommand, input: unknown) {
  const first = await execute(t.ctx(), cmd, input as never);
  if (!first.ok || first.status !== "preview") return first;
  return execute(t.ctx(), cmd, input as never, { confirmToken: first.confirmToken });
}

/**
 * Undos that knowingly don't put every row back as it was, and why. Anything else that comes back different
 * is a bug in that command's undo (architecture review 2026-12-12 #4).
 */
const UNDO_LEAVES: Record<string, string> = {
  create_person: "undo archives the new person rather than deleting them: they may have answered or played since",
  invite_co_captain: "undo revokes the invite and keeps the row, so a used or revoked link says so",
  invite_player: "undo revokes the invite and keeps the row (ADR 0017: the invitee may have seen it)",
};

describe("undo", () => {
  const undoable = commands.filter((c) => c.kind !== "read" && c.undo && c.name !== "undo");

  it.each(undoable.map((c) => [c.name, c] as const))(
    "%s: undo puts the crew back as it was, and no row joins two crews",
    async (_n, cmd) => {
      const input = await sampleFor(cmd.name);
      const before = await crewState();
      const r = await runWrite(cmd, input);
      if (!r.ok || r.status !== "done") throw new Error(`${cmd.name}: ${JSON.stringify(r)}`);
      expect(await crossCrewRows(t.db)).toEqual([]);
      const entry = r.activityId
        ? await t.db.query.activity.findFirst({ where: (x, { eq }) => eq(x.id, r.activityId ?? "") })
        : undefined;
      // A sample that changed nothing, or a run that can't be undone this time, has nothing to check.
      if (!entry?.undo) return;
      const u = await execute(t.ctx(), undoCommand, { activityId: entry.id });
      expect(u.ok ? "ok" : u.error).toBe("ok");
      expect(await crossCrewRows(t.db)).toEqual([]);
      const after = await crewState();
      if (UNDO_LEAVES[cmd.name]) expect(after, UNDO_LEAVES[cmd.name]).not.toEqual(before);
      else expect(after).toEqual(before);
    },
  );
});

describe("push", () => {
  /** Rows waiting to be sent: player and captain notifications, and invites not yet announced. */
  const waiting = async () =>
    (await t.db.select().from(s.pushDeliveries)).length +
    (await t.db.select().from(s.captainPushDeliveries)).length +
    (await t.db.select().from(s.crewPlayerInvites)).filter((i) => !i.notifiedAt).length;
  const queuedBy = new Set<string>();

  it.each(commands.filter((c) => c.kind !== "read").map((c) => [c.name, c] as const))(
    "%s reports exactly when it queued something to send",
    async (_n, cmd) => {
      // Everyone has a device and Maya's account does too, so anything that can queue does.
      const people = await t.db.select().from(s.people);
      await t.db.insert(s.pushSubscriptions).values(
        people.map((p, i) => ({
          crewId: p.crewId,
          personId: p.id,
          via: "link" as const,
          endpoint: `https://fcm.googleapis.com/fcm/send/p${i}`,
          p256dh: "k",
          auth: "a",
        })),
      );
      await t.db
        .insert(s.accountPushSubscriptions)
        .values({ userId: MAYA_USER, endpoint: "https://fcm.googleapis.com/fcm/send/maya", p256dh: "k", auth: "a" });
      await seedUndoable();
      const input = await sampleFor(cmd.name);
      const before = await waiting();
      const heard: boolean[] = [];
      const first = await execute(t.ctx({ onWrite: (w) => heard.push(w.pushQueued) }), cmd, input as never);
      const r =
        first.ok && first.status === "preview"
          ? await execute(t.ctx({ onWrite: (w) => heard.push(w.pushQueued) }), cmd, input as never, {
              confirmToken: first.confirmToken,
            })
          : first;
      if (!r.ok || r.status !== "done") throw new Error(`${cmd.name}: ${JSON.stringify(r)}`);
      const queued = (await waiting()) > before;
      if (queued) queuedBy.add(cmd.name);
      expect(!!r.pushQueued).toBe(queued);
      expect(heard).toEqual([queued]);
    },
  );

  it("covers at least one command that queues (so the check above isn't vacuous)", () => {
    expect([...queuedBy]).toContain("invite_player");
  });
});

describe("undo data", () => {
  it("is stored with its command's undoVersion, and data of another shape is refused, not half-applied", async () => {
    const r = await runWrite(commands.find((c) => c.name === "update_person") as AnyCommand, {
      person: "Diego",
      nickname: "D",
    });
    if (!r.ok || r.status !== "done" || !r.activityId) throw new Error("no write");
    const id = r.activityId;
    const entry = () => t.db.query.activity.findFirst({ where: (x, { eq }) => eq(x.id, id) });
    expect((await entry())?.undoVersion).toBe(1);

    const { eq } = await import("drizzle-orm");
    // Saved by a release whose update_person undo had another shape.
    await t.db.update(s.activity).set({ undoVersion: 2 }).where(eq(s.activity.id, id));
    expect(await t.err(t.ctx(), undoCommand, { activityId: id })).toMatchObject({
      code: "rejected",
      message: expect.stringMatching(/older version of ocaptain/) as unknown,
    });
    // Same version, but a field this code doesn't know (renamed since): refused too, nothing changed.
    await t.db
      .update(s.activity)
      .set({ undoVersion: null, undo: { personId: t.seeded.people.diego, before: { nick: null }, after: {} } })
      .where(eq(s.activity.id, id));
    expect(await t.err(t.ctx(), undoCommand, { activityId: id })).toMatchObject({ code: "rejected" });
    expect(
      (await t.db.query.people.findFirst({ where: (x, { eq }) => eq(x.id, t.seeded.people.diego) }))?.nickname,
    ).toBe("D");
  });
});

describe("attention", () => {
  it("only suggests tools that exist", async () => {
    const cmd = commands.find((c) => c.name === "get_attention") as AnyCommand;
    const r = await execute(t.ctx(), cmd, { horizonDays: 60 } as never);
    if (!r.ok || r.status !== "done") throw new Error("get_attention failed");
    const items = (r.result as { items: { suggestedTools: string[] }[] }).items;
    expect(items.length).toBeGreaterThan(0);
    const names = new Set(commands.map((c) => c.name));
    for (const tool of items.flatMap((i) => i.suggestedTools)) expect(names).toContain(tool);
  });
});
