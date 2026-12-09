/**
 * Who is calling /mcp (DESIGN §11.2, ADR 0006). Two kinds of bearer token:
 *
 * - `ocp_…` personal access tokens (src/core/agent-tokens.ts);
 * - OAuth access tokens (JWTs) issued by the @better-auth/mcp plugin, carrying
 *   `sub` (organizer), `azp` (client), `scope` and our `crew_id` claim.
 *
 * Both resolve to a `Grant`. For OAuth, the signature, issuer, audience and
 * expiry are checked by `requireMcpAuth`; we then re-check that the organizer
 * is still in the crew and the consent still exists, so revoking in Settings
 * stops an agent at once rather than when its token expires.
 */
import "server-only";
import { requireMcpAuth } from "@better-auth/mcp";
import type { AuthInfo } from "@modelcontextprotocol/server";
import { and, eq } from "drizzle-orm";
import { resolveAgentToken, TOKEN_PREFIX } from "@/core/agent-tokens";
import { invalidTokenResponse } from "@/core/mcp/challenge";
import { SCOPES, type CommandContext, type Scope } from "@/core/commands";
import { db } from "@/db/client";
import * as s from "@/db/schema";
import { auth, BASE_URL, MCP_RESOURCE } from "./auth";

export interface Grant {
  userId: string;
  crewId: string;
  scopes: Scope[];
  clientName: string;
  via: "token" | "oauth";
}

export const RESOURCE_METADATA_URL = new URL(
  `/.well-known/oauth-protected-resource${new URL(MCP_RESOURCE).pathname}`,
  BASE_URL,
).href;

export const invalidToken = (description: string) => invalidTokenResponse(description, RESOURCE_METADATA_URL);

const scopesFrom = (raw: unknown): Scope[] => {
  const granted = typeof raw === "string" ? raw.split(" ") : Array.isArray(raw) ? raw.map(String) : [];
  return SCOPES.filter((sc) => granted.includes(sc));
};

async function isMember(userId: string, crewId: string) {
  const [m] = await db()
    .select({ u: s.crewMembers.userId })
    .from(s.crewMembers)
    .where(and(eq(s.crewMembers.userId, userId), eq(s.crewMembers.crewId, crewId)));
  return Boolean(m);
}

/** Authenticate a request, then hand the grant to `handler`; otherwise answer with a challenge. */
export async function withGrant(request: Request, handler: (grant: Grant) => Promise<Response>): Promise<Response> {
  const header = request.headers.get("authorization") ?? "";
  const bearer = /^Bearer\s+(.+)$/i.exec(header)?.[1]?.trim();

  if (bearer?.startsWith(TOKEN_PREFIX)) {
    const g = await resolveAgentToken(db(), bearer);
    if (!g)
      return invalidToken(
        "This token was revoked or isn't valid. Make a new one in ocaptain → Settings → Advanced → Agents.",
      );
    return handler({ ...g, via: "token" });
  }

  return requireMcpAuth(
    auth,
    async (_req, claims) => {
      const userId = typeof claims.sub === "string" ? claims.sub : "";
      const clientId = typeof claims.azp === "string" ? claims.azp : "";
      const crewId = typeof claims.crew_id === "string" ? claims.crew_id : "";
      if (!userId || !clientId || !crewId) return invalidToken("Token is missing its crew. Connect again.");
      const [consent] = await db()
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
      if (!consent || !(await isMember(userId, crewId)))
        return invalidToken("Access was removed in ocaptain. Connect again to continue.");
      return handler({
        userId,
        crewId,
        scopes: scopesFrom(claims.scope),
        clientName: consent.clientName?.trim() || "Agent",
        via: "oauth",
      });
    },
    { resource: MCP_RESOURCE },
  )(request);
}

/** The grant travels to the per-request MCP server inside AuthInfo.extra. */
export function toAuthInfo(grant: Grant, token: string): AuthInfo {
  return { token, clientId: grant.clientName, scopes: grant.scopes, extra: { grant } };
}

export function contextFrom(info: AuthInfo | undefined): CommandContext {
  const grant = info?.extra?.grant as Grant | undefined;
  if (!grant) throw new Error("MCP request reached the server without a grant");
  return {
    db: db(),
    crewId: grant.crewId,
    actor: { kind: "agent", userId: grant.userId, clientName: grant.clientName },
    scopes: new Set(grant.scopes),
  };
}
