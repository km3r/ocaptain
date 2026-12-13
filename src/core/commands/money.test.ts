import { and, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import * as s from "@/db/schema";
import type { AnyCommand, CommandContext } from "./core";
import { execute, type InputOf, type OutputOf } from "./execute";
import { draftChatUpdate, getAttention, listActivity } from "./feed";
import {
  addCharge,
  claimPaid,
  deleteCharge,
  draftWhoOwes,
  finalizeCharge,
  getCharge,
  getMoneySummary,
  markPaid,
  resplitCharge,
  unmarkPaid,
  updateCharge,
} from "./money";
import { archivePerson } from "./people";
import { getPlayerView } from "./players";
import { allCommands, getCommand } from "./registry";
import { setRsvps } from "./rsvps";
import { setup } from "./testing";
import { undo } from "./undo";

let t: Awaited<ReturnType<typeof setup>>;
let entry: string; // Snowball Classic entry fee: $160 over 5, final; Maya collected, Jordan and Priya paid
let court: string; // Saturday 4s court rental: $96 over who's in, draft
let season: string; // League season fee, final
beforeEach(async () => {
  t = await setup();
  const byLabel = async (label: string) =>
    (await t.db.query.charges.findFirst({ where: eq(s.charges.label, label) }))?.id ?? "";
  [entry, court, season] = await Promise.all([byLabel("Entry fee"), byLabel("Court rental"), byLabel("Season fee")]);
});

/** Preview, check it's a preview, then confirm with the token, as an agent would. */
async function confirm<C extends AnyCommand>(c: CommandContext, cmd: C, input: InputOf<C>) {
  const preview = await execute(c, cmd, input);
  if (!preview.ok || preview.status !== "preview") throw new Error(`expected a preview: ${JSON.stringify(preview)}`);
  const done = await execute(c, cmd, input, { confirmToken: preview.confirmToken });
  if (!done.ok || done.status !== "done") throw new Error(`confirm failed: ${JSON.stringify(done)}`);
  return { preview, result: done.result as OutputOf<C> };
}
const lastActivityId = async () => (await t.ok(t.ctx(), listActivity, { limit: 1 })).entries[0]?.id ?? "";

describe("reading money", () => {
  it("a finalised charge shows locked shares, who's paid, and the collector's opted-in handle", async () => {
    const c = await t.ok(t.ctx(), getCharge, { chargeId: entry });
    expect(c).toMatchObject({ status: "final", total: "$160", paidCount: 3, shareCount: 5, outstanding: "$64" });
    expect(c.shares.find((x) => x.collector)).toMatchObject({ name: "Maya", paid: true });
    expect(c.shares.filter((x) => !x.paid).map((x) => x.name)).toEqual(["Diego", "Lena"]);
    expect(c.collector?.paymentHandle).toBe("Venmo @maya-sets");
    expect(c.estimate).toBeNull();
  });

  it("a draft has no shares, only a live estimate", async () => {
    const c = await t.ok(t.ctx(), getCharge, { chargeId: court });
    expect(c.shares).toEqual([]);
    expect(c.estimate).toMatchObject({ participants: 6, each: "$16", total: "$96" });
  });

  it("the summary totals what's owed by person, across charges", async () => {
    const m = await t.ok(t.ctx(), getMoneySummary, {});
    const ben = m.byPerson.find((p) => p.name === "Ben");
    expect(ben?.charges[0]?.title).toContain("Season fee");
    expect(m.byPerson.find((p) => p.name === "Diego")?.owes).toBe("$32");
    expect(m.outstandingCents).toBe(m.byPerson.reduce((n, p) => n + p.owesCents, 0));
    expect(m.drafts.map((d) => d.id)).toEqual([court]);
    expect(m.open.map((o) => o.id)).toEqual(expect.arrayContaining([entry, season]));
  });

  it("who-owes text lists debtors and how to pay; event updates carry the cost line", async () => {
    const w = await t.ok(t.ctx(), draftWhoOwes, { chargeId: entry });
    expect(w.text).toContain("Still owe: Diego $32, Lena $32");
    expect(w.text).toContain("Pay Maya · Venmo @maya-sets");
    // Everyone owes $32, so the Venmo link fills it in (Q8). The note names the event, not people.
    expect(w.payUrl).toMatch(/^https:\/\/venmo\.com\/maya-sets\?txn=pay&amount=32\.00&note=/);
    expect(w.payUrl).not.toMatch(/Diego|Lena/);
    expect(w.text).toContain(`Pay on Venmo: ${w.payUrl}`);
    expect(w.chat?.url).toMatch(/^https/);
    const ev = (await t.db.query.charges.findFirst({ where: eq(s.charges.id, court) }))?.eventId ?? "";
    expect((await t.ok(t.ctx(), draftChatUpdate, { eventId: ev })).text).toContain(
      "Est. $16 each (court rental), Venmo @maya-sets",
    );
    expect((await t.err(t.ctx(), draftWhoOwes, { chargeId: court })).code).toBe("rejected");
  });
});

describe("drafts", () => {
  it("add_charge validates split rules and owners", async () => {
    const ev = t.seeded.thursdayId;
    expect((await t.err(t.ctx(), addCharge, { eventId: ev, label: "Ref", split: "per_head" })).message).toMatch(
      /amount per person/,
    );
    const [ser] = await t.db.select().from(s.series).limit(1);
    expect(
      (
        await t.err(t.ctx(), addCharge, {
          seriesId: ser?.id ?? "",
          label: "Balls",
          totalCents: 4000,
          over: "attendees",
        })
      ).message,
    ).toMatch(/roster/);
    const ok = await t.ok(t.ctx(), addCharge, {
      eventId: ev,
      label: "Ref fee",
      split: "per_head",
      perHeadCents: 500,
      collector: "Maya",
    });
    expect(ok.estimate).toMatchObject({ participants: 7, each: "$5", total: "$35" });
  });

  it("update_charge edits drafts only, and undo restores the draft", async () => {
    const u = await t.ok(t.ctx(), updateCharge, { chargeId: court, totalCents: 12000 });
    expect(u.estimate?.each).toBe("$20");
    await t.ok(t.ctx(), undo, { activityId: await lastActivityId() });
    expect((await t.ok(t.ctx(), getCharge, { chargeId: court })).total).toBe("$96");
    expect((await t.err(t.ctx(), updateCharge, { chargeId: entry, label: "x" })).code).toBe("rejected");
  });

  it("update_charge: a series charge leaving custom goes back to its roster, not attendees", async () => {
    const series = (await t.db.query.charges.findFirst({ where: eq(s.charges.id, season) }))?.seriesId ?? "";
    const draft = await t.ok(t.ctx(), addCharge, { seriesId: series, label: "Jerseys", split: "custom" });
    const u = await t.ok(t.ctx(), updateCharge, { chargeId: draft.id, split: "even", totalCents: 30000 });
    expect(u).toMatchObject({ split: "even", over: "roster" });
  });

  it("delete_charge refuses once people have paid, and undo brings a draft back", async () => {
    expect((await t.err(t.ctx(), deleteCharge, { chargeId: entry })).message).toMatch(/already paid/);
    await t.ok(t.ctx(), deleteCharge, { chargeId: court });
    await t.ok(t.ctx(), undo, { activityId: await lastActivityId() });
    expect((await t.ok(t.ctx(), getCharge, { chargeId: court })).label).toBe("Court rental");
  });
});

describe("finalize_charge", () => {
  it("previews every share without changing anything, then locks them with the token", async () => {
    const draft = await t.ok(t.ctx(), addCharge, {
      eventId: t.seeded.thursdayId,
      label: "Balls",
      totalCents: 7000,
      collector: "Maya",
    });
    const before = (await t.activityRows()).length;
    const { preview, result } = await confirm(t.ctx(), finalizeCharge, { chargeId: draft.id });
    expect(preview.summary).toMatch(/\$70 over 7 people, \$10 each/);
    const notes = (preview.changes as { shares: { name: string; note: string | null }[] }).shares;
    expect(notes.find((x) => x.name === "Maya")?.note).toBe("collects, counts as paid now");
    expect(result).toMatchObject({ status: "final", shareCount: 7, paidCount: 1, outstanding: "$60" });
    expect(await t.activityRows()).toHaveLength(before + 1);
  });

  it("someone archived after saying they're in still gets a share of the event's cost", async () => {
    const charge = await t.db.query.charges.findFirst({ where: eq(s.charges.id, court) });
    const going = await t.db.query.rsvps.findFirst({
      where: and(eq(s.rsvps.eventId, charge?.eventId ?? ""), eq(s.rsvps.status, "in")),
    });
    await t.ok(t.ctx(), archivePerson, { person: going?.personId ?? "" });
    const { result } = await confirm(t.ctx(), finalizeCharge, { chargeId: court });
    expect(result.shares.map((x) => x.personId)).toContain(going?.personId);
    expect(result.shareCount).toBe(6);
  });

  it("a collector who isn't playing has no share: everyone in owes", async () => {
    const { result } = await confirm(t.ctx(), finalizeCharge, { chargeId: court });
    expect(result).toMatchObject({ shareCount: 6, paidCount: 0, outstanding: "$96" });
  });

  it("can be undone back to a draft until someone pays", async () => {
    await confirm(t.ctx(), finalizeCharge, { chargeId: court });
    await t.ok(t.ctx(), undo, { activityId: await lastActivityId() });
    expect((await t.ok(t.ctx(), getCharge, { chargeId: court })).status).toBe("draft");

    await confirm(t.ctx(), finalizeCharge, { chargeId: court });
    const finalizeId = await lastActivityId();
    const payer = (await t.ok(t.ctx(), getCharge, { chargeId: court })).shares.find((x) => !x.paid)?.name ?? "";
    await confirm(t.ctx(), markPaid, { chargeId: court, people: [{ person: payer }] });
    expect((await t.err(t.ctx(), undo, { activityId: finalizeId })).code).toBe("conflict");
  });

  it("a token for a different charge state is refused", async () => {
    const p = await execute(t.ctx(), finalizeCharge, { chargeId: court });
    if (!p.ok || p.status !== "preview") throw new Error("no preview");
    await t.ok(t.ctx(), updateCharge, { chargeId: court, totalCents: 10000 }); // version moves on
    const r = await execute(t.ctx(), finalizeCharge, { chargeId: court }, { confirmToken: p.confirmToken });
    expect(r).toMatchObject({ ok: false, error: { code: "confirm_invalid" } });
  });

  it("refuses a token when who's in changed since the preview (the shares would differ)", async () => {
    const p = await execute(t.ctx(), finalizeCharge, { chargeId: court });
    if (!p.ok || p.status !== "preview") throw new Error("no preview");
    const charge = await t.db.query.charges.findFirst({ where: eq(s.charges.id, court) });
    const going = await t.db.query.rsvps.findFirst({
      where: and(eq(s.rsvps.eventId, charge?.eventId ?? ""), eq(s.rsvps.status, "in")),
    });
    await t.ok(t.ctx(), setRsvps, {
      eventId: charge?.eventId ?? "",
      rsvps: [{ person: going?.personId ?? "", status: "out" }],
    });
    const r = await execute(t.ctx(), finalizeCharge, { chargeId: court }, { confirmToken: p.confirmToken });
    expect(r).toMatchObject({ ok: false, error: { code: "confirm_invalid" } });
    expect(await t.db.select().from(s.chargeShares).where(eq(s.chargeShares.chargeId, court))).toEqual([]);
  });
});

describe("payments", () => {
  it("mark_paid records method and who marked it, updates attention, and undo unmarks", async () => {
    const { result } = await confirm(t.agent(["read", "money"]), markPaid, {
      chargeId: entry,
      people: [{ person: "Diego", method: "Venmo", note: "sent Friday" }],
    });
    expect(result.shares.find((x) => x.name === "Diego")).toMatchObject({
      paid: true,
      method: "Venmo",
      note: "sent Friday",
    });
    const rows = await t.db.select().from(s.chargeShares).where(eq(s.chargeShares.chargeId, entry));
    expect(rows.find((r) => r.personId === t.seeded.people.diego)?.markedBy).toBe("user-maya");
    const { items } = await t.ok(t.ctx(), getAttention, { horizonDays: 10 });
    expect(items.find((i) => i.chargeId === entry)?.detail).toBe("Lena owes.");

    await t.ok(t.ctx(), undo, { activityId: await lastActivityId() });
    expect((await t.ok(t.ctx(), getCharge, { chargeId: entry })).outstanding).toBe("$64");
  });

  it("marking someone who already paid changes nothing; unmark makes them owe again", async () => {
    expect((await t.err(t.ctx(), markPaid, { chargeId: entry, people: [{ person: "Jordan" }] })).code).toBe("rejected");
    const { result } = await confirm(t.ctx(), unmarkPaid, { chargeId: entry, people: ["Jordan"] });
    expect(result.outstanding).toBe("$96");
    await t.ok(t.ctx(), undo, { activityId: await lastActivityId() });
    expect((await t.ok(t.ctx(), getCharge, { chargeId: entry })).outstanding).toBe("$64");
  });

  it("people without a share are named, not silently skipped", async () => {
    const err = await t.err(t.ctx(), markPaid, { chargeId: entry, people: [{ person: "Ren" }] });
    expect(err.message).toBe("Ren has no share in “Entry fee”.");
  });
});

describe("resplit_charge", () => {
  it("someone unpaid drops: the rest re-divides, paid shares stay; undo restores", async () => {
    const { preview, result } = await confirm(t.ctx(), resplitCharge, {
      chargeId: entry,
      people: ["Maya", "Jordan", "Priya", "Diego"],
    });
    expect(preview.summary).toContain("drops Lena");
    expect(result.shares.find((x) => x.name === "Diego")?.amount).toBe("$64");
    expect(result.shares.filter((x) => x.paid).map((x) => x.amount)).toEqual(["$32", "$32", "$32"]);
    expect(result.total).toBe("$160");

    await t.ok(t.ctx(), undo, { activityId: await lastActivityId() });
    expect((await t.ok(t.ctx(), getCharge, { chargeId: entry })).shares.map((x) => x.amount)).toEqual(
      Array(5).fill("$32"),
    );
  });

  it("refuses totals below what's already been paid", async () => {
    const err = await t.err(t.ctx(), resplitCharge, { chargeId: entry, totalCents: 5000 });
    expect(err.code).toBe("rejected");
    expect(err.message).toMatch(/already paid more than the total/);
  });

  it("custom: amounts may include people who paid (same amount); a changed paid amount is refused by name", async () => {
    const ev = t.seeded.thursdayId;
    const draft = await t.ok(t.ctx(), addCharge, { eventId: ev, label: "Balls", split: "custom" });
    await confirm(t.ctx(), finalizeCharge, { chargeId: draft.id, amounts: { Diego: 1000, Lena: 2000 } });
    await confirm(t.ctx(), markPaid, { chargeId: draft.id, people: [{ person: "Diego" }] });

    const changed = await t.err(t.ctx(), resplitCharge, { chargeId: draft.id, amounts: { Diego: 1500, Lena: 1500 } });
    expect(changed).toMatchObject({ code: "rejected", message: expect.stringMatching(/^Diego already paid \$10/) });

    const { result } = await confirm(t.ctx(), resplitCharge, {
      chargeId: draft.id,
      amounts: { Diego: 1000, Lena: 1500 },
    });
    // By name: a row doesn't jump when it's marked paid.
    expect(result.shares.map((x) => [x.name, x.amount, x.paid])).toEqual([
      ["Diego", "$10", true],
      ["Lena", "$15", false],
    ]);
  });

  it("drafts are re-split by editing, not with resplit_charge", async () => {
    expect((await t.err(t.ctx(), resplitCharge, { chargeId: court })).code).toBe("rejected");
  });
});

describe("season fees in get_attention", () => {
  it("lists unpaid season fees with the series, not an event", async () => {
    const t = await setup();
    const { items } = await t.ok(t.ctx(), getAttention, {});
    const fee = items.find((i) => i.seriesId && i.kind === "unpaid");
    expect(fee).toMatchObject({
      eventId: null,
      title: expect.stringMatching(/still to pay$/),
      detail: expect.stringContaining("Ben"),
    });
    expect(fee?.when).toMatch(/^Season fee/);
    expect(fee?.suggestedTools).toContain("mark_paid");
  });
});

describe("claim_paid (M7: I sent it)", () => {
  const diego = () => t.player(t.seeded.people.diego);

  it("records a claim that still counts as owed, shows it to organizers, and can be taken back", async () => {
    await t.ok(diego(), claimPaid, { chargeId: entry });
    const charge = await t.ok(t.ctx(), getCharge, { chargeId: entry });
    const share = charge.shares.find((sh) => sh.name === "Diego");
    expect(share).toMatchObject({ paid: false, claimedAt: expect.any(String) });
    expect(charge.outstandingCents).toBeGreaterThan(0);
    const m = await t.ok(t.ctx(), getMoneySummary, {});
    expect(m.claims).toEqual([expect.objectContaining({ chargeId: entry, name: "Diego", amount: "$32" })]);
    expect(m.byPerson.find((p) => p.name === "Diego")?.owes).toBe("$32");
    const v = await t.ok(diego(), getPlayerView, {});
    expect(v.money.lines.find((l) => l.chargeId === entry)?.claimedAt).toEqual(expect.any(String));
    const feed = await t.ok(t.ctx(), listActivity, {});
    expect(feed.entries[0]?.summary).toMatch(/^Diego says they paid \$32 for Snowball Classic/);

    await t.ok(diego(), claimPaid, { chargeId: entry, claimed: false });
    expect((await t.ok(t.ctx(), getMoneySummary, {})).claims).toEqual([]);
  });

  it("survives deleting the charge and undoing it", async () => {
    await confirm(t.ctx(), finalizeCharge, { chargeId: court });
    const owed = (await t.ok(t.ctx(), getCharge, { chargeId: court })).shares.find((sh) => !sh.paid);
    if (!owed) throw new Error("no unpaid share");
    await t.ok(t.player(owed.personId), claimPaid, { chargeId: court });
    await t.ok(t.ctx(), deleteCharge, { chargeId: court });
    await t.ok(t.ctx(), undo, { activityId: await lastActivityId() });
    const back = (await t.ok(t.ctx(), getCharge, { chargeId: court })).shares.find(
      (sh) => sh.personId === owed.personId,
    );
    expect(back).toMatchObject({ paid: false, claimedAt: expect.any(String) });
  });

  it("is only for the player's own unpaid, final share, and organizers mark it paid as usual", async () => {
    expect((await t.err(diego(), claimPaid, { chargeId: court })).code).toBe("rejected"); // a draft
    expect((await t.err(t.player(t.seeded.people.jordan), claimPaid, { chargeId: entry })).code).toBe("rejected"); // paid
    expect((await t.err(t.ctx(), claimPaid, { chargeId: entry })).code).toBe("forbidden");
    expect(getCommand("claim_paid")).toBeDefined();
    expect(allCommands().some((c) => c.name === "claim_paid")).toBe(false);
    await t.ok(diego(), claimPaid, { chargeId: entry });
    const preview = await execute(t.ctx(), markPaid, { chargeId: entry, people: [{ person: "Diego" }] });
    if (!preview.ok || preview.status !== "preview") throw new Error("expected a preview");
    await t.ok(
      t.ctx(),
      markPaid,
      { chargeId: entry, people: [{ person: "Diego" }] },
      { confirmToken: preview.confirmToken },
    );
    expect((await t.ok(t.ctx(), getMoneySummary, {})).claims).toEqual([]);
  });
});
