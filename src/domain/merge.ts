/**
 * Merging two people in one crew (ADR 0023): one human who ended up as two rows ("Sam" typed by a captain,
 * "Sam R" added on a shared link). The kept person takes over everything the duplicate had; the duplicate
 * row goes. Pure rules here, so the command, its preview and the tests agree. Nothing about money is ever
 * recomputed (ADR 0003): amounts move as they are, or the merge is refused.
 */
import type { Position } from "./formats";
import type { RsvpStatus } from "./types";

// ── RSVPs ──────────────────────────────────────────────────────────────────

export interface MergeRsvp {
  eventId: string;
  status: RsvpStatus;
  updatedAt: Date;
}

export interface RsvpPlan {
  /** Only the duplicate answered: their answer becomes the kept person's. */
  move: string[];
  /** Both answered and the duplicate's answer is newer: it replaces the kept person's. */
  replace: string[];
  /** Both answered and the kept person's answer is newer (or the same moment): the duplicate's goes. */
  drop: string[];
}

/**
 * Both rows answered for one event: the later answer wins, because it's what the human said last. A tie keeps
 * the kept person's.
 */
export function planRsvps(keep: readonly MergeRsvp[], dup: readonly MergeRsvp[]): RsvpPlan {
  const kept = new Map(keep.map((r) => [r.eventId, r]));
  const plan: RsvpPlan = { move: [], replace: [], drop: [] };
  for (const d of dup) {
    const k = kept.get(d.eventId);
    if (!k) plan.move.push(d.eventId);
    else if (d.updatedAt.getTime() > k.updatedAt.getTime()) plan.replace.push(d.eventId);
    else plan.drop.push(d.eventId);
  }
  return plan;
}

// ── Series rosters ─────────────────────────────────────────────────────────

export type RosterRole = "regular" | "sub";

export interface MergeRosterRow {
  seriesId: string;
  role: RosterRole;
}

export interface RosterPlan {
  /** Only the duplicate is on it: they move. */
  move: string[];
  /** Both are on it: the duplicate's row goes. */
  drop: string[];
  /** Both are on it, the kept person as a sub and the duplicate as a regular: the kept person becomes regular. */
  promote: string[];
}

/** On a roster twice: once, as a regular if either row was. */
export function planRosters(keep: readonly MergeRosterRow[], dup: readonly MergeRosterRow[]): RosterPlan {
  const kept = new Map(keep.map((r) => [r.seriesId, r]));
  const plan: RosterPlan = { move: [], drop: [], promote: [] };
  for (const d of dup) {
    const k = kept.get(d.seriesId);
    if (!k) {
      plan.move.push(d.seriesId);
      continue;
    }
    plan.drop.push(d.seriesId);
    if (k.role === "sub" && d.role === "regular") plan.promote.push(d.seriesId);
  }
  return plan;
}

// ── Lineup spots ───────────────────────────────────────────────────────────

export interface MergeSlot {
  lineupId: string;
  slotKey: string;
  personId: string;
}

export interface SlotPlan {
  /** The duplicate's spots that become the kept person's. */
  move: { lineupId: string; slotKey: string }[];
  /** The duplicate's spots in a lineup the kept person is already in: left empty, so nobody plays two spots. */
  clear: { lineupId: string; slotKey: string }[];
}

/** Every spot (event lineups and series templates) of either person, from the lineups that hold the duplicate. */
export function planSlots(slots: readonly MergeSlot[], keepId: string, dupId: string): SlotPlan {
  const keepIn = new Set(slots.filter((x) => x.personId === keepId).map((x) => x.lineupId));
  const plan: SlotPlan = { move: [], clear: [] };
  for (const x of slots) {
    if (x.personId !== dupId) continue;
    (keepIn.has(x.lineupId) ? plan.clear : plan.move).push({ lineupId: x.lineupId, slotKey: x.slotKey });
  }
  return plan;
}

// ── Charge shares ──────────────────────────────────────────────────────────

export interface MergeShare {
  chargeId: string;
  amountCents: number;
  paidAt: Date | null;
  claimedAt: Date | null;
}

export interface CombinedShare {
  chargeId: string;
  keepCents: number;
  dupCents: number;
  /** Both amounts added: the charge still adds up to its total. */
  amountCents: number;
  paid: boolean;
  /** Unpaid only: the later "I sent it", if either said so. */
  claimedAt: Date | null;
}

export interface SharePlan {
  /** Only the duplicate has a share: it moves exactly as it is (amount, paid, claim, who marked it). */
  move: string[];
  /** Both have a share and both are paid, or neither: one line with both amounts. */
  combine: CombinedShare[];
  /** Both have a share and only one is paid: one line can't be half paid, so the merge is refused. */
  refuse: string[];
}

const later = (a: Date | null, b: Date | null) => (!a ? b : !b ? a : a.getTime() >= b.getTime() ? a : b);

