/**
 * Player self-RSVP rules (DESIGN §4, M4). Anyone can answer for themselves on a link (a player link or a
 * shared RSVP link) until the event starts or its RSVP deadline passes (ADR 0018: there's no "who answers"
 * mode anymore). Organizers can always set anyone. Pure, so the player page, the command and agents agree.
 */
import type { RsvpStatus } from "./types";

/**
 * The retired "who answers RSVPs" setting (ADR 0018). Commands still accept it, and ignore it, so agents that
 * pass it don't break; outputs always say "players".
 */
export type RsvpMode = "organizer" | "players";

/** What a player can pick on their link. Waitlist is assigned, not chosen. */
export const SELF_RSVP_CHOICES = ["in", "maybe", "out"] as const;
export type SelfRsvpChoice = (typeof SELF_RSVP_CHOICES)[number];

export type SelfRsvpBlock = "cancelled" | "started" | "closed";

export interface SelfRsvpEvent {
  status: "scheduled" | "cancelled";
  startsAt: Date;
  rsvpDeadline: Date | null;
}

/** Why a player can't answer for themselves right now, or null if they can. */
export function selfRsvpBlock(e: SelfRsvpEvent, now: Date): SelfRsvpBlock | null {
  if (e.status === "cancelled") return "cancelled";
  if (e.startsAt.getTime() <= now.getTime()) return "started";
  if (e.rsvpDeadline && e.rsvpDeadline.getTime() <= now.getTime()) return "closed";
  return null;
}

/** For the player, in plain words. */
export function describeSelfRsvpBlock(b: SelfRsvpBlock): string {
  switch (b) {
    case "cancelled":
      return "This one is cancelled.";
    case "started":
      return "This one has already started.";
    case "closed":
      return "RSVPs are closed. Say so in the chat if your plans change.";
  }
}

/**
 * The status a player's pick becomes. "In" on a full event joins the
 * waitlist; someone already in (or already waitlisted) keeps their place.
 */
export function selfRsvpStatus(
  want: SelfRsvpChoice,
  e: { capacity: number | null; inCount: number; current: RsvpStatus | null },
): RsvpStatus {
  if (want !== "in") return want;
  if (e.current === "in") return "in";
  if (e.capacity !== null && e.inCount >= e.capacity) return "waitlist";
  return "in";
}
