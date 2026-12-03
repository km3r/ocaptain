import type { Position } from "./formats";

export const RSVP_STATUSES = ["in", "maybe", "out", "invited", "waitlist"] as const;
export type RsvpStatus = (typeof RSVP_STATUSES)[number];

/** The slice of a person the domain rules need. */
export interface PlayerRef {
  id: string;
  name: string;
  /** Ranked preference, best first. Empty = plays anywhere. */
  positions: readonly Position[];
  /**
   * Optional category used only for coed rule checks. Never displayed per
   * person: checks report counts only.
   */
  lineupCategory?: string | null;
}

export interface Attendee extends PlayerRef {
  status: RsvpStatus;
}
