/**
 * What an OAuth access token lets an agent do at /mcp (ADR 0007): the claims say who and
 * which crew, and the database says whether that still holds. `src/lib/mcp-auth.ts` reads
 * the token; this decides, so the refusals are unit-tested.
 */
import { and, eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import * as s from "@/db/schema";
import { SCOPES, type Scope } from "../commands/core";

export interface Grant {
  userId: string;
  crewId: string;
  scopes: Scope[];
  clientName: string;
  via: "token" | "oauth";
}

/** The scopes a token grants, known ones only, from a space-separated string or a list. */
export const scopesFrom = (raw: unknown): Scope[] => {
  const granted = typeof raw === "string" ? raw.split(" ") : Array.isArray(raw) ? raw.map(String) : [];
  return SCOPES.filter((sc) => granted.includes(sc));
};

export const MISSING_CREW = "Token is missing its crew. Connect again.";
export const ACCESS_REMOVED = "Access was removed in ocaptain. Connect again to continue.";

/**
 * The grant for verified OAuth claims, or why there is none: the token names no crew,
 * the consent was revoked (Settings → Advanced → Agents → Disconnect), or the account
 * isn't a captain of that crew anymore.
 */
export async function grantFromClaims(db: Db, claims: Record<string, unknown>): Promise<Grant | { refused: string }> {
  const userId = typeof claims.sub === "string" ? claims.sub : "";
  const clientId = typeof claims.azp === "string" ? claims.azp : "";
  const crewId = typeof claims.crew_id === "string" ? claims.crew_id : "";
  if (!userId || !clientId || !crewId) return { refused: MISSING_CREW };
  const [consent] = await db
    .select({ id: s.oauthConsent.id, clientName: s.oauthClient.name })
    .from(s.oauthConsent)
    .innerJoin(s.oauthClient, eq(s.oauthClient.clientId, s.oauthConsent.clientId))
    .where(
      and(
        eq(s.oauthConsent.clientId, clientId),
        eq(s.oauthConsent.userId, userId),
        eq(s.oauthConsent.referenceId, crewId),
      ),
    );
  if (!consent) return { refused: ACCESS_REMOVED };
  const [member] = await db
    .select({ u: s.crewMembers.userId })
    .from(s.crewMembers)
    .where(and(eq(s.crewMembers.userId, userId), eq(s.crewMembers.crewId, crewId)));
  if (!member) return { refused: ACCESS_REMOVED };
  return {
    userId,
    crewId,
    scopes: scopesFrom(claims.scope),
    clientName: consent.clientName?.trim() || "Agent",
    via: "oauth",
  };
}
