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
import { DISMISSABLE_KINDS } from "@/domain/attention";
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

/** Push notifications players can opt in to (ADR 0016). */
export const PUSH_KINDS = ["game_reminder", "moved_up", "rsvp_closing"] as const;
export type PushKind = (typeof PUSH_KINDS)[number];
/**
 * Push notifications to captains, on their account's devices (ADR 0016 addendum 2026-12-08): an urgent
 * "Needs attention" item, a spot opening on a full game, a new name added on a shared link.
 */
export const CAPTAIN_PUSH_KINDS = ["attention_urgent", "waitlist_spot", "new_name"] as const;
export type CaptainPushKind = (typeof CAPTAIN_PUSH_KINDS)[number];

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
  /** Retired (ADR 0018): never read. Dropped in a later release (migrations stay backward compatible). */
  rsvpMode: text("rsvp_mode", { enum: RSVP_MODES }).notNull().default("organizer"),
  /**
   * Nonce for the crew's shared RSVP link, "our games" (ADR 0014): every upcoming event not hidden from it.
   * Null = not asked for yet; it's made the first time it is (always on, ADR 0018).
   */
  rsvpLinkToken: text("rsvp_link_token").unique(),
  /** Push notification kinds the organizers turned off (ADR 0016). Empty = all on. */
  pushOff: text("push_off", { mode: "json" })
    .$type<PushKind[]>()
    .notNull()
    .default(sql`'[]'`),
  /** One emoji (ADR 0015). Null = the default volleyball. */
  emoji: text("emoji"),
  /** Decorative crew colour, one of CREW_COLORS (src/domain/look.ts). Null = the default. Never a status colour. */
  color: text("color"),
  /**
   * The crew's past games count for "people you've played with" suggestions (ADR 0017). Off: they stop
   * counting at once, for everyone.
   */
  playedWithSuggestions: integer("played_with_suggestions", { mode: "boolean" }).notNull().default(true),
  /**
   * Set on a sample crew (ADR 0019): made-up people and games for a new captain to look around in. When it
   * goes, in UTC; maintenance deletes the crew after it. Null = a real crew.
   */
  sampleUntil: integer("sample_until", { mode: "timestamp_ms" }),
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

/**
 * A login. Organizers have one (crew_members); players may (people.user_id),
 * optionally, by claiming their player link (ADR 0011).
 */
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
    /** Crew picked on /connect/crew while connecting an agent (src/lib/auth.ts). */
    agentCrewId: text("agent_crew_id"),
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

// ── Rate limits (M5) ──

/** Better Auth's limiter for /api/auth/* (storage "database"; field names match its model). */
export const rateLimit = sqliteTable("rate_limit", {
  id: text("id").primaryKey(),
  key: text("key").notNull().unique(),
  count: integer("count").notNull(),
  /** Epoch ms. */
  lastRequest: integer("last_request").notNull(),
});

/**
 * ocaptain's own limiter for server actions, player links and /mcp
 * (src/core/rate-limit.ts). Fixed windows; keys are hashed, so no emails or
 * IPs are stored.
 */
export const appRateLimits = sqliteTable(
  "app_rate_limits",
  {
    key: text("key").primaryKey(),
    /** Epoch ms of the window's start. */
    windowStart: integer("window_start").notNull(),
    count: integer("count").notNull(),
  },
  (t) => [index("app_rate_limits_window_idx").on(t.windowStart)],
);

// ── Agent OAuth (Better Auth jwt + @better-auth/mcp plugins; field names match their models) ──
// On SQLite the adapter stores string[] and json fields as JSON text.

const ts = (name: string) => integer(name, { mode: "timestamp_ms" });

/** Signing keys for access tokens (jwt plugin). */
export const jwks = sqliteTable("jwks", {
  id: text("id").primaryKey(),
  publicKey: text("public_key").notNull(),
  privateKey: text("private_key").notNull(),
  alg: text("alg"),
  crv: text("crv"),
  createdAt: ts("created_at").notNull(),
  expiresAt: ts("expires_at"),
});

