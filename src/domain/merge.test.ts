import { describe, expect, it } from "vitest";
import {
  mergeDetails,
  planLinks,
  planRosters,
  planRsvps,
  planShares,
  planSlots,
  type MergeDetails,
  type MergeLinks,
} from "./merge";

const t = (iso: string) => new Date(`2026-12-0${iso}T18:00:00Z`);

describe("planRsvps", () => {
  it("moves answers only the duplicate gave", () => {
    expect(planRsvps([], [{ eventId: "e1", status: "in", updatedAt: t("1") }])).toEqual({
      move: ["e1"],
      replace: [],
      drop: [],
    });
  });

  it("keeps the later answer when both answered", () => {
    const keep = [
      { eventId: "old", status: "in" as const, updatedAt: t("1") },
      { eventId: "new", status: "out" as const, updatedAt: t("3") },
    ];
    const dup = [
      { eventId: "old", status: "out" as const, updatedAt: t("2") },
      { eventId: "new", status: "in" as const, updatedAt: t("2") },
    ];
    expect(planRsvps(keep, dup)).toEqual({ move: [], replace: ["old"], drop: ["new"] });
  });

  it("keeps the kept person's answer on a tie", () => {
    const at = t("2");
    expect(
      planRsvps([{ eventId: "e", status: "in", updatedAt: at }], [{ eventId: "e", status: "out", updatedAt: at }]),
    ).toEqual({ move: [], replace: [], drop: ["e"] });
  });
});

describe("planRosters", () => {
  it("moves, de-duplicates, and keeps the stronger role", () => {
    const keep = [
      { seriesId: "both-sub", role: "sub" as const },
      { seriesId: "both-reg", role: "regular" as const },
    ];
    const dup = [
      { seriesId: "only-dup", role: "sub" as const },
      { seriesId: "both-sub", role: "regular" as const },
      { seriesId: "both-reg", role: "sub" as const },
    ];
    expect(planRosters(keep, dup)).toEqual({
      move: ["only-dup"],
      drop: ["both-sub", "both-reg"],
      promote: ["both-sub"],
    });
  });
});

describe("planSlots", () => {
  it("moves the duplicate's spots, and empties one where the kept person already plays", () => {
    const slots = [
      { lineupId: "A", slotKey: "OH1", personId: "dup" },
      { lineupId: "B", slotKey: "OH1", personId: "dup" },
      { lineupId: "B", slotKey: "S", personId: "keep" },
      { lineupId: "B", slotKey: "L", personId: "other" },
    ];
    expect(planSlots(slots, "keep", "dup")).toEqual({
      move: [{ lineupId: "A", slotKey: "OH1" }],
      clear: [{ lineupId: "B", slotKey: "OH1" }],
    });
  });
});

describe("planShares", () => {
  const share = (chargeId: string, amountCents: number, paid = false, claimed: Date | null = null) => ({
    chargeId,
    amountCents,
    paidAt: paid ? t("2") : null,
    claimedAt: claimed,
  });

  it("moves a share only the duplicate has, as is", () => {
    expect(planShares([share("a", 1200)], [share("b", 1500, true)])).toEqual({
      move: ["b"],
      combine: [],
      refuse: [],
    });
  });

  it("combines two unpaid shares of one charge into one line with both amounts", () => {
    const plan = planShares([share("c", 1200, false, t("1"))], [share("c", 1201, false, t("3"))]);
    expect(plan.combine).toEqual([
      { chargeId: "c", keepCents: 1200, dupCents: 1201, amountCents: 2401, paid: false, claimedAt: t("3") },
    ]);
    expect(plan.refuse).toEqual([]);
  });

  it("combines two paid shares as paid", () => {
    expect(planShares([share("c", 1000, true)], [share("c", 1000, true)]).combine).toEqual([
      { chargeId: "c", keepCents: 1000, dupCents: 1000, amountCents: 2000, paid: true, claimedAt: null },
    ]);
  });

  it("refuses a charge where only one of the two shares is paid", () => {
    expect(planShares([share("c", 1000, true)], [share("c", 1000)]).refuse).toEqual(["c"]);
    expect(planShares([share("c", 1000)], [share("c", 1000, true)]).refuse).toEqual(["c"]);
  });

  it("never changes a total: the sum of what both owe is the same before and after", () => {
    const keep = [share("x", 333), share("y", 500, true)];
    const dup = [share("x", 334), share("y", 499, true), share("z", 700)];
    const plan = planShares(keep, dup);
    const before = [...keep, ...dup].reduce((n, x) => n + x.amountCents, 0);
    const moved = dup.filter((d) => plan.move.includes(d.chargeId)).reduce((n, x) => n + x.amountCents, 0);
    const combined = plan.combine.reduce((n, x) => n + x.amountCents, 0);
    const untouched = keep.filter((k) => !plan.combine.some((c) => c.chargeId === k.chargeId));
    expect(moved + combined + untouched.reduce((n, x) => n + x.amountCents, 0)).toBe(before);
  });
});

