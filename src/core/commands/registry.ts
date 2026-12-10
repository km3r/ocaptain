/**
 * Every command, by name. The MCP server (M1.5) exposes exactly this list,
 * and the parity test checks it, so a command added here is an agent tool.
 */
import {
  addMe,
  inviteCoCaptain,
  removeCoCaptain,
  revokeCoCaptainInvite,
  transferOwnership,
  unlinkAccount,
} from "./captains";
import type { AnyCommand } from "./core";
import { invitePlayer, revokePlayerInvite, suggestPeople } from "./community";
import { getCrew, updateCrew } from "./crew";
import { cancelEvent, createEvent, getEvent, listEvents, updateEvent } from "./events";
import { dismissAttentionItem, draftChatUpdate, draftRecap, getAttention, listActivity } from "./feed";
import {
  addCharge,
  claimPaid,
  deleteCharge,
  draftWhoOwes,
  finalizeCharge,
  getCharge,
  getMoneySummary,
  listCharges,
  markPaid,
  resplitCharge,
  unmarkPaid,
  updateCharge,
} from "./money";
import { mergePeople } from "./merge";
import { deleteLineup, getLineup, setPrimaryLineup, suggestLineupCommand, upsertLineup } from "./lineups";
import { archivePerson, createPerson, getPerson, listPeople, updatePerson } from "./people";
import {
  getPlayerLink,
  getPlayerView,
  issuePlayerLink,
  revokePlayerLink,
  setMyCalendarFeed,
  setMyRsvp,
} from "./players";
import { repeatEvent } from "./repeat";
import { answerByLink, getRsvpLink, getRsvpLinkView, issueRsvpLink, joinByLink, revokeRsvpLink } from "./rsvp-links";
import { removeRsvps, setRsvps } from "./rsvps";
import { archiveSeries, createSeries, getSeries, listSeries, setSeriesRoster, updateSeries } from "./series";
import { applyLineupTemplate, deleteLineupTemplate, saveLineupTemplate } from "./templates";
import { undo } from "./undo";
import { createVenue, listVenues, updateVenue } from "./venues";

// Built on first use: `undo` imports this module, so a top-level array would
// capture `undo` before its module has finished evaluating.
const list = (): readonly AnyCommand[] => [
  // reads
  getAttention,
  listEvents,
  getEvent,
  listPeople,
  getPerson,
  listSeries,
  getSeries,
  listVenues,
  listActivity,
  draftChatUpdate,
  draftRecap,
  getLineup,
  suggestLineupCommand,
  getMoneySummary,
  getCharge,
  listCharges,
  draftWhoOwes,
  getCrew,
  getPlayerView,
  getPlayerLink,
  getRsvpLink,
  getRsvpLinkView,
  suggestPeople,
  // writes
  setRsvps,
  removeRsvps,
  dismissAttentionItem,
  createEvent,
  updateEvent,
  cancelEvent,
  repeatEvent,
  createSeries,
  setSeriesRoster,
  createPerson,
  updatePerson,
  archivePerson,
  mergePeople,
  createVenue,
  updateVenue,
  upsertLineup,
  setPrimaryLineup,
  deleteLineup,
  addCharge,
  updateCharge,
  deleteCharge,
  finalizeCharge,
  resplitCharge,
  markPaid,
  unmarkPaid,
  updateSeries,
  archiveSeries,
  updateCrew,
  issuePlayerLink,
  revokePlayerLink,
  issueRsvpLink,
  revokeRsvpLink,
  addMe,
  unlinkAccount,
  inviteCoCaptain,
  revokeCoCaptainInvite,
  removeCoCaptain,
  transferOwnership,
  saveLineupTemplate,
  applyLineupTemplate,
  deleteLineupTemplate,
  invitePlayer,
  revokePlayerInvite,
  undo,
];

/**
 * Commands only a player link runs. Not MCP tools: agents act for an
 * organizer and use set_rsvps. Still looked up by name (for undo).
 */
const playerOnly = (): readonly AnyCommand[] => [setMyRsvp, setMyCalendarFeed, claimPaid];

/** Commands only a shared RSVP link runs (ADR 0013). Not MCP tools either, for the same reason. */
const linkOnly = (): readonly AnyCommand[] => [answerByLink, joinByLink];

let all: readonly AnyCommand[] | undefined;
let players: readonly AnyCommand[] | undefined;
let links: readonly AnyCommand[] | undefined;
let byName: Map<string, AnyCommand> | undefined;

export function allCommands(): readonly AnyCommand[] {
  all ??= list();
  return all;
}

export function playerOnlyCommands(): readonly AnyCommand[] {
  players ??= playerOnly();
  return players;
}

export function linkOnlyCommands(): readonly AnyCommand[] {
  links ??= linkOnly();
  return links;
}

/** Any command by name, player-only and link-only ones included. */
export function getCommand(name: string): AnyCommand | undefined {
  byName ??= new Map([...allCommands(), ...playerOnlyCommands(), ...linkOnlyCommands()].map((c) => [c.name, c]));
  return byName.get(name);
}