/** An MCP client (e.g. Claude) that registered itself. Not a grant: see oauthConsent. */
export const oauthClient = sqliteTable(
  "oauth_client",
  {
    id: text("id").primaryKey(),
    clientId: text("client_id").notNull().unique(),
    clientSecret: text("client_secret"),
    clientDiscoveryId: text("client_discovery_id"),
    disabled: integer("disabled", { mode: "boolean" }).default(false),
    skipConsent: integer("skip_consent", { mode: "boolean" }),
    enableEndSession: integer("enable_end_session", { mode: "boolean" }),
    subjectType: text("subject_type"),
    scopes: text("scopes"),
    clientCredentialsScopes: text("client_credentials_scopes"),
    userId: text("user_id").references(() => user.id, { onDelete: "cascade" }),
    createdAt: ts("created_at"),
    updatedAt: ts("updated_at"),
    name: text("name"),
    uri: text("uri"),
    icon: text("icon"),
    contacts: text("contacts"),
    tos: text("tos"),
    policy: text("policy"),
    softwareId: text("software_id"),
    softwareVersion: text("software_version"),
    softwareStatement: text("software_statement"),
    redirectUris: text("redirect_uris").notNull(),
    postLogoutRedirectUris: text("post_logout_redirect_uris"),
    backchannelLogoutUri: text("backchannel_logout_uri"),
    backchannelLogoutSessionRequired: integer("backchannel_logout_session_required", { mode: "boolean" }),
    tokenEndpointAuthMethod: text("token_endpoint_auth_method"),
    applicationType: text("application_type"),
    jwks: text("jwks"),
    jwksUri: text("jwks_uri"),
    grantTypes: text("grant_types"),
    responseTypes: text("response_types"),
    requirePKCE: integer("require_pkce", { mode: "boolean" }),
    dpopBoundAccessTokens: integer("dpop_bound_access_tokens", { mode: "boolean" }).default(false),
    referenceId: text("reference_id"),
    metadata: text("metadata"),
  },
  (t) => [index("oauth_client_user_idx").on(t.userId)],
);

/** The /mcp resource (seeded by the plugin on first use). */
export const oauthResource = sqliteTable("oauth_resource", {
  id: text("id").primaryKey(),
  identifier: text("identifier").notNull().unique(),
  name: text("name").notNull(),
  accessTokenTtl: integer("access_token_ttl"),
  refreshTokenTtl: integer("refresh_token_ttl"),
  signingAlgorithm: text("signing_algorithm"),
  signingKeyId: text("signing_key_id"),
  allowedScopes: text("allowed_scopes"),
  customClaims: text("custom_claims"),
  dpopBoundAccessTokensRequired: integer("dpop_bound_access_tokens_required", { mode: "boolean" }).default(false),
  disabled: integer("disabled", { mode: "boolean" }).default(false),
  createdAt: ts("created_at"),
  updatedAt: ts("updated_at"),
  policyVersion: integer("policy_version").default(1),
  metadata: text("metadata"),
});

export const oauthClientResource = sqliteTable(
  "oauth_client_resource",
  {
    id: text("id").primaryKey(),
    clientId: text("client_id")
      .notNull()
      .references(() => oauthClient.clientId, { onDelete: "cascade" }),
    resourceId: text("resource_id")
      .notNull()
      .references(() => oauthResource.identifier, { onDelete: "cascade" }),
    metadata: text("metadata"),
    createdAt: ts("created_at"),
  },
  (t) => [
    index("oauth_client_resource_client_idx").on(t.clientId),
    index("oauth_client_resource_res_idx").on(t.resourceId),
  ],
);

