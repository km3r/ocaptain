/**
 * Housekeeping (M5), run daily by /api/maintenance (Vercel Cron, or any
 * scheduler with CRON_SECRET) or by hand with `npm run db:prune`.
 *
 * - OAuth clients that registered themselves (open dynamic registration,
 *   ADR 0007) but were never approved by anyone, after 7 days.
 * - Expired organizer sessions and verification rows (reset links).
 * - Push notifications sent or dropped more than a week ago (ADR 0016).
 * - Sample crews past their time (ADR 0019), with everything in them.
 * - Dismissed reminders a month after their game (ADR 0021).
 * Rate-limit rows prune themselves.
 *
 * It also checks cross-crew integrity (src/core/integrity.ts) and reports anything it finds.
 */
import { and, inArray, lt, notInArray } from "drizzle-orm";
import * as s from "@/db/schema";
import type { Queryable } from "./commands/core";
import { crossCrewRows, type CrossCrewFinding } from "./integrity";
import { prunePushDeliveries } from "./push";
import { pruneSamples } from "./sample";

export const STALE_CLIENT_MS = 7 * 24 * 3600_000;
/** A dismissed reminder only matters around its game; keep it a month past the start. */
export const DISMISSAL_KEEP_MS = 30 * 24 * 3600_000;

export interface PruneReport {
  oauthClients: number;
  sessions: number;
  verifications: number;
  /** Push notifications older than a week (ADR 0016). */
  pushDeliveries: number;
  /** Sample crews whose 14 days are up (ADR 0019). */
  sampleCrews: number;
  /** Dismissed reminders for games a month gone (ADR 0021). */
  dismissals: number;
}

export async function pruneStale(db: Queryable, now = new Date()): Promise<PruneReport> {
  const used = db.select({ id: s.oauthConsent.clientId }).from(s.oauthConsent);
  const refreshed = db.select({ id: s.oauthRefreshToken.clientId }).from(s.oauthRefreshToken);
  const stale = await db
    .select({ clientId: s.oauthClient.clientId })
    .from(s.oauthClient)
    .where(
      and(
        lt(s.oauthClient.createdAt, new Date(now.getTime() - STALE_CLIENT_MS)),
        notInArray(s.oauthClient.clientId, used),
        notInArray(s.oauthClient.clientId, refreshed),
      ),
    );
  const ids = stale.map((c) => c.clientId);
  if (ids.length) await db.delete(s.oauthClient).where(inArray(s.oauthClient.clientId, ids));
  const sessions = await db.delete(s.session).where(lt(s.session.expiresAt, now)).returning({ id: s.session.id });
  const verifications = await db
    .delete(s.verification)
    .where(lt(s.verification.expiresAt, now))
    .returning({ id: s.verification.id });
  const pushDeliveries = await prunePushDeliveries(db, now);
  const sampleCrews = await pruneSamples(db, now);
  const dismissals = await db
    .delete(s.attentionDismissals)
    .where(lt(s.attentionDismissals.eventStartsAt, new Date(now.getTime() - DISMISSAL_KEEP_MS)))
    .returning({ id: s.attentionDismissals.eventId });
  return {
    oauthClients: ids.length,
    sessions: sessions.length,
    verifications: verifications.length,
    pushDeliveries,
    sampleCrews,
    dismissals: dismissals.length,
  };
}

export interface HousekeepingReport extends PruneReport {
  /** Rows whose parents sit in different crews; [] when everything holds. Should always be empty. */
  crossCrew: CrossCrewFinding[];
}

/** What /api/maintenance and `npm run db:prune` run: prune, then check cross-crew integrity. */
export async function housekeeping(db: Queryable, now = new Date()): Promise<HousekeepingReport> {
  const pruned = await pruneStale(db, now);
  return { ...pruned, crossCrew: await crossCrewRows(db) };
}
