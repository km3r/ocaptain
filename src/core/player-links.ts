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
import * as s from "@/db/schema";
import type { Queryable } from "./commands/core";

const SIG_BYTES = 16;
const TOKEN_RE = /^([A-Za-z0-9_-]{16,64})\.([A-Za-z0-9_-]{22})$/;

/** 128 random bits, URL-safe. */
export function newLinkNonce(): string {
  return randomBytes(16).toString("base64url");
}

function signature(secret: string, nonce: string): Buffer {
  return createHmac("sha256", secret).update(`ocaptain/player-link/v1:${nonce}`).digest().subarray(0, SIG_BYTES);
}

export function playerLinkToken(secret: string, nonce: string): string {
  return `${nonce}.${signature(secret, nonce).toString("base64url")}`;
}

/** The nonce inside a correctly signed token, else null. Constant-time on the signature. */
export function verifyPlayerLinkToken(secret: string, token: string): string | null {
  const m = TOKEN_RE.exec(token);
  const nonce = m?.[1];
  const sig = m?.[2];
  if (!nonce || !sig) return null;
  const given = Buffer.from(sig, "base64url");
  const want = signature(secret, nonce);
  return given.length === want.length && timingSafeEqual(given, want) ? nonce : null;
}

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