const tokenColumns = () => ({
  clientId: text("client_id")
    .notNull()
    .references(() => oauthClient.clientId, { onDelete: "cascade" }),
  sessionId: text("session_id").references(() => session.id, { onDelete: "set null" }),
  /** The consent's reference: for ocaptain, the crew id (src/lib/auth.ts). */
  referenceId: text("reference_id"),
  authorizationCodeId: text("authorization_code_id"),
  resources: text("resources"),
  requestedUserInfoClaims: text("requested_user_info_claims"),
  expiresAt: ts("expires_at"),
  createdAt: ts("created_at"),
  revoked: ts("revoked"),
  confirmation: text("confirmation"),
  scopes: text("scopes").notNull(),
});

export const oauthRefreshToken = sqliteTable(
  "oauth_refresh_token",
  {
    id: text("id").primaryKey(),
    token: text("token").notNull().unique(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    ...tokenColumns(),
    rotatedAt: ts("rotated_at"),
    rotationReplayResponse: text("rotation_replay_response"),
    rotationReplayExpiresAt: ts("rotation_replay_expires_at"),
    authTime: ts("auth_time"),
  },
  (t) => [
    index("oauth_refresh_client_idx").on(t.clientId),
    index("oauth_refresh_user_idx").on(t.userId),
    index("oauth_refresh_session_idx").on(t.sessionId),
    index("oauth_refresh_code_idx").on(t.authorizationCodeId),
  ],
);

export const oauthAccessToken = sqliteTable(
  "oauth_access_token",
  {
    id: text("id").primaryKey(),
    token: text("token").unique(),
    userId: text("user_id").references(() => user.id, { onDelete: "cascade" }),
    refreshId: text("refresh_id").references(() => oauthRefreshToken.id, { onDelete: "cascade" }),
    ...tokenColumns(),
  },
  (t) => [
    index("oauth_access_client_idx").on(t.clientId),
    index("oauth_access_user_idx").on(t.userId),
    index("oauth_access_session_idx").on(t.sessionId),
    index("oauth_access_refresh_idx").on(t.refreshId),
    index("oauth_access_code_idx").on(t.authorizationCodeId),
  ],
);

/** A grant: this user let this client act in this crew (referenceId) with these scopes. */
export const oauthConsent = sqliteTable(
  "oauth_consent",
  {
    id: text("id").primaryKey(),
    clientId: text("client_id")
      .notNull()
      .references(() => oauthClient.clientId, { onDelete: "cascade" }),
    userId: text("user_id").references(() => user.id, { onDelete: "cascade" }),
    referenceId: text("reference_id"),
    resources: text("resources"),
    requestedUserInfoClaims: text("requested_user_info_claims"),
    scopes: text("scopes").notNull(),
    createdAt: ts("created_at"),
    updatedAt: ts("updated_at"),
  },
  (t) => [index("oauth_consent_client_idx").on(t.clientId), index("oauth_consent_user_idx").on(t.userId)],
);

/** Replay protection for client assertions. */
export const oauthClientAssertion = sqliteTable("oauth_client_assertion", {
  id: text("id").primaryKey(),
  expiresAt: ts("expires_at").notNull(),
});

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
    /** Captain notifications this captain turned off for this crew (ADR 0016 addendum 2026-12-08). */
    pushOff: text("push_off", { mode: "json" }).$type<CaptainPushKind[]>().notNull().default([]),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.crewId, t.userId] }), index("crew_members_user_idx").on(t.userId)],
);

/**
 * Co-captain invites (ADR 0011): a one-time link that makes whoever opens it
 * (signed in) an organizer. Only a SHA-256 of the token is stored.
 */
