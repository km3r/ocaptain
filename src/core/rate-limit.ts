/**
 * Rate limits (M5) for what Better Auth's own limiter doesn't see: server
 * actions (sign-in, sign-up and password reset call auth.api directly, which
 * skips its HTTP-only limiter), player links and /mcp.
 *
 * Fixed windows in one table, one atomic upsert per hit, so it works across
 * serverless instances. Keys are SHA-256 hashes of rule + subject, so the
 * table never holds an email or an IP.
 */
import { createHash } from "node:crypto";
import { lt, sql } from "drizzle-orm";
import * as s from "@/db/schema";
import type { Queryable } from "./commands/core";

export interface RateRule {
  max: number;
  windowMs: number;
}

const MIN = 60_000;
export const RATE_RULES = {
  /** Per IP and per email: slows password guessing without locking anyone out for long. */
  signInIp: { max: 20, windowMs: 15 * MIN },
  signInEmail: { max: 8, windowMs: 15 * MIN },
  signUpIp: { max: 5, windowMs: 60 * MIN },
  resetIp: { max: 5, windowMs: 60 * MIN },
  resetEmail: { max: 3, windowMs: 60 * MIN },
  /** Setting a new password from a reset link: slows guessing reset tokens. */
  resetSubmitIp: { max: 10, windowMs: 15 * MIN },
  changePasswordUser: { max: 5, windowMs: 15 * MIN },
  /** Player links: page views and calendar fetches per IP, answers per person. */
  playerIp: { max: 120, windowMs: MIN },
  playerWrite: { max: 30, windowMs: MIN },
  /** Shared RSVP links (ADR 0013): page views per IP, answers per IP, names added per IP and per link. */
  linkIp: { max: 120, windowMs: MIN },
  linkWrite: { max: 30, windowMs: MIN },
  linkJoinIp: { max: 5, windowMs: 60 * MIN },
  linkJoin: { max: 30, windowMs: 24 * 60 * MIN },
  /** Co-captain invite links: page views per IP, join attempts per account. */
  joinIp: { max: 30, windowMs: MIN },
  joinUser: { max: 10, windowMs: 15 * MIN },
  /** Claiming a player link into an account, per account. */
  claimUser: { max: 10, windowMs: 15 * MIN },
  /** Account-level community writes (ADR 0017): profile saves, invite answers, hides, per account. */
  accountWrite: { max: 30, windowMs: 15 * MIN },
  /** Invites to people from outside a crew, per inviting account. */
  inviteUser: { max: 20, windowMs: 60 * MIN },
  /** Agents: generous; a polling agent makes a few calls every few hours. */
  mcpIp: { max: 600, windowMs: MIN },
} as const satisfies Record<string, RateRule>;
export type RateRuleName = keyof typeof RATE_RULES;

export interface RateResult {
  ok: boolean;
  /** Hits in the current window, this one included. */
  count: number;
  /** Seconds until the window resets (0 when ok). */
  retryAfter: number;
}

/** Rows older than this are deleted when a new window starts. */
const KEEP_MS = 24 * 60 * MIN;

export const windowStart = (now: number, windowMs: number) => Math.floor(now / windowMs) * windowMs;

export function rateKey(rule: RateRuleName, subject: string): string {
  return createHash("sha256").update(`${rule}\0${subject.trim().toLowerCase()}`).digest("base64url").slice(0, 32);
}

/** Count one hit against `rule` for `subject` (an IP, an email, a person id). */
export async function hit(db: Queryable, rule: RateRuleName, subject: string, now = new Date()): Promise<RateResult> {
  const { max, windowMs } = RATE_RULES[rule];
  const start = windowStart(now.getTime(), windowMs);
  const t = s.appRateLimits;
  const [row] = await db
    .insert(t)
    .values({ key: rateKey(rule, subject), windowStart: start, count: 1 })
    .onConflictDoUpdate({
      target: t.key,
      set: {
        count: sql`case when ${t.windowStart} = excluded.window_start then ${t.count} + 1 else 1 end`,
        windowStart: sql`excluded.window_start`,
      },
    })
    .returning({ count: t.count });
  const count = row?.count ?? 1;
  if (count === 1) await db.delete(t).where(lt(t.windowStart, now.getTime() - KEEP_MS));
  const ok = count <= max;
  return { ok, count, retryAfter: ok ? 0 : Math.ceil((start + windowMs - now.getTime()) / 1000) };
}

/** "Too many tries. Try again in 12 minutes." */
export function tooMany(retryAfter: number): string {
  const mins = Math.ceil(retryAfter / 60);
  return `Too many tries. Try again in ${mins <= 1 ? "a minute" : `${mins} minutes`}.`;
}
