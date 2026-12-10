/**
 * The waitlist (DESIGN §4, ADR 0021): who's next in line on a full event, and who moves up by
 * themselves when a spot opens. Pure, so set_rsvps, update_event, the player views and Needs
 * attention agree on one order.
 */
import { selfRsvpBlock, type SelfRsvpEvent } from "./selfRsvp";
import type { RsvpStatus } from "./types";

export interface WaitlistRow {
  personId: string;
  status: RsvpStatus;
  /** When they joined the waitlist (this time round). Null on rows from before ADR 0021. */
  waitlistedAt: Date | null;
  /** When the row last changed: the fallback for rows without `waitlistedAt`. */
  updatedAt: Date;
  /** Ties (several people waitlisted in one write) go by name, then id, so the order never flickers. */
  name?: string;
}

/** When someone joined the line: editing a note doesn't move them back. */
export const waitlistedSince = (r: Pick<WaitlistRow, "waitlistedAt" | "updatedAt">): Date =>
  r.waitlistedAt ?? r.updatedAt;

/** Waitlisted rows, first in line first. */
export function waitlistOrder<T extends WaitlistRow>(rows: readonly T[]): T[] {
  return rows
    .filter((r) => r.status === "waitlist")
    .sort(
      (a, z) =>
        waitlistedSince(a).getTime() - waitlistedSince(z).getTime() ||
        (a.name ?? "").localeCompare(z.name ?? "") ||
        a.personId.localeCompare(z.personId),
    );
}

/** 1 = next in, or null when they're not on the waitlist. */
export function waitlistPlace(rows: readonly WaitlistRow[], personId: string): number | null {
  const i = waitlistOrder(rows).findIndex((r) => r.personId === personId);
  return i < 0 ? null : i + 1;
}

/**
 * The `waitlistedAt` a row should have after a write: set when someone joins the line, kept while
 * they stay on it (a new note, the same answer again), cleared when they leave it.
 */
export function nextWaitlistedAt(
  cur: Pick<WaitlistRow, "status" | "waitlistedAt" | "updatedAt"> | undefined,
  next: RsvpStatus,
  now: Date,
): Date | null {
  if (next !== "waitlist") return null;
  return cur?.status === "waitlist" ? waitlistedSince(cur) : now;
}

/** Open spots under a capacity; no capacity means no limit. */
const free = (capacity: number | null, inCount: number) =>
  capacity === null ? Number.POSITIVE_INFINITY : Math.max(0, capacity - inCount);

/**
 * Whether the waitlist moves by itself right now: only while players can still answer (before the
 * game starts or RSVPs close, and not on a cancelled event). Someone moved up after that couldn't
 * change their answer on their link, and the captain may be settling lineups: they move people by hand.
 */
export const waitlistMovesItself = (e: SelfRsvpEvent, now: Date): boolean => selfRsvpBlock(e, now) === null;

export interface PromotionInput {
  event: SelfRsvpEvent & { capacity: number | null };
  /** Capacity and number of people in before this write. */
  before: { capacity: number | null; inCount: number };
  /** Every RSVP row of the event after this write (before any promotion). */
  rows: readonly WaitlistRow[];
  /** People this write set: an explicit answer wins over the line (an organizer who waitlists someone means it). */
  touched?: ReadonlySet<string>;
  now: Date;
}

/**
 * Who moves up from the waitlist to in, first in line first. Only when this write opened a spot
 * (someone in dropped, or the capacity went up or was cleared) and the waitlist moves by itself;
 * then it fills every open spot, so spots left open before (by hand, before ADR 0021) fill too.
 * Swapping one person in for another opens nothing.
 */
export function promotions({ event, before, rows, touched, now }: PromotionInput): string[] {
  if (!waitlistMovesItself(event, now)) return [];
  const inCount = rows.filter((r) => r.status === "in").length;
  const open = free(event.capacity, inCount);
  if (open <= free(before.capacity, before.inCount) || open === 0) return [];
  const line = waitlistOrder(rows).filter((r) => !touched?.has(r.personId));
  return line.slice(0, Number.isFinite(open) ? open : line.length).map((r) => r.personId);
}