export const crewInvites = sqliteTable(
  "crew_invites",
  {
    id: id(),
    crewId: text("crew_id")
      .notNull()
      .references(() => crews.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull().unique(),
    createdBy: text("created_by").references(() => user.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
    usedAt: integer("used_at", { mode: "timestamp_ms" }),
    usedBy: text("used_by").references(() => user.id, { onDelete: "set null" }),
    revokedAt: integer("revoked_at", { mode: "timestamp_ms" }),
  },
  (t) => [index("crew_invites_crew_idx").on(t.crewId)],
);

/**
 * Personal access tokens for agents that can't do OAuth, or are set up with a
 * header (Claude Code, MCP Inspector, scripts). Same scopes as OAuth grants
 * (DESIGN §11.2). Only a SHA-256 of the token is stored.
 */
export const agentTokens = sqliteTable(
  "agent_tokens",
  {
    id: id(),
    crewId: text("crew_id")
      .notNull()
      .references(() => crews.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    /** Shown in the activity log: "Maya via <name>". */
    name: text("name").notNull(),
    tokenHash: text("token_hash").notNull().unique(),
    /** The first characters, so people can tell tokens apart. */
    hint: text("hint").notNull(),
    scopes: text("scopes", { mode: "json" }).$type<string[]>().notNull(),
    createdAt: createdAt(),
    lastUsedAt: integer("last_used_at", { mode: "timestamp_ms" }),
    revokedAt: integer("revoked_at", { mode: "timestamp_ms" }),
  },
  (t) => [index("agent_tokens_crew_idx").on(t.crewId)],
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
    /**
     * The account that is this person (ADR 0011): a captain who plays, or a
     * player who claimed their link. Optional; one person per account per crew.
     */
    userId: text("user_id").references(() => user.id, { onDelete: "set null" }),
    /** Nonce for the person's read-only calendar feed (src/core/player-links.ts). Null = none yet. */
    calendarToken: text("calendar_token"),
    archivedAt: integer("archived_at", { mode: "timestamp_ms" }),
    /** Bumped by edits to the person's details, so a stale form gets a conflict, not a silent overwrite. */
    version: version(),
    createdAt: createdAt(),
  },
  (t) => [
    index("people_crew_idx").on(t.crewId),
    uniqueIndex("people_token_idx").on(t.playerToken),
    uniqueIndex("people_crew_user_idx").on(t.crewId, t.userId),
    uniqueIndex("people_calendar_idx").on(t.calendarToken),
    index("people_user_idx").on(t.userId),
  ],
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
    version: version(),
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
    /** Retired (ADR 0018): never read. Dropped in a later release (migrations stay backward compatible). */
    rsvpMode: text("rsvp_mode", { enum: RSVP_MODES }),
    coedCategory: text("coed_category"),
    coedMinOnCourt: integer("coed_min_on_court"),
    /** House rule: lineups may use a single middle who stays at the net, with a rotating libero (typewriter). */
    allowTypewriter: integer("allow_typewriter", { mode: "boolean" }).notNull().default(false),
    /** Cover emoji its events show unless they set their own (ADR 0015). Null = the crew emoji. */
    coverEmoji: text("cover_emoji"),
    /** Nonce for the series' shared RSVP link (ADR 0013). Null = not asked for yet (always on, ADR 0018). */
    rsvpLinkToken: text("rsvp_link_token"),
    /** Its events stay off the crew's link (ADR 0014); their own links and player links still work. */
    hideFromCrewLink: integer("hide_from_crew_link", { mode: "boolean" }).notNull().default(false),
    /** A shared photo album (Google Photos, iCloud…) for recaps (ideation review M9). ocaptain hosts no photos. */
    albumUrl: text("album_url"),
    albumLabel: text("album_label"),
    archivedAt: integer("archived_at", { mode: "timestamp_ms" }),
    /** Bumped by edits to the series settings (update_series). */
    version: version(),
    createdAt: createdAt(),
  },
  (t) => [index("series_crew_idx").on(t.crewId), uniqueIndex("series_rsvp_link_idx").on(t.rsvpLinkToken)],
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
    /** Retired (ADR 0018): never read. Dropped in a later release (migrations stay backward compatible). */
    rsvpMode: text("rsvp_mode", { enum: RSVP_MODES }),
    /** Single-middle house rule for a one-off event. Null = follow the series (off without one). */
    allowTypewriter: integer("allow_typewriter", { mode: "boolean" }),
    /** Cover emoji (ADR 0015). Null = the series' cover, then the crew emoji. */
    coverEmoji: text("cover_emoji"),
    status: text("status", { enum: ["scheduled", "cancelled"] })
      .notNull()
      .default("scheduled"),
    /** Nonce for the event's shared RSVP link (ADR 0013). Null = not asked for yet (always on, ADR 0018). */
    rsvpLinkToken: text("rsvp_link_token"),
    /** Off the crew's link (ADR 0014); its own link and player links still work. Its series can hide it too. */
    hideFromCrewLink: integer("hide_from_crew_link", { mode: "boolean" }).notNull().default(false),
    /** Overrides the series' album link when set (M9). */
    albumUrl: text("album_url"),
    albumLabel: text("album_label"),
    version: version(),
    createdAt: createdAt(),
  },
  (t) => [
    index("events_crew_start_idx").on(t.crewId, t.startsAt),
    index("events_series_idx").on(t.seriesId),
    uniqueIndex("events_rsvp_link_idx").on(t.rsvpLinkToken),
  ],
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
    /** "typewriter" only where the house rule allows it (checked by checkLineup). */
    system: text("system", { enum: LINEUP_SYSTEMS }).notNull().default("standard"),
    /** Rotation the team starts in, 1..n: rotation 1 has the first serve-order slot (the setter) in zone 1. */
    startRotation: integer("start_rotation").notNull().default(1),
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
    /**
     * The player said "I sent it" (ideation review M7). A claim, not a payment: the share stays owed until an
     * organizer marks it paid.
     */
    claimedAt: integer("claimed_at", { mode: "timestamp_ms" }),
  },
  (t) => [
    primaryKey({ columns: [t.chargeId, t.personId] }),
    index("charge_shares_person_idx").on(t.personId),
    check("charge_shares_amount_nonneg", sql`${t.amountCents} >= 0`),
  ],
);

