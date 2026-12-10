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
