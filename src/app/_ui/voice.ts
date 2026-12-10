/**
 * The app's voice for players (ADR 0015): short and warm, never guilt.
 * "Can't" is thanked, not mourned; nobody is chased for a maybe here.
 */
import { CAPTAIN_PUSH_KINDS, PUSH_KINDS, type CaptainPushKind, type PushKind } from "@/db/schema";
import type { SelfRsvpChoice } from "@/domain/selfRsvp";

const AFTER: Record<SelfRsvpChoice, string> = {
  in: "See you there.",
  maybe: "Noted. Change it once you know.",
  out: "Thanks for saying.",
};

/** What a player sees after answering one game. */
export function answered(status: SelfRsvpChoice, waitlisted: boolean): string {
  return waitlisted
    ? "It’s full, so you’re on the waitlist. If a spot opens before RSVPs close, you’ll move up by yourself."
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

const PUSH_PITCH: Record<PushKind, string> = {
  game_reminder: "a reminder the day before a game you’re in",
  moved_up: "a heads-up if you move up from the waitlist",
  rsvp_closing: "a note 2 hours before RSVPs close",
};

/**
 * The one-line offer of notifications after an answer or on a new captain's Home (ADR 0016): what this crew
 * actually sends, nothing more. Empty when it sends nothing.
 */
export function pushPitch(kinds: readonly PushKind[]): string {
  return sentence(PUSH_KINDS.filter((k) => kinds.includes(k)).map((k) => PUSH_PITCH[k]));
}

const CAPTAIN_PITCH: Record<CaptainPushKind, string> = {
  attention_urgent: "a note when a game soon needs something from you",
  waitlist_spot: "a heads-up when a spot opens on a full game",
  new_name: "a note when someone new adds their name on a link",
};

/**
 * The same for a captain (ADR 0016 addendum 2026-12-08): their captain kinds, then, if they play, their own
 * games' ("As a player, get a reminder…").
 */
export function captainPitch(kinds: readonly CaptainPushKind[], playerKinds: readonly PushKind[] = []): string {
  const captain = sentence(CAPTAIN_PUSH_KINDS.filter((k) => kinds.includes(k)).map((k) => CAPTAIN_PITCH[k]));
  const player = pushPitch(playerKinds);
  if (!player) return captain;
  const asPlayer = `As a player, g${player.slice(1)}`;
  return captain ? `${captain} ${asPlayer}` : player;
}

/** "Get a, b and c." from parts; empty for none. */
function sentence(parts: string[]): string {
  if (!parts.length) return "";
  const last = parts.pop();
  return `Get ${parts.length ? `${parts.join(", ")} and ${last}` : last}.`;
}
