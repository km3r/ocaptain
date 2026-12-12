import { describe, expect, it } from "vitest";
import { attentionPath, computeAttention, type EventSnapshot } from "./attention";
import { FORMATS } from "./formats";
import type { Attendee } from "./types";

const now = new Date("2026-12-02T18:00:00Z");
const h = (hours: number) => new Date(now.getTime() + hours * 3_600_000);
const a = (id: string, positions: Attendee["positions"], status: Attendee["status"] = "in"): Attendee => ({
  id,
  name: id,
  positions,
  status,
});

// Short a middle: Diego could play it, but he's one of only two outsides.
const thursdayRoster = [
  a("maya", ["S"]),
  a("jordan", ["OH"]),
  a("diego", ["OH", "MB"]),
  a("sam", ["MB"]),
  a("alex", ["OPP"]),
  a("kai", ["OPP"]),
  a("tasha", ["L"]),
];

const base = (over: Partial<EventSnapshot>): EventSnapshot => ({
  id: "ev",
  title: "Thu vs Net Results",
  startsAt: h(25),
  status: "scheduled",
  format: FORMATS["6s_5-1"],
  attendees: thursdayRoster,
  lineupCount: 1,
  charges: [],
  ...over,
});

const kinds = (items: ReturnType<typeof computeAttention>) => items.map((i) => i.kind);

