/**
 * Database schema (libSQL / SQLite). See docs/DESIGN.md §3 and
 * docs/decisions/0002-libsql-everywhere.md.
 *
 * Conventions:
 * - ids are text (random UUIDs); every crew-owned row carries crew_id or
 *   hangs off one that does, and all reads go through the crew-scoped data layer.
 * - money is integer cents; timestamps are UTC (integer, ms).
 */
import { sql } from "drizzle-orm";
import { check, index, integer, primaryKey, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";
import { LINEUP_SYSTEMS, type FormatId, type Position } from "@/domain/formats";
import type { RsvpStatus } from "@/domain/types";

const id = () =>
  text("id")
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID());
/** Bumped by every command that changes the row: optimistic concurrency and confirm-token binding (DESIGN §11.4). */
const version = () => integer("version").notNull().default(1);
const createdAt = () =>
  integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date());

export const SERIES_KINDS = ["league", "tournament", "pickup", "open_gym"] as const;
export type SeriesKind = (typeof SERIES_KINDS)[number];
export const RSVP_MODES = ["organizer", "players"] as const;
export type RsvpMode = (typeof RSVP_MODES)[number];

export const crews = sqliteTable("crews", {
  id: id(),
  name: text("name").notNull(),
  /** IANA zone, e.g. "America/Chicago". Event times display in this zone. */
  timezone: text("timezone").notNull(),
  currency: text("currency").notNull().default("USD"),
  /** Default for new series; player self-RSVP is optional. */
  rsvpMode: text("rsvp_mode", { enum: RSVP_MODES }).notNull().default("organizer"),
  createdAt: createdAt(),
});

// ── Auth (Better Auth core tables; field names must match its model, see ADR 0006) ──

const authTimestamps = {
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
};

/** An organizer's login. Players never have one (they use player links). */
export const user = sqliteTable("user", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: integer("email_verified", { mode: "boolean" }).notNull().default(false),
  image: text("image"),
  ...authTimestamps,
});

export const session = sqliteTable(
  "session",
  {
    id: text("id").primaryKey(),
    expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
    token: text("token").notNull().unique(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    ...authTimestamps,
  },
  (t) => [index("session_user_idx").on(t.userId)],
);

export const account = sqliteTable(
  "account",
  {
    id: text("id").primaryKey(),
    accountId: text("account_id").notNull(),
    providerId: text("provider_id").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    accessTokenExpiresAt: integer("access_token_expires_at", { mode: "timestamp_ms" }),
    refreshTokenExpiresAt: integer("refresh_token_expires_at", { mode: "timestamp_ms" }),
    scope: text("scope"),
    /** Password hash for email/password sign-in. */
    password: text("password"),
    ...authTimestamps,
  },
  (t) => [index("account_user_idx").on(t.userId)],
);

export const verification = sqliteTable(
  "verification",
  {
    id: text("id").primaryKey(),
    identifier: text("identifier").notNull(),
    value: text("value").notNull(),
    expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
    ...authTimestamps,
  },
  (t) => [index("verification_identifier_idx").on(t.identifier)],
);

/** Organizers of a crew. One user can organize several crews. */
export const crewMembers = sqliteTable(
  "crew_members",
  {
    crewId: text("crew_id")
      .notNull()
      .references(() => crews.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    role: text("role", { enum: ["owner", "organizer"] })
      .notNull()
      .default("organizer"),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.crewId, t.userId] }), index("crew_members_user_idx").on(t.userId)],
);

