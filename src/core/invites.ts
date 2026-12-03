/**
 * Co-captain invite links (ADR 0011): `/join/<token>`, one use, 7 days.
 * Only a SHA-256 of the token is stored, so a database read can't produce a
 * working link; the organizer sees it once, when it's made.
 */
import { createHash, randomBytes } from "node:crypto";

export const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
/** Open invites a crew may have at once; revoke one to make another. */
export const MAX_OPEN_INVITES = 5;

const TOKEN = /^[A-Za-z0-9_-]{32}$/;

export const newInviteToken = () => randomBytes(24).toString("base64url");
export const isInviteToken = (t: string) => TOKEN.test(t);
export const inviteHash = (t: string) => createHash("sha256").update(t).digest("base64url");
export const invitePath = (t: string) => `/join/${t}`;

export function inviteUrl(token: string): string {
  const origin = (process.env.BETTER_AUTH_URL ?? "").replace(/\/+$/, "");
  return `${origin}${invitePath(token)}`;
}

export type InviteStatus = "open" | "used" | "expired" | "revoked";

export function inviteStatus(
  i: { usedAt: Date | null; revokedAt: Date | null; expiresAt: Date },
  now: Date,
): InviteStatus {
  if (i.usedAt) return "used";
  if (i.revokedAt) return "revoked";
  if (i.expiresAt.getTime() <= now.getTime()) return "expired";
  return "open";
}
