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
import { getCrew, updateCrew } from "./crew";
import { cancelEvent, createEvent, getEvent, listEvents, updateEvent } from "./events";
import { draftChatUpdate, getAttention, listActivity } from "./feed";
import {
  addCharge,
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
import { setRsvps } from "./rsvps";
import { createSeries, getSeries, listSeries, setSeriesRoster, updateSeries } from "./series";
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
  getLineup,
  suggestLineupCommand,
  getMoneySummary,
  getCharge,
  listCharges,
  draftWhoOwes,
  getCrew,
  getPlayerView,
  getPlayerLink,
  // writes
  setRsvps,
  createEvent,
  updateEvent,
  cancelEvent,
  createSeries,
  setSeriesRoster,
  createPerson,
  updatePerson,
  archivePerson,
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
  updateCrew,
  issuePlayerLink,
  revokePlayerLink,
  addMe,
  unlinkAccount,
  inviteCoCaptain,
  revokeCoCaptainInvite,
  removeCoCaptain,
  transferOwnership,
  saveLineupTemplate,
  applyLineupTemplate,
  deleteLineupTemplate,
  undo,
];

/**
 * Commands only a player link runs. Not MCP tools: agents act for an
 * organizer and use set_rsvps. Still looked up by name (for undo).
 */
const playerOnly = (): readonly AnyCommand[] => [setMyRsvp, setMyCalendarFeed];

let all: readonly AnyCommand[] | undefined;
let players: readonly AnyCommand[] | undefined;
let byName: Map<string, AnyCommand> | undefined;

export function allCommands(): readonly AnyCommand[] {
  all ??= list();
  return all;
}

export function playerOnlyCommands(): readonly AnyCommand[] {
  players ??= playerOnly();
  return players;
}

/** Any command by name, player-only ones included. */
export function getCommand(name: string): AnyCommand | undefined {
  byName ??= new Map([...allCommands(), ...playerOnlyCommands()].map((c) => [c.name, c]));
  return byName.get(name);
}