export const people = sqliteTable(
  "people",
  {
    id: id(),
    crewId: text("crew_id")
      .notNull()
      .references(() => crews.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    nickname: text("nickname"),
    /** Ranked preference, best first. Empty = plays anywhere. */
    positions: text("positions", { mode: "json" })
      .$type<Position[]>()
      .notNull()
      .default(sql`'[]'`),
    /** Only for coed rule checks; never shown per person. */
    lineupCategory: text("lineup_category"),
    phone: text("phone"),
    paymentHandle: text("payment_handle"),
    showPaymentHandle: integer("show_payment_handle", { mode: "boolean" }).notNull().default(false),
    notes: text("notes"),
    /** Bearer token for the optional player link. Null = no link issued. */
    playerToken: text("player_token"),
    archivedAt: integer("archived_at", { mode: "timestamp_ms" }),
    createdAt: createdAt(),
  },
  (t) => [index("people_crew_idx").on(t.crewId), uniqueIndex("people_token_idx").on(t.playerToken)],
);

export const venues = sqliteTable(
  "venues",
  {
    id: id(),
    crewId: text("crew_id")
      .notNull()
      .references(() => crews.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    address: text("address"),
    mapUrl: text("map_url"),
    notes: text("notes"),
    createdAt: createdAt(),
  },
  (t) => [index("venues_crew_idx").on(t.crewId)],
);

export const series = sqliteTable(
  "series",
  {
    id: id(),
    crewId: text("crew_id")
      .notNull()
      .references(() => crews.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: SERIES_KINDS }).notNull(),
    name: text("name").notNull(),
    format: text("format").$type<FormatId>().notNull(),
    defaultVenueId: text("default_venue_id").references(() => venues.id, { onDelete: "set null" }),
    chatUrl: text("chat_url"),
    chatLabel: text("chat_label"),
    /** Null = use the crew default. */
    rsvpMode: text("rsvp_mode", { enum: RSVP_MODES }),
    coedCategory: text("coed_category"),
    coedMinOnCourt: integer("coed_min_on_court"),
    /** House rule: lineups may use a single front-row-locked middle (typewriter). */
    allowTypewriter: integer("allow_typewriter", { mode: "boolean" }).notNull().default(false),
    archivedAt: integer("archived_at", { mode: "timestamp_ms" }),
    createdAt: createdAt(),
  },
  (t) => [index("series_crew_idx").on(t.crewId)],
);

export const seriesRoster = sqliteTable(
  "series_roster",
  {
    seriesId: text("series_id")
      .notNull()
      .references(() => series.id, { onDelete: "cascade" }),
    personId: text("person_id")
      .notNull()
      .references(() => people.id, { onDelete: "cascade" }),
    role: text("role", { enum: ["regular", "sub"] })
      .notNull()
      .default("regular"),
  },
  (t) => [primaryKey({ columns: [t.seriesId, t.personId] })],
);

export const events = sqliteTable(
  "events",
  {
    id: id(),
    crewId: text("crew_id")
      .notNull()
      .references(() => crews.id, { onDelete: "cascade" }),
    /** Null for ad-hoc pickup. */
    seriesId: text("series_id").references(() => series.id, { onDelete: "set null" }),
    kind: text("kind", { enum: SERIES_KINDS }).notNull(),
    title: text("title").notNull(),
    /** Copied from the series at creation so editing a series doesn't rewrite history. */
    format: text("format").$type<FormatId>().notNull(),
    venueId: text("venue_id").references(() => venues.id, { onDelete: "set null" }),
    court: text("court"),
    opponent: text("opponent"),
    startsAt: integer("starts_at", { mode: "timestamp_ms" }).notNull(),
    endsAt: integer("ends_at", { mode: "timestamp_ms" }),
    notes: text("notes"),
    /** Overrides the series chat link when set. */
    chatUrl: text("chat_url"),
    chatLabel: text("chat_label"),
    capacity: integer("capacity"),
    rsvpDeadline: integer("rsvp_deadline", { mode: "timestamp_ms" }),
    /** Null = inherit from series, then crew. */
    rsvpMode: text("rsvp_mode", { enum: RSVP_MODES }),
    status: text("status", { enum: ["scheduled", "cancelled"] })
      .notNull()
      .default("scheduled"),
    version: version(),
    createdAt: createdAt(),
  },
  (t) => [index("events_crew_start_idx").on(t.crewId, t.startsAt), index("events_series_idx").on(t.seriesId)],
);

export const rsvps = sqliteTable(
  "rsvps",
  {
    eventId: text("event_id")
      .notNull()
      .references(() => events.id, { onDelete: "cascade" }),
    personId: text("person_id")
      .notNull()
      .references(() => people.id, { onDelete: "cascade" }),
    status: text("status").$type<RsvpStatus>().notNull(),
    note: text("note"),
    setBy: text("set_by", { enum: ["organizer", "player"] }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (t) => [primaryKey({ columns: [t.eventId, t.personId] }), index("rsvps_person_idx").on(t.personId)],
);

export const lineups = sqliteTable(
  "lineups",
  {
    id: id(),
    /** Exactly one of eventId (an option for an event) or seriesId (a template). */
    eventId: text("event_id").references(() => events.id, { onDelete: "cascade" }),
    seriesId: text("series_id").references(() => series.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    /** "typewriter" only where the series allows it (checked by checkLineup). */
    system: text("system", { enum: LINEUP_SYSTEMS }).notNull().default("standard"),
    isPrimary: integer("is_primary", { mode: "boolean" }).notNull().default(false),
    version: version(),
    createdAt: createdAt(),
  },
  (t) => [
    index("lineups_event_idx").on(t.eventId),
    check("lineups_owner_xor", sql`(${t.eventId} IS NULL) <> (${t.seriesId} IS NULL)`),
  ],
);

export const lineupSlots = sqliteTable(
  "lineup_slots",
  {
    lineupId: text("lineup_id")
      .notNull()
      .references(() => lineups.id, { onDelete: "cascade" }),
    slotKey: text("slot_key").notNull(),
    personId: text("person_id")
      .notNull()
      .references(() => people.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.lineupId, t.slotKey] })],
);

export const charges = sqliteTable(
  "charges",
  {
    id: id(),
    crewId: text("crew_id")
      .notNull()
      .references(() => crews.id, { onDelete: "cascade" }),
    eventId: text("event_id").references(() => events.id, { onDelete: "cascade" }),
    seriesId: text("series_id").references(() => series.id, { onDelete: "cascade" }),
    label: text("label").notNull(),
    splitKind: text("split_kind", { enum: ["even", "per_head", "custom"] }).notNull(),
    /** Who the even split runs over. */
    splitOver: text("split_over", { enum: ["attendees", "roster", "custom"] }).notNull(),
    totalCents: integer("total_cents").notNull(),
    perHeadCents: integer("per_head_cents"),
    collectorPersonId: text("collector_person_id").references(() => people.id, { onDelete: "set null" }),
    status: text("status", { enum: ["draft", "final"] })
      .notNull()
      .default("draft"),
    finalizedAt: integer("finalized_at", { mode: "timestamp_ms" }),
    version: version(),
    createdAt: createdAt(),
  },
  (t) => [
    index("charges_crew_idx").on(t.crewId),
    check("charges_owner_xor", sql`(${t.eventId} IS NULL) <> (${t.seriesId} IS NULL)`),
    check("charges_total_nonneg", sql`${t.totalCents} >= 0`),
  ],
);

export const chargeShares = sqliteTable(
  "charge_shares",
  {
    chargeId: text("charge_id")
      .notNull()
      .references(() => charges.id, { onDelete: "cascade" }),
    personId: text("person_id")
      .notNull()
      .references(() => people.id, { onDelete: "restrict" }),
    amountCents: integer("amount_cents").notNull(),
    paidAt: integer("paid_at", { mode: "timestamp_ms" }),
    method: text("method"),
    note: text("note"),
    /** Audit for "mark paid" (supports undo and "who marked this"). */
    markedBy: text("marked_by"),
    markedAt: integer("marked_at", { mode: "timestamp_ms" }),
  },
  (t) => [
    primaryKey({ columns: [t.chargeId, t.personId] }),
    index("charge_shares_person_idx").on(t.personId),
    check("charge_shares_amount_nonneg", sql`${t.amountCents} >= 0`),
  ],
);

export const ACTOR_KINDS = ["user", "agent", "player", "system"] as const;
export type ActorKind = (typeof ACTOR_KINDS)[number];

/**
 * Audit trail for every command, from the UI or an agent (DESIGN §11.6).
 * Agents read it with `list_activity(since)`; organizers see it on
 * /settings/agents with Undo where `undo` is set.
 */
export const activity = sqliteTable(
  "activity",
  {
    id: id(),
    crewId: text("crew_id")
      .notNull()
      .references(() => crews.id, { onDelete: "cascade" }),
    actorKind: text("actor_kind", { enum: ACTOR_KINDS }).notNull(),
    /** The organizer behind the action (agents act on behalf of one). Null for players and system. */
    actorUserId: text("actor_user_id"),
    /** Player actions reference the person. */
    actorPersonId: text("actor_person_id").references(() => people.id, { onDelete: "set null" }),
    /** Agent client name from the OAuth grant, e.g. "Claude". */
    clientName: text("client_name"),
    command: text("command").notNull(),
    input: text("input", { mode: "json" }).$type<unknown>().notNull(),
    /** One line a person can read: "Set 4 RSVPs for Thu vs Net Results". */
    summary: text("summary").notNull(),
    /** Data needed to reverse the action; null = not undoable. */
    undo: text("undo", { mode: "json" }).$type<unknown>(),
    undoneAt: integer("undone_at", { mode: "timestamp_ms" }),
    undoneByActivityId: text("undone_by_activity_id"),
    /** Client-supplied key for safe retries; same key = same result, no second write. */
    idempotencyKey: text("idempotency_key"),
    /** What the command returned, replayed for a retry with the same idempotency key. */
    result: text("result", { mode: "json" }).$type<unknown>(),
    createdAt: createdAt(),
  },
  (t) => [
    index("activity_crew_time_idx").on(t.crewId, t.createdAt),
    uniqueIndex("activity_idempotency_idx").on(t.crewId, t.idempotencyKey),
  ],
);