describe("computeAttention", () => {
  it("flags a short middle tomorrow as high severity with a readable title", () => {
    const [item] = computeAttention(now, [base({})]);
    expect(item).toMatchObject({ kind: "short_positions", severity: "high", eventId: "ev" });
    expect(item?.title).toBe("Thu vs Net Results: short a middle");
    // 7 in for 6 spots, and still short: the detail says why instead of a count that reads like a contradiction.
    expect(item?.detail).toBe("7 are in, but only sam plays middle first (diego is needed elsewhere).");
    expect(item?.suggestedTools).toContain("draft_chat_update");
  });

  it("says what's short in plain words, and why, for every shape of shortage", () => {
    const words = (attendees: Attendee[], format = FORMATS["6s_5-1"]) => {
      const [item] = computeAttention(now, [base({ attendees, format })]);
      return [item?.title, item?.detail];
    };
    // Two positions short, and short-handed too (the libero is optional, so never short).
    const noSetterNoLibero = thursdayRoster.filter((x) => x.id !== "maya" && x.id !== "tasha");
    expect(words(noSetterNoLibero)).toEqual([
      "Thu vs Net Results: short a setter and a middle",
      "Only 5 are in, and it takes 6 on court. Nobody plays setter first; only sam plays middle first (diego is needed elsewhere).",
    ]);
    // A format with no positions: a headcount.
    expect(words([a("x", []), a("y", []), a("z", []), a("w", [])], FORMATS["6s_rec"])).toEqual([
      "Thu vs Net Results: short 2 players",
      "Only 4 are in, and it takes 6 on court.",
    ]);
    expect(words([a("x", [], "invited")], FORMATS["2s"])).toEqual([
      "Thu vs Net Results: short 2 players",
      "Nobody is in yet, and it takes 2 on court.",
    ]);
    // One can cover, an outside still short.
    const oneFlexer = [
      a("maya", ["S"]),
      a("sam", ["MB"]),
      a("mo", ["MB"]),
      a("alex", ["OPP"]),
      a("kim", ["S", "OH"]),
      a("tasha", ["L"]),
      a("x", ["DS"]),
    ];
    expect(words(oneFlexer)).toEqual([
      "Thu vs Net Results: short an outside",
      "7 are in, but nobody plays outside first (kim can cover one).",
    ]);
  });

  it("isn't short when later choices fill the gaps without opening another one", () => {
    // Only Diego plays outside first, but Kim (a spare setter) and Lee (the libero) list it too.
    const flexers = [
      ...thursdayRoster.filter((x) => x.id !== "jordan"),
      a("mo", ["MB"]),
      a("kim", ["S", "OH"]),
      a("lee", ["L", "OH"]),
    ];
    expect(kinds(computeAttention(now, [base({ attendees: flexers })]))).toEqual([]);
    // Plays anywhere covers too.
    const anywhere = [...thursdayRoster, a("rio", [])];
    expect(kinds(computeAttention(now, [base({ attendees: anywhere })]))).toEqual([]);
  });

  it("a lineup with someone who's in on every spot means nothing is short", () => {
    const full = { S: "maya", OH1: "jordan", MB1: "sam", OPP: "alex", OH2: "diego", MB2: "kai" };
    const lineups = [{ system: "standard" as const, assignments: full }];
    expect(kinds(computeAttention(now, [base({ lineups })]))).toEqual([]);
    // Once someone in it drops, the lineup no longer covers it.
    const kaiOut = thursdayRoster.map((x) => (x.id === "kai" ? { ...x, status: "out" as const } : x));
    expect(kinds(computeAttention(now, [base({ lineups, attendees: kaiOut })]))).toEqual(["short_positions"]);
  });

  it("with the single-middle rule on, one middle isn't short a middle (whatever the lineups say)", () => {
    expect(kinds(computeAttention(now, [base({ allowTypewriter: true })]))).toEqual([]);
    expect(kinds(computeAttention(now, [base({ allowTypewriter: false })]))).toEqual(["short_positions"]);
  });

  it("further out than 3 days, unanswered invites don't make an event short", () => {
    const pending = [...thursdayRoster, a("mb2", ["MB"])].map((x) =>
      x.id === "maya" ? x : { ...x, status: "invited" as const },
    );
    expect(computeAttention(now, [base({ startsAt: h(24 * 6), attendees: pending })])).toEqual([]);
  });

  it("further out, flags a definite shortage (short even if everyone says yes)", () => {
    const noMiddles = thursdayRoster.filter((x) => x.id !== "sam").map((x) => ({ ...x, status: "invited" as const }));
    const [item] = computeAttention(now, [base({ startsAt: h(24 * 6), attendees: noMiddles })]);
    expect(item).toMatchObject({
      kind: "short_positions",
      severity: "medium",
      title: "Thu vs Net Results: short 2 middles",
    });
    expect(item?.detail).toBe(
      "Nobody is in so far. Even if everyone who hasn't answered comes, nobody plays middle first (diego is needed elsewhere).",
    );
  });

  it("within 3 days, short is short (people need chasing)", () => {
    const pending = thursdayRoster.map((x) => ({ ...x, status: "invited" as const }));
    expect(computeAttention(now, [base({ startsAt: h(60), attendees: pending })])[0]?.kind).toBe("short_positions");
  });

  it("ignores events beyond the horizon, in the past, or cancelled", () => {
    expect(computeAttention(now, [base({ startsAt: h(24 * 11) })])).toEqual([]);
    expect(computeAttention(now, [base({ startsAt: h(-30) })])).toEqual([]);
    expect(computeAttention(now, [base({ status: "cancelled" })])).toEqual([]);
  });

  it("a cancelled event still flags unpaid finalised charges, and nothing else", () => {
    const paidOne = { personId: "maya", amountCents: 4800, paidAt: now };
    const final = {
      id: "c1",
      label: "Court rental",
      status: "final" as const,
      shares: [paidOne, { personId: "diego", amountCents: 4800, paidAt: null }],
    };
    const draft = { id: "c2", label: "Balls", status: "draft" as const, shares: [] };
    const items = computeAttention(now, [base({ status: "cancelled", startsAt: h(-30), charges: [final, draft] })]);
    expect(items.map((i) => [i.kind, i.chargeId])).toEqual([["unpaid", "c1"]]);
  });

  it("asks for a lineup for positional events within 3 days, not for open gym", () => {
    expect(kinds(computeAttention(now, [base({ lineupCount: 0, allowTypewriter: true })]))).toEqual(["no_lineup"]);
    expect(computeAttention(now, [base({ format: FORMATS.open, lineupCount: 0, attendees: [a("x", [])] })])).toEqual(
      [],
    );
  });

  it("warns about a closing RSVP deadline with unanswered invites", () => {
    const items = computeAttention(now, [
      base({
        format: FORMATS["4s"],
        startsAt: h(64),
        rsvpDeadline: h(20),
        attendees: [a("s", ["S"]), a("x", []), a("y", []), a("z", []), a("w", [], "invited")],
      }),
    ]);
    expect(items).toEqual([
      expect.objectContaining({ kind: "rsvp_deadline", severity: "high", detail: "1 person hasn't answered yet." }),
    ]);
  });

  it("lists unpaid people by name, and keeps them after the game without making them urgent", () => {
    const charge = {
      id: "c1",
      label: "Entry fee",
      status: "final" as const,
      shares: [
        { personId: "maya", amountCents: 3200, paidAt: now },
        { personId: "diego", amountCents: 3200, paidAt: null },
      ],
    };
    const names = (id: string) => id.charAt(0).toUpperCase() + id.slice(1);
    const upcoming = computeAttention(now, [base({ allowTypewriter: true, charges: [charge] })], { names });
    expect(upcoming).toEqual([
      expect.objectContaining({ kind: "unpaid", severity: "medium", chargeId: "c1", detail: "Diego owes." }),
    ]);
    const past = computeAttention(now, [base({ startsAt: h(-26), endsAt: h(-24), charges: [charge] })]);
    expect(past).toEqual([expect.objectContaining({ kind: "unpaid", severity: "medium" })]);
  });

  it("doesn't look back: a game that's over brings no recap or draft-charge item", () => {
    const draft = { id: "c2", label: "Court rental", status: "draft" as const, shares: [] };
    const final = { id: "c3", label: "Balls", status: "final" as const, shares: [] };
    expect(computeAttention(now, [base({ startsAt: h(-5), endsAt: h(-3), charges: [draft, final] })])).toEqual([]);
  });

  it("sorts high severity first, then by time", () => {
    const items = computeAttention(now, [
      base({ id: "later", startsAt: h(24 * 5), title: "Later" }),
      base({ id: "soon", startsAt: h(10), title: "Soon" }),
    ]);
    expect(items.map((i) => i.eventId)).toEqual(["soon", "later"]);
  });
});

