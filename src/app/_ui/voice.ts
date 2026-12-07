/**
 * The app's voice for players (ADR 0015): short and warm, never guilt.
 * "Can't" is thanked, not mourned; nobody is chased for a maybe here.
 */
import type { SelfRsvpChoice } from "@/domain/selfRsvp";

const AFTER: Record<SelfRsvpChoice, string> = {
  in: "See you there.",
  maybe: "Noted. Change it once you know.",
  out: "Thanks for saying.",
};

/** What a player sees after answering one game. */
export function answered(status: SelfRsvpChoice, waitlisted: boolean): string {
  return waitlisted
    ? "It’s full, so you’re on the waitlist. The organizer can move you in if a spot opens."
    : AFTER[status];
}

/** After "In for all" / "Can't make any" on a series link. */
export function answeredAll(status: SelfRsvpChoice, games: number, waitlisted: number): string {
  const word = { in: "In", maybe: "Maybe", out: "Out" }[status];
  const full = waitlisted
    ? ` ${waitlisted} ${waitlisted === 1 ? "is" : "are"} full, so you’re on the waitlist there.`
    : "";
  return `${word} for ${games} game${games === 1 ? "" : "s"}. ${AFTER[status]}${full}`;
}
