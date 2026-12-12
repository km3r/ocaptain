import type { Coverage } from "./coverage";

export interface UpdateInput {
  /** Pre-formatted by the caller in the crew's time zone, e.g. "Thu 12/3 · 7:00 pm". */
  when: string;
  title: string;
  where?: string;
  inNames: readonly string[];
  maybeNames?: readonly string[];
  coverage?: Coverage | null;
  costLine?: string | null;
  rsvpUrl?: string | null;
  /**
   * People asked who haven't answered (roster regulars, invited). Named in the text
   * unless the organizer turns that off (ideation review Q7: chase the silent ones).
   */
  noAnswerNames?: readonly string[];
  /** Crew-local close time ("Wed 12/9 · 6:00 pm") while RSVPs are still open. */
  answerBy?: string | null;
}

/** Human-readable "needs" from coverage, e.g. ["1 MB", "1 more player"]. */
export function describeNeeds(coverage: Coverage): string[] {
  const needs: string[] = [];
  for (const p of coverage.positions) {
    if (p.short) needs.push(`${p.need - p.filled} ${p.position}`);
  }
  if (coverage.anySlots?.short) {
    const n = coverage.anySlots.need - coverage.anySlots.have;
    needs.push(`${n} more player${n === 1 ? "" : "s"}`);
  } else if (needs.length === 0 && coverage.onCourt > 0 && coverage.inCount < coverage.onCourt) {
    const n = coverage.onCourt - coverage.inCount;
    needs.push(`${n} more player${n === 1 ? "" : "s"}`);
  }
  return needs;
}

/** Paste-ready text for the external group chat. Plain text, no markup. */
export function buildUpdateText(input: UpdateInput): string {
  const lines: string[] = [];
  lines.push([input.when, input.where, input.title].filter(Boolean).join(" · "));
  lines.push(`IN (${input.inNames.length}): ${input.inNames.join(", ") || "nobody yet"}`);
  if (input.maybeNames?.length) lines.push(`MAYBE: ${input.maybeNames.join(", ")}`);
  if (input.noAnswerNames?.length) lines.push(`No answer yet: ${input.noAnswerNames.join(", ")}`);
  if (input.answerBy && (input.maybeNames?.length || input.noAnswerNames?.length))
    lines.push(`Maybe or not sure? Let us know by ${input.answerBy}.`);
  if (input.coverage) {
    const needs = describeNeeds(input.coverage);
    lines.push(needs.length ? `NEED: ${needs.join(", ")}. Reply here if you can play!` : "Full squad. See you there.");
  }
  if (input.costLine) lines.push(input.costLine);
  if (input.rsvpUrl) lines.push(`RSVP: ${input.rsvpUrl}`);
  return lines.join("\n");
}

export interface WhoOwesInput {
  /** e.g. "Snowball Classic · entry fee" */
  title: string;
  when?: string | null;
  /** Formatted amounts, unpaid only. */
  owes: readonly { name: string; amount: string }[];
  paidCount: number;
  shareCount: number;
  /** "Maya · Venmo @maya-sets"; the handle only when the collector allows it. */
  payTo?: string | null;
  /** A Venmo pay link (paymentLink in money.ts). */
  payUrl?: string | null;
}

/** Paste-ready "who still owes" message for the group chat. Plain text. */
export function buildWhoOwesText(input: WhoOwesInput): string {
  const lines = [[input.when, input.title].filter(Boolean).join(" · ")];
  if (!input.owes.length) {
    lines.push(`All paid (${input.paidCount}/${input.shareCount}). Thanks everyone!`);
    return lines.join("\n");
  }
  lines.push(`Still owe: ${input.owes.map((o) => `${o.name} ${o.amount}`).join(", ")}`);
  if (input.payTo) lines.push(`Pay ${input.payTo}`);
  if (input.payUrl) lines.push(`Pay on Venmo: ${input.payUrl}`);
  lines.push(`${input.paidCount} of ${input.shareCount} paid. Thank you!`);
  return lines.join("\n");
}

export interface RecapInput {
  /** People who were in. */
  played: number;
  /** One line per charge, e.g. "Court rental $120 → $12 each". */
  costLines: readonly string[];
  /** "Maya · Venmo @maya-sets"; the handle only when the collector allows it. */
  payTo?: string | null;
  /** A Venmo pay link (paymentLink in money.ts). */
  payUrl?: string | null;
  album?: { url: string; label: string } | null;
  /** The next game, e.g. "Thu 12/10 · 7:00 pm · Week 5", and its RSVP link. */
  next?: { when: string; rsvpUrl: string | null } | null;
}

/**
 * The after-game message (ideation review M9): "Good game! 10 played. Court $120 → $12 each, Venmo @maya.
 * Next: Thu 7pm, RSVP: …". Plain text for the group chat; ocaptain doesn't send it.
 */
export function buildRecapText(input: RecapInput): string {
  const lines = [`Good game! ${input.played} played.`];
  lines.push(...input.costLines);
  if (input.costLines.length && input.payTo) lines.push(`Pay ${input.payTo}`);
  if (input.costLines.length && input.payUrl) lines.push(`Pay on Venmo: ${input.payUrl}`);
  if (input.album) lines.push(`${input.album.label}: ${input.album.url}`);
  if (input.next) lines.push(`Next: ${input.next.when}${input.next.rsvpUrl ? `. RSVP: ${input.next.rsvpUrl}` : ""}`);
  return lines.join("\n");
}
