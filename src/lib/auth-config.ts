/** Auth constants safe to import from any component (no server code). */
import { SCOPES, type Scope } from "@/core/commands/core";

export const MIN_PASSWORD_LENGTH = 10;

/** OAuth scopes an agent can ask for: the command scopes, plus refresh tokens. */
export const OAUTH_SCOPES = [...SCOPES, "offline_access"] as const;

export const SCOPE_LABELS: Record<Scope, { label: string; detail: string }> = {
  read: { label: "See the crew", detail: "Events, RSVPs, coverage, people (no contact details), activity." },
  rsvp: { label: "Set RSVPs", detail: "Mark who's in, out or maybe, with notes." },
  lineup: { label: "Edit lineups", detail: "Create and change lineups (from M2)." },
  schedule: {
    label: "Edit the schedule",
    detail: "Create and change events, series, venues and people. Cancelling asks first.",
  },
  money: { label: "Money", detail: "Charges and who's paid (from M3). Finalising and marking paid ask first." },
  admin: { label: "Admin", detail: "Phone numbers, payment handles, notes and player links." },
  community: {
    label: "People you've played with",
    detail: "Suggest people you've played with and from your other crews, and invite them. Reads beyond this crew.",
  },
};