/** "link": someone on a shared event or series RSVP link (ADR 0013). */
export const ACTOR_KINDS = ["user", "agent", "player", "link", "system"] as const;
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

// ── Web push (ADR 0016) ──

/**
 * A browser that asked for notifications for one person: on their player link or at /me. The endpoint is
 * a capability URL at the browser's push service (only known services are accepted); keys encrypt each
 * message for that browser alone. Deleted when the player turns it off, the push service says it's gone,
 * or the person is unlinked (cascade).
 */
export const pushSubscriptions = sqliteTable(
  "push_subscriptions",
  {
    id: id(),
    crewId: text("crew_id")
      .notNull()
      .references(() => crews.id, { onDelete: "cascade" }),
    personId: text("person_id")
      .notNull()
      .references(() => people.id, { onDelete: "cascade" }),
    endpoint: text("endpoint").notNull().unique(),
    p256dh: text("p256dh").notNull(),
    auth: text("auth").notNull(),
    /**
     * How it was turned on, and where tapping a notification opens: their player link, My games, or a shared
     * RSVP link (as whoever picked the name there; ADR 0016 addendum 2026-12-07).
     */
    via: text("via", { enum: ["link", "account", "shared"] }).notNull(),
    /** For `shared`: the link it came through. Replacing or turning off that link stops this device. */
    rsvpLinkKind: text("rsvp_link_kind", { enum: ["event", "series", "crew"] }),
    rsvpLinkNonce: text("rsvp_link_nonce"),
    createdAt: createdAt(),
    lastSentAt: integer("last_sent_at", { mode: "timestamp_ms" }),
  },
  (t) => [
    index("push_subscriptions_person_idx").on(t.personId),
    index("push_subscriptions_rsvp_link_idx").on(t.rsvpLinkNonce),
  ],
);

