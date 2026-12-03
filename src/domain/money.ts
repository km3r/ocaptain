/**
 * Cost splitting. All amounts are integer cents. Shares always reconcile
 * to the charge total exactly.
 */

export type SplitRule =
  | { kind: "even"; totalCents: number }
  | { kind: "per_head"; amountCents: number }
  | { kind: "custom"; amounts: Readonly<Record<string, number>> };

export interface ShareDraft {
  personId: string;
  amountCents: number;
  /** Collector's own share is settled on finalise: they paid the venue. */
  settled: boolean;
}

export class MoneyError extends Error {}

function assertCents(n: number, label: string): void {
  if (!Number.isSafeInteger(n) || n < 0)
    throw new MoneyError(`${label} must be a non-negative integer number of cents`);
}

/**
 * Split a charge among participants (in the given order).
 * - even: remainder cents go to the collector if they participate, else
 *   one cent each to the first shares, so the total always reconciles.
 * - per_head: everyone owes the same fixed amount.
 * - custom: explicit amounts; every participant must have one.
 */
export function splitCharge(
  rule: SplitRule,
  participantIds: readonly string[],
  collectorId?: string | null,
): ShareDraft[] {
  const ids = [...participantIds];
  if (ids.length === 0) throw new MoneyError("A charge needs at least one participant");
  if (new Set(ids).size !== ids.length) throw new MoneyError("Participants must be unique");

  let amountFor: (personId: string, index: number) => number;
  switch (rule.kind) {
    case "even": {
      assertCents(rule.totalCents, "Total");
      const base = Math.floor(rule.totalCents / ids.length);
      const remainder = rule.totalCents - base * ids.length;
      const collectorIndex = collectorId ? ids.indexOf(collectorId) : -1;
      amountFor = (_, i) =>
        collectorIndex >= 0
          ? base + (i === collectorIndex ? remainder : 0) // collector absorbs the odd cents
          : base + (i < remainder ? 1 : 0); // else one extra cent each to the first shares
      break;
    }
    case "per_head":
      assertCents(rule.amountCents, "Amount per head");
      amountFor = () => rule.amountCents;
      break;
    case "custom":
      for (const id of Object.keys(rule.amounts)) {
        if (!ids.includes(id)) throw new MoneyError(`Custom amount for non-participant ${id}`);
      }
      amountFor = (id) => {
        const a = rule.amounts[id];
        if (a === undefined) throw new MoneyError(`Missing custom amount for ${id}`);
        assertCents(a, "Custom amount");
        return a;
      };
      break;
  }

  return ids.map((personId, i) => ({
    personId,
    amountCents: amountFor(personId, i),
    settled: !!collectorId && personId === collectorId,
  }));
}

export interface ShareState {
  personId: string;
  amountCents: number;
  paidAt: Date | string | null;
}

export interface ChargeSummary {
  totalCents: number;
  collectedCents: number;
  outstandingCents: number;
  paidCount: number;
  unpaid: string[];
}

export function summarizeShares(shares: readonly ShareState[]): ChargeSummary {
  let total = 0;
  let collected = 0;
  const unpaid: string[] = [];
  for (const s of shares) {
    total += s.amountCents;
    if (s.paidAt) collected += s.amountCents;
    else if (s.amountCents > 0) unpaid.push(s.personId);
  }
  return {
    totalCents: total,
    collectedCents: collected,
    outstandingCents: total - collected,
    paidCount: shares.length - unpaid.length,
    unpaid,
  };
}

export function formatCents(cents: number, currency = "USD", locale = "en-US"): string {
  const whole = cents % 100 === 0;
  return new Intl.NumberFormat(locale, {
    style: "currency",
    currency,
    minimumFractionDigits: whole ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(cents / 100);
}

/** Parse user input like "96", "$96.50", "12.5" into cents. Returns null if invalid. */
export function parseCents(input: string): number | null {
  const m = input
    .trim()
    .replace(/[$,\s]/g, "")
    .match(/^(\d+)(?:\.(\d{1,2}))?$/);
  if (!m) return null;
  const cents = Number(m[1]) * 100 + Number((m[2] ?? "").padEnd(2, "0"));
  return Number.isSafeInteger(cents) ? cents : null;
}
