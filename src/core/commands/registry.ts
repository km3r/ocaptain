/**
 * Every command, by name. The MCP server (M1.5) exposes exactly this list,
 * and the parity test checks it, so a command added here is an agent tool.
 */
import type { AnyCommand } from "./core";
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
import { setRsvps } from "./rsvps";
import { createSeries, getSeries, listSeries, setSeriesRoster } from "./series";
import { undo } from "./undo";
import { createVenue, listVenues } from "./venues";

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
  undo,
];

let all: readonly AnyCommand[] | undefined;
let byName: Map<string, AnyCommand> | undefined;

export function allCommands(): readonly AnyCommand[] {
  all ??= list();
  return all;
}

export function getCommand(name: string): AnyCommand | undefined {
  byName ??= new Map(allCommands().map((c) => [c.name, c]));
  return byName.get(name);
}
