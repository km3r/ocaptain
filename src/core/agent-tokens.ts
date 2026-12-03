/**
 * Personal access tokens for agents (DESIGN §11.2): for MCP clients set up
 * with a header instead of OAuth. A token acts for one organizer in one crew
 * with fixed scopes, and stops working the moment it's revoked or the
 * organizer leaves the crew. Only a SHA-256 of the token is stored.
 */
import { createHash, randomBytes } from "node:crypto";
import { and, desc, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "@/db/client";
import * as s from "@/db/schema";
import { SCOPES, type Scope } from "./commands/core";

export const TOKEN_PREFIX = "ocp_";

const hash = (token: string) => createHash("sha256").update(token).digest("hex");

export const newTokenInput = z.object({
  name: z.string().trim().min(1, "Give the token a name, like “Claude Code”.").max(60),
  scopes: z
    .array(z.enum(SCOPES))
    .min(1, "Pick at least one scope.")
    .transform((xs) => [...new Set<Scope>(["read", ...xs])]),
});

export interface AgentTokenView {
  id: string;
  name: string;
  hint: string;
  scopes: Scope[];
  createdAt: string;
  lastUsedAt: string | null;
}

const scopesOf = (xs: readonly string[]): Scope[] => SCOPES.filter((sc) => xs.includes(sc));

/** Create a token; the plain value is returned once and never stored. */
export async function createAgentToken(
  db: Db,
  owner: { crewId: string; userId: string },
  input: z.input<typeof newTokenInput>,
): Promise<{ token: string; view: AgentTokenView }> {
  const { name, scopes } = newTokenInput.parse(input);
  const token = TOKEN_PREFIX + randomBytes(32).toString("base64url");
  const [row] = await db
    .insert(s.agentTokens)
    .values({ ...owner, name, scopes, tokenHash: hash(token), hint: token.slice(0, TOKEN_PREFIX.length + 4) })
    .returning();
  if (!row) throw new Error("insert returned no row");
  return { token, view: toView(row) };
}

function toView(r: typeof s.agentTokens.$inferSelect): AgentTokenView {
  return {
    id: r.id,
    name: r.name,
    hint: `${r.hint}…`,
    scopes: scopesOf(r.scopes),
    createdAt: r.createdAt.toISOString(),
    lastUsedAt: r.lastUsedAt?.toISOString() ?? null,
  };
}

/** Active tokens an organizer made for a crew. */
export async function listAgentTokens(db: Db, crewId: string, userId: string): Promise<AgentTokenView[]> {
  const rows = await db
    .select()
    .from(s.agentTokens)
    .where(and(eq(s.agentTokens.crewId, crewId), eq(s.agentTokens.userId, userId), isNull(s.agentTokens.revokedAt)))
    .orderBy(desc(s.agentTokens.createdAt));
  return rows.map(toView);
}

/** Revoke one of your own tokens. Returns false if there was nothing to revoke. */
export async function revokeAgentToken(db: Db, owner: { crewId: string; userId: string }, id: string) {
  const r = await db
    .update(s.agentTokens)
    .set({ revokedAt: new Date() })
    .where(
      and(
        eq(s.agentTokens.id, id),
        eq(s.agentTokens.crewId, owner.crewId),
        eq(s.agentTokens.userId, owner.userId),
        isNull(s.agentTokens.revokedAt),
      ),
    )
    .returning({ id: s.agentTokens.id });
  return r.length > 0;
}

export interface TokenGrant {
  userId: string;
  crewId: string;
  scopes: Scope[];
  clientName: string;
}

/**
 * The grant behind a presented token, or null if it's unknown, revoked, or
 * its organizer is no longer in the crew. Records when it was last used.
 */
export async function resolveAgentToken(db: Db, token: string, now = new Date()): Promise<TokenGrant | null> {
  if (!token.startsWith(TOKEN_PREFIX)) return null;
  const [row] = await db
    .select({ t: s.agentTokens, member: s.crewMembers.userId })
    .from(s.agentTokens)
    .leftJoin(
      s.crewMembers,
      and(eq(s.crewMembers.crewId, s.agentTokens.crewId), eq(s.crewMembers.userId, s.agentTokens.userId)),
    )
    .where(and(eq(s.agentTokens.tokenHash, hash(token)), isNull(s.agentTokens.revokedAt)));
  if (!row || !row.member) return null;
  const t = row.t;
  // Write at most once a minute per token.
  if (!t.lastUsedAt || now.getTime() - t.lastUsedAt.getTime() > 60_000)
    await db.update(s.agentTokens).set({ lastUsedAt: now }).where(eq(s.agentTokens.id, t.id));
  return { userId: t.userId, crewId: t.crewId, scopes: scopesOf(t.scopes), clientName: t.name };
}
