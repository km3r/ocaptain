/** Input building blocks shared by command schemas. Descriptions are read by models. */
import { z } from "zod";
import { FORMAT_IDS, POSITIONS } from "@/domain/formats";
import { CREW_COLORS, parseEmoji } from "@/domain/look";
import { isRealDate } from "@/domain/recurrence";
import { RSVP_STATUSES } from "@/domain/types";
import { RSVP_MODES, SERIES_KINDS } from "@/db/schema";

export const personRef = z
  .string()
  .trim()
  .min(1)
  .describe('Person id, or a name/nickname that matches one person (e.g. "Diego")');
export const eventId = z.string().min(1).describe("Event id (from list_events)");
export const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD")
  .refine(isRealDate, "Not a real date")
  .describe("Local date in the crew's time zone, YYYY-MM-DD");
export const localTime = z
  .string()
  .regex(/^([01]?\d|2[0-3]):[0-5]\d$/, "Use HH:MM (24h)")
  .describe("Local time in the crew's time zone, HH:MM 24h");
export const positions = z
  .array(z.enum(POSITIONS))
  .max(POSITIONS.length)
  .refine((ps) => new Set(ps).size === ps.length, "Positions must not repeat")
  .describe("Positions in preference order, best first. Empty = plays anywhere");
export const rsvpStatus = z.enum(RSVP_STATUSES);
export const formatId = z.enum(FORMAT_IDS);
export const seriesKind = z.enum(SERIES_KINDS);
/**
 * The retired "who answers RSVPs" setting (ADR 0018): still accepted, so agents that pass it don't break, and
 * ignored. Anyone can answer on a link until the game starts or RSVPs close; organizers can always set anyone.
 */
export const rsvpMode = z
  .enum(RSVP_MODES)
  .describe("Deprecated and ignored: anyone can answer on a link now (organizers can still set anyone)");
export const expectedVersion = z
  .number()
  .int()
  .positive()
  .optional()
  .describe("The version you read; the call fails with `conflict` if the event changed since");
export const url = z.url({ protocol: /^https?$/ }).max(2000);
/** Optional text that can be cleared with null on update. */
export const optText = (max = 500) => z.string().trim().max(max).nullable().optional();

/** ADR 0014: keep an event, or a series' events, off the crew's shared RSVP link. */
export const hideFromCrewLink = z
  .boolean()
  .describe(
    "true keeps it off the crew's shared RSVP link (crew: true on get_rsvp_link). It stays answerable on its own event or series link and on player links.",
  );
/**
 * One emoji (ADR 0015). Null or "" clears it. Stored as `parseEmoji` returns
 * it (trimmed); commands parse again rather than transform here, so the MCP
 * input schema stays a plain string.
 */
export const emoji = z
  .string()
  .max(40)
  .refine((v) => !v.trim() || parseEmoji(v) !== null, "Use one emoji, like 🏐.")
  .nullable()
  .optional();
/** The emoji to store for an `emoji` input: undefined = unchanged, null = clear. */
export const storedEmoji = (v: string | null | undefined): string | null | undefined =>
  v === undefined ? undefined : v === null ? null : parseEmoji(v);
export const crewColor = z.enum(CREW_COLORS);
export const coverEmoji = emoji.describe(
  'One emoji shown on links, link previews and event cards, e.g. "☀️". Null or "" = inherit (event → series → crew emoji)',
);
