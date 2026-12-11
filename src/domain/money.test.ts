import { describe, expect, it } from "vitest";
import {
  estimateShares,
  formatCents,
  MoneyError,
  PaidShareError,
  parseCents,
  paymentLink,
  venmoUsername,
  resplitCharge,
  splitCharge,
  summarizeShares,
} from "./money";

const sum = (xs: { amountCents: number }[]) => xs.reduce((a, s) => a + s.amountCents, 0);

describe("splitCharge — even", () => {
  it("splits exactly when divisible", () => {
    const shares = splitCharge({ kind: "even", totalCents: 16000 }, ["a", "b", "c", "d", "e"]);
    expect(shares.map((s) => s.amountCents)).toEqual([3200, 3200, 3200, 3200, 3200]);
  });

  it("gives remainder cents to the collector when they participate", () => {
    const shares = splitCharge({ kind: "even", totalCents: 10000 }, ["a", "b", "c"], "b");
    expect(shares.map((s) => s.amountCents)).toEqual([3333, 3334, 3333]);
    expect(sum(shares)).toBe(10000);
  });

  it("spreads remainder over the first shares when the collector is not a participant", () => {
    const shares = splitCharge({ kind: "even", totalCents: 1000 }, ["a", "b", "c"], "zz");
    expect(shares.map((s) => s.amountCents)).toEqual([334, 333, 333]);
  });

  it("always reconciles to the total", () => {
    for (let total = 0; total < 2000; total += 37) {
      for (let n = 1; n <= 13; n++) {
        const ids = Array.from({ length: n }, (_, i) => `p${i}`);
        expect(sum(splitCharge({ kind: "even", totalCents: total }, ids))).toBe(total);
      }
    }
  });

  it("auto-settles only the collector's own share", () => {
    const shares = splitCharge({ kind: "even", totalCents: 9600 }, ["a", "b"], "a");
    expect(shares.map((s) => s.settled)).toEqual([true, false]);
  });
});

describe("splitCharge — other rules and validation", () => {
  it("per_head charges everyone the same", () => {
    const shares = splitCharge({ kind: "per_head", amountCents: 500 }, ["a", "b", "c", "d"]);
    expect(shares.every((s) => s.amountCents === 500)).toBe(true);
  });

  it("custom requires an amount for every participant and no extras", () => {
    expect(splitCharge({ kind: "custom", amounts: { a: 100, b: 250 } }, ["a", "b"]).map((s) => s.amountCents)).toEqual([
      100, 250,
    ]);
    expect(() => splitCharge({ kind: "custom", amounts: { a: 100 } }, ["a", "b"])).toThrow(MoneyError);
    expect(() => splitCharge({ kind: "custom", amounts: { a: 1, b: 1, c: 1 } }, ["a", "b"])).toThrow(MoneyError);
  });

  it.each([
    [{ kind: "even", totalCents: -1 } as const, ["a"]],
    [{ kind: "even", totalCents: 10.5 } as const, ["a"]],
    [{ kind: "even", totalCents: 100 } as const, []],
    [{ kind: "even", totalCents: 100 } as const, ["a", "a"]],
  ])("rejects invalid input %#", (rule, ids) => {
    expect(() => splitCharge(rule, ids)).toThrow(MoneyError);
  });
});

describe("summarizeShares", () => {
  it("totals collected and lists unpaid people", () => {
    const s = summarizeShares([
      { personId: "maya", amountCents: 3200, paidAt: "2026-11-28" },
      { personId: "jordan", amountCents: 3200, paidAt: new Date() },
      { personId: "diego", amountCents: 3200, paidAt: null },
      { personId: "free", amountCents: 0, paidAt: null },
    ]);
    expect(s).toEqual({
      totalCents: 9600,
      collectedCents: 6400,
      outstandingCents: 3200,
      paidCount: 3,
      unpaid: ["diego"],
    });
  });
});

describe("formatting and parsing", () => {
  it("formats whole dollars without cents", () => {
    expect(formatCents(9600)).toBe("$96");
    expect(formatCents(1250)).toBe("$12.50");
  });

  it.each([
    ["96", 9600],
    ["$96.50", 9650],
    ["12.5", 1250],
    ["1,200", 120000],
    ["$1,234,567.89", 123456789],
    [" 0.07 ", 7],
  ])("parses %s", (input, cents) => expect(parseCents(input)).toBe(cents));

  it("rejects amounts too large to count in cents exactly", () => {
    expect(parseCents("99999999999999999999")).toBeNull();
    expect(parseCents("90071992547409.92")).toBeNull(); // one cent past Number.MAX_SAFE_INTEGER
    expect(parseCents("90071992547409.91")).toBe(Number.MAX_SAFE_INTEGER);
  });

  it.each(["", "abc", "-5", "1.234", "1.2.3", "12,50", "1,25", "1,2345", ",500", "1,000,00"])("rejects %j", (input) =>
    expect(parseCents(input)).toBeNull(),
  );
});