/**
 * Notifications to send, and sent (ADR 0016). `dedupeKey` makes each one go out once
 * ("game_reminder:<event>:<person>"). Queued by set_rsvps ("you moved up") and by the scheduled run.
 */
export const pushDeliveries = sqliteTable(
  "push_deliveries",
  {
    id: id(),
    crewId: text("crew_id")
      .notNull()
      .references(() => crews.id, { onDelete: "cascade" }),
    personId: text("person_id")
      .notNull()
      .references(() => people.id, { onDelete: "cascade" }),
    eventId: text("event_id").references(() => events.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: PUSH_KINDS }).notNull(),
    dedupeKey: text("dedupe_key").notNull().unique(),
    title: text("title").notNull(),
    body: text("body").notNull(),
    createdAt: createdAt(),
    sentAt: integer("sent_at", { mode: "timestamp_ms" }),
    attempts: integer("attempts").notNull().default(0),
    /** Set by the run sending it (a short lease), so a scheduled run and an after() never both send it. */
    claimedAt: integer("claimed_at", { mode: "timestamp_ms" }),
  },
  (t) => [index("push_deliveries_pending_idx").on(t.sentAt, t.createdAt)],
);

/**
 * Notifications to captains (ADR 0016 addendum 2026-12-08), to their account's devices. Same queue rules as
 * `push_deliveries`: once per dedupe key ("<kind>:<item>:<user>"), claimed before sending, retried, dropped
 * after a day.
 */
export const captainPushDeliveries = sqliteTable(
  "captain_push_deliveries",
  {
    id: id(),
    crewId: text("crew_id")
      .notNull()
      .references(() => crews.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    eventId: text("event_id").references(() => events.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: CAPTAIN_PUSH_KINDS }).notNull(),
    dedupeKey: text("dedupe_key").notNull().unique(),
    title: text("title").notNull(),
    body: text("body").notNull(),
    /** Where tapping it opens, a path in the captain's app ("/events/<id>"). */
    url: text("url").notNull(),
    createdAt: createdAt(),
    sentAt: integer("sent_at", { mode: "timestamp_ms" }),
    attempts: integer("attempts").notNull().default(0),
    claimedAt: integer("claimed_at", { mode: "timestamp_ms" }),
  },
  (t) => [index("captain_push_deliveries_pending_idx").on(t.sentAt, t.createdAt)],
);

/**
 * A "Needs attention" reminder (game_soon, recap_ready) an organizer or agent dismissed, for the whole crew
 * (ADR 0021). It holds while the event still starts at `event_starts_at`: moving the game brings it back.
 * Pruned by /api/maintenance a month after that start.
 */
export const attentionDismissals = sqliteTable(
  "attention_dismissals",
  {
    crewId: text("crew_id")
      .notNull()
      .references(() => crews.id, { onDelete: "cascade" }),
    eventId: text("event_id")
      .notNull()
      .references(() => events.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: DISMISSABLE_KINDS }).notNull(),
    eventStartsAt: integer("event_starts_at", { mode: "timestamp_ms" }).notNull(),
    dismissedAt: integer("dismissed_at", { mode: "timestamp_ms" }).notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.eventId, t.kind] }),
    index("attention_dismissals_crew_idx").on(t.crewId),
    index("attention_dismissals_starts_idx").on(t.eventStartsAt),
  ],
);

// ── Community (ADR 0017) ──

/** Who can find an account in "people you've played with": captains it played with (default), or nobody. */
export const FINDABLE = ["played_with", "off"] as const;
export type Findable = (typeof FINDABLE)[number];

/**
 * A player's profile across crews (ADR 0017), edited only by its owner at /me/profile. Optional: an account
 * without a row has the defaults (its account name, findable, nothing else). Its name and payment handle are
 * written through to the account's people in every crew; positions are a hint captains may use.
 * `lineupCategory`, notes and contact details never live here.
 */