describe("season fees", () => {
  const fee = (finalizedDaysAgo: number, paid: boolean[]) => ({
    id: "fee",
    seriesId: "league",
    seriesName: "Coed 6s Winter",
    label: "Season fee",
    finalizedAt: h(-24 * finalizedDaysAgo),
    shares: paid.map((p, i) => ({ personId: `p${i}`, amountCents: 9000, paidAt: p ? h(-1) : null })),
  });

  it("flags unpaid season fees on the series, urgent after two weeks", () => {
    const [recent] = computeAttention(now, [], { seriesCharges: [fee(3, [true, false])] });
    expect(recent).toMatchObject({
      kind: "unpaid",
      severity: "medium",
      eventId: null,
      seriesId: "league",
      chargeId: "fee",
      title: "Coed 6s Winter season fee: 1 still to pay",
      detail: "p1 owes.",
    });
    expect(computeAttention(now, [], { seriesCharges: [fee(20, [false])] })[0]?.severity).toBe("high");
    expect(computeAttention(now, [], { seriesCharges: [fee(20, [true, true])] })).toEqual([]);
  });
});

describe("reminder drafts (M5)", () => {
  const full = [...thursdayRoster, a("ren", ["MB"])];

  it("game_soon: within a day, only where there's a chat or link to post to", () => {
    expect(kinds(computeAttention(now, [base({ startsAt: h(20), attendees: full })]))).toEqual([]);
    const [item] = computeAttention(now, [base({ startsAt: h(20), attendees: full, remindable: true })]);
    expect(item).toMatchObject({ kind: "game_soon", severity: "low", suggestedTools: ["draft_chat_update"] });
    expect(kinds(computeAttention(now, [base({ startsAt: h(30), attendees: full, remindable: true })]))).toEqual([]);
  });

  it("leaves out dismissed reminders while the game keeps its time (ADR 0021)", () => {
    const ev = base({ startsAt: h(20), attendees: full, remindable: true });
    const [item] = computeAttention(now, [ev]);
    expect(item).toMatchObject({ kind: "game_soon", dismissable: true });
    const dismissed = [{ kind: "game_soon" as const, eventId: "ev", eventStartsAt: h(20) }];
    expect(computeAttention(now, [ev], { dismissed })).toEqual([]);
    // Another game, or this one moved: still shown.
    expect(kinds(computeAttention(now, [{ ...ev, id: "other" }], { dismissed }))).toEqual(["game_soon"]);
    expect(kinds(computeAttention(now, [{ ...ev, startsAt: h(21) }], { dismissed }))).toEqual(["game_soon"]);
  });

  it("marks only reminders dismissable", () => {
    const people = [...full, a("chloe", ["S"], "maybe")];
    const items = computeAttention(now, [
      base({ startsAt: h(20), attendees: people, remindable: true, lineupCount: 0 }),
    ]);
    expect(items.map((i) => [i.kind, i.dismissable])).toEqual([
      ["maybes_pending", false],
      ["no_lineup", false],
    ]);
  });

  it("maybes_pending: names maybes and the silent within 48h, instead of game_soon", () => {
    const people = [...full, a("chloe", ["S"], "maybe"), a("lena", ["DS"], "invited")];
    const [item] = computeAttention(now, [base({ startsAt: h(20), attendees: people, remindable: true })]);
    expect(item).toMatchObject({
      kind: "maybes_pending",
      severity: "high",
      title: "Thu vs Net Results: 2 haven't said yes or no",
    });
    expect(item?.detail).toBe("Maybe: chloe. No answer: lena.");
    // A closing deadline already has its own item.
    const withDeadline = computeAttention(now, [
      base({ startsAt: h(40), rsvpDeadline: h(10), attendees: people, remindable: true }),
    ]);
    expect(kinds(withDeadline)).toEqual(["rsvp_deadline"]);
  });

  it("waitlist_spot: a spot under the capacity with someone waiting", () => {
    const people = [...full, a("ben", ["OH"], "waitlist"), a("omar", ["MB"], "waitlist")];
    const [item] = computeAttention(now, [base({ attendees: people, capacity: 9, waitlist: ["ben", "omar"] })], {
      names: (id) => id.toUpperCase(),
    });
    expect(item).toMatchObject({ kind: "waitlist_spot", title: "Thu vs Net Results: a spot opened" });
    expect(item?.detail).toBe("BEN is next on the waitlist. Move them in and tell them.");
    expect(kinds(computeAttention(now, [base({ attendees: people, capacity: 8, waitlist: ["ben"] })]))).toEqual([]);
  });

  it("payment_claimed: someone says they paid; nothing once it's marked", () => {
    const charge = (claimedAt: Date | null, paidAt: Date | null) => ({
      id: "c",
      label: "Court rental",
      status: "final" as const,
      shares: [{ personId: "jordan", amountCents: 1200, paidAt, claimedAt }],
    });
    const claimed = computeAttention(now, [base({ attendees: full, charges: [charge(h(-1), null)] })]);
    expect(claimed.find((i) => i.kind === "payment_claimed")).toMatchObject({
      title: "jordan says they paid $12",
      detail: "Thu vs Net Results court rental: check, then mark it paid.",
      suggestedTools: ["get_charge", "mark_paid"],
    });
    expect(kinds(computeAttention(now, [base({ attendees: full, charges: [charge(h(-1), h(-1))] })]))).not.toContain(
      "payment_claimed",
    );
  });
});

describe("attentionPath", () => {
  it("opens where a captain acts on the item", () => {
    expect(attentionPath({ kind: "no_lineup", eventId: "e" })).toBe("/events/e/lineups");
    expect(attentionPath({ kind: "unpaid", eventId: null, seriesId: "s" })).toBe("/series/s/money");
    expect(attentionPath({ kind: "maybes_pending", eventId: "e" })).toBe("/events/e#update");
    expect(attentionPath({ kind: "short_positions", eventId: "e" })).toBe("/events/e");
  });
});
