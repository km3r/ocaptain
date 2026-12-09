/**
 * Player links (DESIGN §4, ADR 0008): a bearer URL per person, no login.
 *
 * The link token is `<nonce>.<sig>`. The database stores only the nonce
 * (`people.player_token`); the signature is an HMAC of it under
 * PLAYER_LINK_SECRET. So:
 * - a copy of the database alone can't produce working links;
 * - an organizer can copy a person's link again at any time (it's derived);
 * - issuing a new nonce rotates the link, clearing it revokes it, and
 *   changing the secret revokes every link at once.
 *
 * Bad signatures are rejected before any database read.
 */
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { and, eq, isNull } from "drizzle-orm";
import { crewLinkSlug } from "@/domain/linkSlug";
import * as s from "@/db/schema";
import type { Queryable } from "./commands/core";

const SIG_BYTES = 16;
const TOKEN_RE = /^([A-Za-z0-9_-]{16,64})\.([A-Za-z0-9_-]{22})$/;

/** 128 random bits, URL-safe. */
export function newLinkNonce(): string {
  return randomBytes(16).toString("base64url");
}

/**
 * What a token is for. Each purpose signs differently, so a calendar feed
 * token (read-only) can never be used as a player link (which can RSVP).
 */
type Purpose =
  "player-link" | "calendar-feed" | "account-calendar" | "event-rsvp" | "series-rsvp" | "crew-rsvp" | "rsvp-picks";

function signature(secret: string, nonce: string, purpose: Purpose): Buffer {
  return createHmac("sha256", secret).update(`ocaptain/${purpose}/v1:${nonce}`).digest().subarray(0, SIG_BYTES);
}

const sign = (secret: string, nonce: string, purpose: Purpose) =>
  `${nonce}.${signature(secret, nonce, purpose).toString("base64url")}`;

function verify(secret: string, token: string, purpose: Purpose): string | null {
  const m = TOKEN_RE.exec(token);
  const nonce = m?.[1];
  const sig = m?.[2];
  if (!nonce || !sig) return null;
  const given = Buffer.from(sig, "base64url");
  const want = signature(secret, nonce, purpose);
  return given.length === want.length && timingSafeEqual(given, want) ? nonce : null;
}

export const playerLinkToken = (secret: string, nonce: string) => sign(secret, nonce, "player-link");

/** The nonce inside a correctly signed token, else null. Constant-time on the signature. */
export const verifyPlayerLinkToken = (secret: string, token: string) => verify(secret, token, "player-link");

/**
 * Stands in for the nonce wherever a version is needed (confirm tokens,
 * previews), so the nonce itself doesn't travel further than it must.
 */
export function linkVersion(nonce: string | null): string {
  return nonce ? createHash("sha256").update(nonce).digest("base64url").slice(0, 12) : "none";
}

export function playerLinkSecret(explicit?: string): string {
  const secret = explicit ?? process.env.PLAYER_LINK_SECRET;
  if (!secret || secret.length < 32) throw new Error("PLAYER_LINK_SECRET is not set or too short (see .env.example)");
  return secret;
}

export const playerLinkPath = (token: string) => `/p/${token}`;

/** Absolute when the app's public URL is known (BETTER_AUTH_URL), else a path. */
export function playerLinkUrl(secret: string, nonce: string): string {
  const origin = (process.env.BETTER_AUTH_URL ?? "").replace(/\/+$/, "");
  return `${origin}${playerLinkPath(playerLinkToken(secret, nonce))}`;
}

export type PlayerLinkPerson = typeof s.people.$inferSelect;

/** The active person a link belongs to, or null (bad signature, revoked, rotated or archived). */
export async function resolvePlayerLink(
  db: Queryable,
  secret: string,
  token: string,
): Promise<PlayerLinkPerson | null> {
  const nonce = verifyPlayerLinkToken(secret, token);
  if (!nonce) return null;
  const [p] = await db
    .select()
    .from(s.people)
    .where(and(eq(s.people.playerToken, nonce), isNull(s.people.archivedAt)));
  return p ?? null;
}

// ── Calendar feeds (ADR 0011 addendum) ───────────────────────────────────
// A read-only subscribe URL for one person's games, separate from the player
// link: calendar apps keep and resend URLs, so this one can't RSVP. Same
// scheme (`people.calendar_token` holds the nonce), its own signature.

export const calendarFeedToken = (secret: string, nonce: string) => sign(secret, nonce, "calendar-feed");
export const calendarFeedPath = (token: string) => `/cal/${token}/games.ics`;