export const profiles = sqliteTable(
  "profiles",
  {
    userId: text("user_id")
      .primaryKey()
      .references(() => user.id, { onDelete: "cascade" }),
    /** What people call them. Null = the account name. */
    displayName: text("display_name"),
    emoji: text("emoji"),
    /** Ranked, best first. Empty = plays anywhere. */
    positions: text("positions", { mode: "json" })
      .$type<Position[]>()
      .notNull()
      .default(sql`'[]'`),
    /** A default for crews that have none for them. */
    paymentHandle: text("payment_handle"),
    showPaymentHandle: integer("show_payment_handle", { mode: "boolean" }).notNull().default(false),
    /** "Happy to sub", plus a short note ("weeknights, not Sundays"). */
    openToSub: integer("open_to_sub", { mode: "boolean" }).notNull().default(false),
    subNote: text("sub_note"),
    findable: text("findable", { enum: FINDABLE }).notNull().default("played_with"),
    /** Push for invites from captains, on the account's devices. Off by default. */
    inviteNotices: integer("invite_notices", { mode: "boolean" }).notNull().default(false),
    /** Nonce for the account's calendar feed: every crew's games (ADR 0017, Part B). Null = none yet. */
    calendarToken: text("calendar_token"),
    version: version(),
    createdAt: createdAt(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (t) => [uniqueIndex("profiles_calendar_idx").on(t.calendarToken)],
);

/** "Don't suggest us to each other": silent and symmetric. Also stops invites between the two. */
export const profileHides = sqliteTable(
  "profile_hides",
  {
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    hiddenUserId: text("hidden_user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.hiddenUserId] }), index("profile_hides_hidden_idx").on(t.hiddenUserId)],
);

/**
 * A captain invited an account to their crew (ADR 0017), optionally for one game. The player answers at
 * /me: Join (a person is made or linked) or Not now. Captains see "Invited" or "Invite expired", never a no.
 */
export const crewPlayerInvites = sqliteTable(
  "crew_player_invites",
  {
    id: id(),
    crewId: text("crew_id")
      .notNull()
      .references(() => crews.id, { onDelete: "cascade" }),
    /** The invitee. */
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    invitedBy: text("invited_by").references(() => user.id, { onDelete: "set null" }),
    eventId: text("event_id").references(() => events.id, { onDelete: "set null" }),
    /**
     * The unlinked person already on the crew's list who the captain says this is (a manual duplicate). Joining
     * links the account to them, games and money kept, instead of adding a second person.
     */
    personId: text("person_id").references(() => people.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
    answeredAt: integer("answered_at", { mode: "timestamp_ms" }),
    accepted: integer("accepted", { mode: "boolean" }),
    revokedAt: integer("revoked_at", { mode: "timestamp_ms" }),
    /** When the push went out (only if the invitee turned invite notices on). Doubles as its queue. */
    notifiedAt: integer("notified_at", { mode: "timestamp_ms" }),
  },
  (t) => [
    index("crew_player_invites_crew_user_idx").on(t.crewId, t.userId),
    index("crew_player_invites_user_idx").on(t.userId, t.answeredAt),
    index("crew_player_invites_by_idx").on(t.invitedBy),
  ],
);

/**
 * A browser subscribed to push for a whole account at /me (ADR 0016 addendum): notifications for every
 * crew the account plays in, including crews joined later. Per-person rows in push_subscriptions (player
 * links, and /me before this) keep working.
 */
export const accountPushSubscriptions = sqliteTable(
  "account_push_subscriptions",
  {
    id: id(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    endpoint: text("endpoint").notNull().unique(),
    p256dh: text("p256dh").notNull(),
    auth: text("auth").notNull(),
    createdAt: createdAt(),
    lastSentAt: integer("last_sent_at", { mode: "timestamp_ms" }),
  },
  (t) => [index("account_push_subscriptions_user_idx").on(t.userId)],
);
