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

/** A custom re-split asked for a different amount from someone who already paid. Callers name the person. */
export class PaidShareError extends MoneyError {
  constructor(
    readonly personId: string,
    readonly paidCents: number,
    readonly askedCents: number,
  ) {
    super("A paid share can't change");
  }
}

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
  /** The player said "I sent it" (a claim, never a payment). */
  claimedAt?: Date | string | null;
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

/**
 * Parse user input like "96", "$96.50", "12.5", "1,200" into cents. Returns
 * null if invalid. Commas only group thousands: "12,50" is refused, not read
 * as $1,250 or guessed as $12.50.
 */
export function parseCents(input: string): number | null {
  const m = input
    .trim()
    .replace(/[$\s]/g, "")
    .match(/^(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?$/);
  if (!m?.[1]) return null;
  const cents = Number(m[1].replace(/,/g, "")) * 100 + Number((m[2] ?? "").padEnd(2, "0"));
  return Number.isSafeInteger(cents) ? cents : null;
}

/** A share as it stands, for re-splitting. */
export interface ExistingShare {
  personId: string;
  amountCents: number;
  paid: boolean;
}

export interface ResplitResult {
  /** The new share list: paid shares unchanged, the rest recomputed. */
  shares: (ShareDraft & { kept: boolean })[];
  /** Unpaid shares that go away (no longer participating). */
  removed: string[];
  /** People with a share now who didn't have one. */
  added: string[];
}

/**
 * Re-split a finalised charge (ADR 0003): **paid shares are never changed**,
 * even for people who are no longer participating (refunds happen outside
 * ocaptain). What's left of the total is split among the participants who
 * haven't paid, with the same rule. No top-ups, no refunds to track.
 *
 * - even: remaining = total − paid; split evenly over the unpaid participants.
 * - per_head: every unpaid participant owes the per-head amount.
 * - custom: amounts for the unpaid participants. An amount for someone who
 *   already paid is fine if it's what they paid (it's ignored); a different
 *   one throws PaidShareError.
 */
export function resplitCharge(
  rule: SplitRule,
  participantIds: readonly string[],
  existing: readonly ExistingShare[],
  collectorId?: string | null,
): ResplitResult {
  const paid = existing.filter((s) => s.paid);
  const paidIds = new Set(paid.map((s) => s.personId));
  const unpaidParticipants = participantIds.filter((id) => !paidIds.has(id));
  const kept = paid.map((s) => ({ personId: s.personId, amountCents: s.amountCents, settled: false, kept: true }));

  let next: SplitRule = rule;
  if (rule.kind === "custom") {
    const amounts: Record<string, number> = {};
    for (const [id, cents] of Object.entries(rule.amounts)) {
      const share = paid.find((s) => s.personId === id);
      if (!share) amounts[id] = cents;
      else if (share.amountCents !== cents) throw new PaidShareError(id, share.amountCents, cents);
    }
    next = { kind: "custom", amounts };
  }

  let fresh: ShareDraft[] = [];
  if (unpaidParticipants.length) {
    if (rule.kind === "even") {
      const paidTotal = paid.reduce((n, s) => n + s.amountCents, 0);
      const remaining = rule.totalCents - paidTotal;
      if (remaining < 0)
        throw new MoneyError("People have already paid more than the total. Raise the total or refund someone first.");
      next = { kind: "even", totalCents: remaining };
    }
    fresh = splitCharge(next, unpaidParticipants, collectorId);
  } else if (rule.kind === "even") {
    const left = rule.totalCents - paid.reduce((n, s) => n + s.amountCents, 0);
    if (left !== 0) throw new MoneyError("Everyone left has already paid, so there's no one to split the rest with.");
  }

  const before = new Set(existing.map((s) => s.personId));
  const after = new Set([...paidIds, ...unpaidParticipants]);
  return {
    shares: [...kept, ...fresh.map((s) => ({ ...s, kept: false }))],
    removed: existing.filter((s) => !s.paid && !after.has(s.personId)).map((s) => s.personId),
    added: unpaidParticipants.filter((id) => !before.has(id)),
  };
}

/** What a draft charge would mean for each person right now (labelled "Est." wherever shown). */
export function estimateShares(
  rule: SplitRule,
  participantIds: readonly string[],
  collectorId?: string | null,
): { totalCents: number; eachCents: number | null; shares: ShareDraft[] } {
  if (participantIds.length === 0)
    return { totalCents: rule.kind === "even" ? rule.totalCents : 0, eachCents: null, shares: [] };
  const shares = splitCharge(rule, participantIds, collectorId);
  const totalCents = shares.reduce((n, s) => n + s.amountCents, 0);
  const amounts = new Set(shares.map((s) => s.amountCents));
  return {
    totalCents,
    eachCents:
      rule.kind === "even"
        ? Math.floor(totalCents / participantIds.length)
        : amounts.size === 1
          ? (shares[0]?.amountCents ?? null)
          : null,
    shares,
  };
}

/** Venmo usernames are 5–30 letters, digits, hyphens and underscores. */
const VENMO_URL = /venmo\.com\/(?:u\/)?([A-Za-z0-9_-]{5,30})(?:[/?#]|$)/i;
const AT_NAME = /(?:^|\s)@([A-Za-z0-9_-]{5,30})(?:\s|$)/;
/** Another service named in the handle: then an @name isn't a Venmo username. */
const OTHER_SERVICE = /zelle|paypal|cash\s*app|\$[A-Za-z]/i;

/** The Venmo username in a free-text payment handle ("@maya-sets", "Venmo @maya-sets", a venmo.com link), or null. */
export function venmoUsername(handle: string | null | undefined): string | null {
  if (!handle) return null;
  const url = VENMO_URL.exec(handle);
  if (url?.[1]) return url[1];
  if (OTHER_SERVICE.test(handle)) return null;
  return AT_NAME.exec(handle.trim())?.[1] ?? null;
}

/**
 * A "Pay on Venmo" link (ideation review Q8): opens Venmo's pay screen with the amount and a note filled in.
 * Venmo documents these parameters only unofficially, so callers keep showing the plain handle too.
 * Null unless the handle is a Venmo username. The note names the game and the cost, never people.
 * Venmo is US dollars only: other currencies get the link without an amount.
 */
export function paymentLink(
  handle: string | null | undefined,
  amountCents: number | null,
  note: string,
  currency = "USD",
): string | null {
  const name = venmoUsername(handle);
  if (!name) return null;
  const q = new URLSearchParams({ txn: "pay" });
  if (amountCents !== null && amountCents > 0 && currency === "USD") q.set("amount", (amountCents / 100).toFixed(2));
  if (note.trim()) q.set("note", note.trim().slice(0, 100));
  return `https://venmo.com/${encodeURIComponent(name)}?${q.toString()}`;
}