describe("resplitCharge (paid shares are locked)", () => {
  // $160 over 5; Maya collected (settled), Jordan and Priya paid.
  const existing = [
    { personId: "maya", amountCents: 3200, paid: true },
    { personId: "jordan", amountCents: 3200, paid: true },
    { personId: "priya", amountCents: 3200, paid: true },
    { personId: "diego", amountCents: 3200, paid: false },
    { personId: "lena", amountCents: 3200, paid: false },
  ];

  it("someone unpaid drops: the rest is split among who's left, paid shares untouched", () => {
    const r = resplitCharge(
      { kind: "even", totalCents: 16000 },
      ["maya", "jordan", "priya", "diego"],
      existing,
      "maya",
    );
    expect(r.shares.filter((s) => s.kept).map((s) => s.amountCents)).toEqual([3200, 3200, 3200]);
    expect(r.shares.find((s) => s.personId === "diego")?.amountCents).toBe(6400);
    expect(r.removed).toEqual(["lena"]);
    expect(sum(r.shares)).toBe(16000);
  });

  it("someone joins: they share what's unpaid with the others who haven't paid", () => {
    const r = resplitCharge(
      { kind: "even", totalCents: 16000 },
      ["maya", "jordan", "priya", "diego", "lena", "ren"],
      existing,
      "maya",
    );
    expect(r.added).toEqual(["ren"]);
    expect(r.shares.filter((s) => !s.kept).map((s) => s.amountCents)).toEqual([2134, 2133, 2133]);
    expect(sum(r.shares)).toBe(16000);
  });

  it("a paid person who's no longer participating keeps their paid share (refunds happen outside)", () => {
    const r = resplitCharge({ kind: "even", totalCents: 16000 }, ["maya", "priya", "diego", "lena"], existing, "maya");
    expect(r.shares.find((s) => s.personId === "jordan")).toMatchObject({ amountCents: 3200, kept: true });
    expect(sum(r.shares)).toBe(16000);
  });

  it("refuses when paid shares exceed the new total, or nobody's left to split with", () => {
    expect(() => resplitCharge({ kind: "even", totalCents: 5000 }, ["diego"], existing)).toThrow(MoneyError);
    expect(() => resplitCharge({ kind: "even", totalCents: 16000 }, ["maya", "jordan", "priya"], existing)).toThrow(
      /already paid/,
    );
  });

  it("per head: new unpaid participants each owe the amount", () => {
    const r = resplitCharge(
      { kind: "per_head", amountCents: 1500 },
      ["a", "b"],
      [{ personId: "a", amountCents: 1500, paid: true }],
    );
    expect(r.shares.map((s) => [s.personId, s.amountCents, s.kept])).toEqual([
      ["a", 1500, true],
      ["b", 1500, false],
    ]);
  });

  it("custom: a paid person's own amount is accepted and ignored; their share stays as paid", () => {
    const r = resplitCharge(
      { kind: "custom", amounts: { jordan: 3200, diego: 4000, lena: 1000 } },
      ["jordan", "diego", "lena"],
      existing,
    );
    expect(r.shares.map((s) => [s.personId, s.amountCents, s.kept])).toEqual([
      ["maya", 3200, true],
      ["jordan", 3200, true],
      ["priya", 3200, true],
      ["diego", 4000, false],
      ["lena", 1000, false],
    ]);
  });

  it("custom: a different amount for someone who already paid is refused, naming them", () => {
    const call = () =>
      resplitCharge({ kind: "custom", amounts: { jordan: 2000, diego: 4000 } }, ["jordan", "diego"], existing);
    expect(call).toThrow(PaidShareError);
    expect(call).toThrow(expect.objectContaining({ personId: "jordan", paidCents: 3200, askedCents: 2000 }));
  });
});

describe("estimateShares", () => {
  it("even: total over current participants", () => {
    expect(estimateShares({ kind: "even", totalCents: 9600 }, ["a", "b", "c", "d", "e", "f"], "a")).toMatchObject({
      totalCents: 9600,
      eachCents: 1600,
    });
  });
  it("per head: total grows with participants", () => {
    expect(estimateShares({ kind: "per_head", amountCents: 1200 }, ["a", "b", "c"])).toMatchObject({
      totalCents: 3600,
      eachCents: 1200,
    });
  });
  it("nobody yet: no estimate per person", () => {
    expect(estimateShares({ kind: "even", totalCents: 9600 }, [])).toMatchObject({ eachCents: null, shares: [] });
  });
});

describe("venmoUsername and paymentLink (Q8)", () => {
  it("finds a Venmo username in the handles people actually type", () => {
    expect(venmoUsername("@maya-sets")).toBe("maya-sets");
    expect(venmoUsername("Venmo @maya-sets")).toBe("maya-sets");
    expect(venmoUsername("https://venmo.com/u/maya_sets")).toBe("maya_sets");
    expect(venmoUsername("venmo.com/maya-sets")).toBe("maya-sets");
  });

  it("leaves other services and odd text alone", () => {
    expect(venmoUsername("Zelle priya@example.com")).toBeNull();
    expect(venmoUsername("Cash App $priya")).toBeNull();
    expect(venmoUsername("PayPal @priya-pp")).toBeNull();
    expect(venmoUsername("@ab")).toBeNull();
    expect(venmoUsername("")).toBeNull();
    expect(venmoUsername(null)).toBeNull();
  });

  it("fills Venmo's pay screen with the amount and a note", () => {
    const u = new URL(paymentLink("Venmo @maya-sets", 1200, "Saturday 4s court rental") ?? "");
    expect(u.origin + u.pathname).toBe("https://venmo.com/maya-sets");
    expect(Object.fromEntries(u.searchParams)).toEqual({
      txn: "pay",
      amount: "12.00",
      note: "Saturday 4s court rental",
    });
  });

  it("leaves the amount out when it isn't one amount, or isn't dollars", () => {
    expect(paymentLink("@maya-sets", null, "Court")).toBe("https://venmo.com/maya-sets?txn=pay&note=Court");
    expect(paymentLink("@maya-sets", 1200, "Court", "EUR")).toBe("https://venmo.com/maya-sets?txn=pay&note=Court");
    expect(paymentLink("Zelle priya@example.com", 1200, "Court")).toBeNull();
  });
});