/**
 * Finalised shares are never recomputed (ADR 0003). A share only the duplicate has moves as is. Two shares of
 * one charge (the human was counted twice) become one line with both amounts, paid if both were, so totals
 * still reconcile and nobody's balance changes by a cent; the captain can re-split after if they should have
 * paid once. Refused when exactly one of the two is paid.
 */
export function planShares(keep: readonly MergeShare[], dup: readonly MergeShare[]): SharePlan {
  const kept = new Map(keep.map((x) => [x.chargeId, x]));
  const plan: SharePlan = { move: [], combine: [], refuse: [] };
  for (const d of dup) {
    const k = kept.get(d.chargeId);
    if (!k) {
      plan.move.push(d.chargeId);
      continue;
    }
    const paid = !!k.paidAt;
    if (paid !== !!d.paidAt) {
      plan.refuse.push(d.chargeId);
      continue;
    }
    plan.combine.push({
      chargeId: d.chargeId,
      keepCents: k.amountCents,
      dupCents: d.amountCents,
      amountCents: k.amountCents + d.amountCents,
      paid,
      claimedAt: paid ? null : later(k.claimedAt, d.claimedAt),
    });
  }
  return plan;
}

// ── Details, account and links ─────────────────────────────────────────────

export interface MergeDetails {
  nickname: string | null;
  positions: Position[];
  phone: string | null;
  paymentHandle: string | null;
  showPaymentHandle: boolean;
  notes: string | null;
  lineupCategory: string | null;
}

/** Fields named in a preview. `lineupCategory` is filled like the rest but never named (DESIGN §5: counts only). */
export type FilledField = "nickname" | "positions" | "phone" | "paymentHandle" | "notes";

/**
 * The kept person's details win; a blank is filled from the duplicate. The payment handle's visibility goes with
 * the handle it belongs to. The name is always the kept person's (rename after if the other one was better).
 */
export function mergeDetails(
  keep: MergeDetails,
  dup: MergeDetails,
): { patch: Partial<MergeDetails>; filled: FilledField[] } {
  const patch: Partial<MergeDetails> = {};
  const filled: FilledField[] = [];
  const blank = (v: string | null) => v === null || v.trim() === "";
  for (const f of ["nickname", "phone", "notes"] as const) {
    if (blank(keep[f]) && !blank(dup[f])) {
      patch[f] = dup[f];
      filled.push(f);
    }
  }
  if (!keep.positions.length && dup.positions.length) {
    patch.positions = dup.positions;
    filled.push("positions");
  }
  if (blank(keep.paymentHandle) && !blank(dup.paymentHandle)) {
    patch.paymentHandle = dup.paymentHandle;
    patch.showPaymentHandle = dup.showPaymentHandle;
    filled.push("paymentHandle");
  }
  if (blank(keep.lineupCategory) && !blank(dup.lineupCategory)) patch.lineupCategory = dup.lineupCategory;
  return { patch, filled };
}

export interface MergeLinks {
  userId: string | null;
  playerToken: string | null;
  calendarToken: string | null;
  archived: boolean;
}

export type LinksPlan =
  | { ok: false; reason: "two_accounts" }
  | {
      ok: true;
      /** What the kept person holds afterwards. */
      userId: string | null;
      playerToken: string | null;
      calendarToken: string | null;
      archived: boolean;
      /** The duplicate's account moves to the kept person. */
      accountMoves: boolean;
      /** The duplicate's private link (or calendar feed) becomes the kept person's, because they had none. */
      linkMoves: boolean;
      feedMoves: boolean;
      /** The duplicate's private link (or calendar feed) stops working: the kept person's own stays. */
      linkStops: boolean;
      feedStops: boolean;
      /** The kept person was archived and the duplicate wasn't: the merged person is active. */
      restores: boolean;
    };

/**
 * One account per person (ADR 0011). Two different accounts may be two humans, so that's refused: unlink one
 * first if they really are one. Otherwise the kept person's link, feed and account win and the duplicate's fill
 * in where the kept person has none. Active if either was.
 */
export function planLinks(keep: MergeLinks, dup: MergeLinks): LinksPlan {
  if (keep.userId && dup.userId && keep.userId !== dup.userId) return { ok: false, reason: "two_accounts" };
  const pick = (k: string | null, d: string | null) => ({ value: k ?? d, moves: !k && !!d, stops: !!k && !!d });
  const link = pick(keep.playerToken, dup.playerToken);
  const feed = pick(keep.calendarToken, dup.calendarToken);
  const archived = keep.archived && dup.archived;
  return {
    ok: true,
    userId: keep.userId ?? dup.userId,
    playerToken: link.value,
    calendarToken: feed.value,
    archived,
    accountMoves: !keep.userId && !!dup.userId,
    linkMoves: link.moves,
    feedMoves: feed.moves,
    linkStops: link.stops,
    feedStops: feed.stops,
    restores: keep.archived && !archived,
  };
}