export function calendarFeedUrl(secret: string, nonce: string): string {
  const origin = (process.env.BETTER_AUTH_URL ?? "").replace(/\/+$/, "");
  return `${origin}${calendarFeedPath(calendarFeedToken(secret, nonce))}`;
}

/** The active person a feed belongs to, or null (bad signature, reset, or archived). */
export async function resolveCalendarFeed(
  db: Queryable,
  secret: string,
  token: string,
): Promise<PlayerLinkPerson | null> {
  const nonce = verify(secret, token, "calendar-feed");
  if (!nonce) return null;
  const [p] = await db
    .select()
    .from(s.people)
    .where(and(eq(s.people.calendarToken, nonce), isNull(s.people.archivedAt)));
  return p ?? null;
}

// One feed for an account (ADR 0017, Part B): every crew it plays in, crews joined later too.
// `profiles.calendar_token` holds the nonce; its own signature, so it can't pass as a person's feed.

export const accountCalendarToken = (secret: string, nonce: string) => sign(secret, nonce, "account-calendar");

export function accountCalendarUrl(secret: string, nonce: string): string {
  const origin = (process.env.BETTER_AUTH_URL ?? "").replace(/\/+$/, "");
  return `${origin}${calendarFeedPath(accountCalendarToken(secret, nonce))}`;
}

/** The account a feed belongs to, or null (bad signature or reset). */
export async function resolveAccountCalendarFeed(db: Queryable, secret: string, token: string): Promise<string | null> {
  const nonce = verify(secret, token, "account-calendar");
  if (!nonce) return null;
  const [row] = await db
    .select({ userId: s.profiles.userId })
    .from(s.profiles)
    .where(eq(s.profiles.calendarToken, nonce));
  return row?.userId ?? null;
}

// ── Shared RSVP links (ADR 0013, 0014, 0018) ─────────────────────────────
// One link per event or series, and one for the whole crew, for the group
// chat: whoever opens it picks their name. Same scheme (`events`, `series`
// and `crews.rsvp_link_token` hold the nonce), a signature per kind, so none
// can pass as another or as a player link. Always on (ADR 0018): a row with
// no nonce yet gets one the first time its link is asked for
// (`ensureRsvpLinkNonce`). The URL carries a readable name before the token
// (`/r/coed-6s-winter/<token>`); only the token counts.

export type RsvpLinkKind = "event" | "series" | "crew";

const PURPOSE: Record<RsvpLinkKind, Purpose> = { event: "event-rsvp", series: "series-rsvp", crew: "crew-rsvp" };

export const rsvpLinkToken = (secret: string, kind: RsvpLinkKind, nonce: string) => sign(secret, nonce, PURPOSE[kind]);
/** `/r/<slug>/<token>`, or the original `/r/<token>` without a slug (links pasted before ADR 0018 keep working). */
export const rsvpLinkPath = (token: string, slug?: string | null) => (slug ? `/r/${slug}/${token}` : `/r/${token}`);

export function rsvpLinkUrl(secret: string, kind: RsvpLinkKind, nonce: string, slug?: string | null): string {
  const origin = (process.env.BETTER_AUTH_URL ?? "").replace(/\/+$/, "");
  return `${origin}${rsvpLinkPath(rsvpLinkToken(secret, kind, nonce), slug)}`;
}

/**
 * The link's nonce, made now if the event, series or crew has none yet (links are always on, ADR 0018). Sets it
 * only where it's still empty, so two pages asking at once end up with the same link.
 */
export async function ensureRsvpLinkNonce(
  db: Queryable,
  crewId: string,
  kind: RsvpLinkKind,
  id: string,
  current: string | null,
): Promise<string> {
  if (current) return current;
  const nonce = newLinkNonce();
  if (kind === "crew") {
    await db
      .update(s.crews)
      .set({ rsvpLinkToken: nonce })
      .where(and(eq(s.crews.id, crewId), isNull(s.crews.rsvpLinkToken)));
    const [row] = await db.select({ n: s.crews.rsvpLinkToken }).from(s.crews).where(eq(s.crews.id, crewId));
    return row?.n ?? nonce;
  }
  const table = kind === "event" ? s.events : s.series;
  await db
    .update(table)
    .set({ rsvpLinkToken: nonce })
    .where(and(eq(table.id, id), eq(table.crewId, crewId), isNull(table.rsvpLinkToken)));
  const [row] = await db
    .select({ n: table.rsvpLinkToken })
    .from(table)
    .where(and(eq(table.id, id), eq(table.crewId, crewId)));
  return row?.n ?? nonce;
}