describe("mergeDetails", () => {
  const blank: MergeDetails = {
    nickname: null,
    positions: [],
    phone: null,
    paymentHandle: null,
    showPaymentHandle: false,
    notes: null,
    lineupCategory: null,
  };

  it("keeps the kept person's details and fills blanks from the duplicate", () => {
    const keep = { ...blank, positions: ["MB" as const], phone: "555-0100", notes: "  " };
    const dup = {
      ...blank,
      nickname: "Sammy",
      positions: ["OH" as const],
      phone: "555-0199",
      paymentHandle: "Venmo @sam",
      showPaymentHandle: true,
      notes: "Lefty",
      lineupCategory: "M",
    };
    const { patch, filled } = mergeDetails(keep, dup);
    expect(patch).toEqual({
      nickname: "Sammy",
      notes: "Lefty",
      paymentHandle: "Venmo @sam",
      showPaymentHandle: true,
      lineupCategory: "M",
    });
    expect(filled).toEqual(["nickname", "notes", "paymentHandle"]);
  });

  it("never names the lineup category it fills", () => {
    expect(mergeDetails(blank, { ...blank, lineupCategory: "F" }).filled).toEqual([]);
  });

  it("leaves a kept payment handle and its visibility alone", () => {
    const keep = { ...blank, paymentHandle: "Zelle sam@x", showPaymentHandle: false };
    expect(mergeDetails(keep, { ...blank, paymentHandle: "Venmo @sam", showPaymentHandle: true }).patch).toEqual({});
  });
});

describe("planLinks", () => {
  const none: MergeLinks = { userId: null, playerToken: null, calendarToken: null, archived: false };

  it("refuses two different accounts", () => {
    expect(planLinks({ ...none, userId: "u1" }, { ...none, userId: "u2" })).toEqual({
      ok: false,
      reason: "two_accounts",
    });
  });

  it("moves the duplicate's account, link and feed when the kept person has none", () => {
    expect(planLinks(none, { ...none, userId: "u2", playerToken: "p2", calendarToken: "c2" })).toMatchObject({
      ok: true,
      userId: "u2",
      playerToken: "p2",
      calendarToken: "c2",
      accountMoves: true,
      linkMoves: true,
      feedMoves: true,
      linkStops: false,
      feedStops: false,
    });
  });

  it("keeps the kept person's link; the duplicate's stops", () => {
    expect(planLinks({ ...none, playerToken: "p1" }, { ...none, playerToken: "p2" })).toMatchObject({
      ok: true,
      playerToken: "p1",
      linkMoves: false,
      linkStops: true,
    });
  });

  it("is active if either was, and says when that restores the kept person", () => {
    expect(planLinks({ ...none, archived: true }, none)).toMatchObject({ archived: false, restores: true });
    expect(planLinks(none, { ...none, archived: true })).toMatchObject({ archived: false, restores: false });
    expect(planLinks({ ...none, archived: true }, { ...none, archived: true })).toMatchObject({
      archived: true,
      restores: false,
    });
  });
});
