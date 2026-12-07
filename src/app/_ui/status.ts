import type { RsvpStatus } from "@/domain/types";

/** RSVP status in words. Shared by server pages and RsvpChoice (a client module can't export values to the server). */
export const STATUS_LABEL: Record<RsvpStatus, string> = {
  in: "In",
  maybe: "Maybe",
  out: "Out",
  invited: "Not answered",
  waitlist: "Waitlist",
};