export interface RsvpLinkTarget {
  kind: RsvpLinkKind;
  crewId: string;
  /** The event, series or crew id. */
  id: string;
  title: string;
  /** The link's current nonce (devices that turned notifications on through it keep it; ADR 0016). */
  nonce: string;
}

/**
 * The event, series or crew a shared link opens, or null (bad signature,
 * replaced, turned off, or an archived series). A cancelled event still
 * resolves: its page says so.
 */
export async function resolveRsvpLink(db: Queryable, secret: string, token: string): Promise<RsvpLinkTarget | null> {
  const eventNonce = verify(secret, token, "event-rsvp");
  if (eventNonce) {
    const [ev] = await db.select().from(s.events).where(eq(s.events.rsvpLinkToken, eventNonce));
    return ev ? { kind: "event", crewId: ev.crewId, id: ev.id, title: ev.title, nonce: eventNonce } : null;
  }
  const seriesNonce = verify(secret, token, "series-rsvp");
  if (seriesNonce) {
    const [row] = await db
      .select()
      .from(s.series)
      .where(and(eq(s.series.rsvpLinkToken, seriesNonce), isNull(s.series.archivedAt)));
    return row ? { kind: "series", crewId: row.crewId, id: row.id, title: row.name, nonce: seriesNonce } : null;
  }
  const crewNonce = verify(secret, token, "crew-rsvp");
  if (!crewNonce) return null;
  const [crew] = await db.select().from(s.crews).where(eq(s.crews.rsvpLinkToken, crewNonce));
  return crew ? { kind: "crew", crewId: crew.id, id: crew.id, title: crew.name, nonce: crewNonce } : null;
}

/**
 * The crew's own shared link path: where an app installed from any of the crew's links starts, so it shows all
 * of a person's games (ADR 0016 addendum 2026-12-08). Always there (ADR 0018); null only for a crew that's gone.
 */
export async function crewRsvpLinkPath(db: Queryable, secret: string, crewId: string): Promise<string | null> {
  const [crew] = await db
    .select({ nonce: s.crews.rsvpLinkToken, name: s.crews.name })
    .from(s.crews)
    .where(eq(s.crews.id, crewId));
  if (!crew) return null;
  const nonce = await ensureRsvpLinkNonce(db, crewId, "crew", crewId, crew.nonce);
  return rsvpLinkPath(rsvpLinkToken(secret, "crew", nonce), crewLinkSlug(crew.name));
}

// ── Remembered picks on shared links (ADR 0014) ───────────────────────────
// Who someone picked, per crew, in one cookie for every /r link: open any of
// a crew's links and it says "Answering as Sam · Not Sam?". Signed, so it
// can't be edited into another crew's or person's ids. A convenience, not a
// credential: the links are an honor system and commands re-check the person.

/** Crews remembered at most; the oldest pick goes first. */
export const MAX_PICKS = 8;
const PICKS_RE = /^([A-Za-z0-9_-]{1,2000})\.([A-Za-z0-9_-]{22})$/;

export type Picks = Record<string, string>;

export function encodePicks(secret: string, picks: Picks): string {
  const body = Buffer.from(JSON.stringify(picks)).toString("base64url");
  return `${body}.${signature(secret, body, "rsvp-picks").toString("base64url")}`;
}

/** The picks in a cookie value, or {} if it's missing, malformed or not signed by us. */
export function decodePicks(secret: string, value: string | undefined): Picks {
  const m = value ? PICKS_RE.exec(value) : null;
  const body = m?.[1];
  const sig = m?.[2];
  if (!body || !sig) return {};
  const given = Buffer.from(sig, "base64url");
  const want = signature(secret, body, "rsvp-picks");
  if (given.length !== want.length || !timingSafeEqual(given, want)) return {};
  try {
    const parsed: unknown = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return Object.fromEntries(Object.entries(parsed).filter((e): e is [string, string] => typeof e[1] === "string"));
  } catch {
    return {};
  }
}

/** Remember `personId` for `crewId`, most recent last, keeping at most MAX_PICKS crews. */
export function withPick(picks: Picks, crewId: string, personId: string): Picks {
  const rest = Object.entries(picks).filter(([c]) => c !== crewId);
  return Object.fromEntries([...rest, [crewId, personId]].slice(-MAX_PICKS));
}
