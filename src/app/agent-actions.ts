"use server";
/**
 * Server actions for connecting agents (DESIGN §11.2, ADR 0006): the OAuth
 * crew picker and consent screen, and personal access tokens. Grants are
 * per organizer and per crew; revoking takes effect on the agent's next call
 * because /mcp re-checks consent and tokens every time (src/lib/mcp-auth.ts).
 */
import { APIError } from "better-auth/api";
import { and, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { createAgentToken, revokeAgentToken } from "@/core/agent-tokens";
import { SCOPES, type Scope } from "@/core/commands";
import { db } from "@/db/client";
import * as s from "@/db/schema";
import { auth } from "@/lib/auth";
import { all, str, type FormState } from "@/lib/forms";
import { actingCrew, requireUser } from "@/lib/session";

const urlOf = (r: unknown) =>
  r && typeof r === "object" && "url" in r && typeof r.url === "string" ? r.url : undefined;

function oauthError(e: unknown): FormState {
  if (e instanceof APIError)
    return {
      error: `That didn't work (${String(e.body?.error_description ?? e.body?.message ?? e.message)}). Start connecting again from your agent.`,
    };
  throw e;
}

/** Step 1 of connecting an agent, for organizers with several crews: which crew it acts in. */
export async function pickAgentCrewAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const user = await requireUser();
  const crewId = str(fd, "crewId") ?? "";
  const [member] = await db()
    .select({ c: s.crewMembers.crewId })
    .from(s.crewMembers)
    .where(and(eq(s.crewMembers.crewId, crewId), eq(s.crewMembers.userId, user.id)));
  if (!member) return { error: "Pick one of your crews." };
  const h = await headers();
  const session = await auth.api.getSession({ headers: h });
  if (!session) redirect("/sign-in");
  await db().update(s.session).set({ agentCrewId: crewId }).where(eq(s.session.id, session.session.id));
  let next: string | undefined;
  try {
    next = urlOf(
      await auth.api.oauth2Continue({ body: { postLogin: true, oauth_query: str(fd, "oauth_query") }, headers: h }),
    );
  } catch (e) {
    return oauthError(e);
  }
  if (!next) return { error: "Couldn't continue. Start connecting again from your agent." };
  redirect(next);
}

/** Step 2: allow (with the scopes left ticked) or deny. */
export async function consentAction(_prev: FormState, fd: FormData): Promise<FormState> {
  await requireUser();
  const accept = str(fd, "decision") === "allow";
  if (accept) {
    // The grant goes to the crew the session holds (consentReferenceId in auth.ts). Picking a crew
    // in another tab since this screen loaded would grant that one instead of the one shown here.
    const session = await auth.api.getSession({ headers: await headers() });
    if (!session || session.session.agentCrewId !== str(fd, "crewId"))
      return {
        error: "You picked another crew in another tab since this opened. Start connecting again from your agent.",
      };
  }
  const ticked = SCOPES.filter((sc) => all(fd, "scopes").includes(sc));
  if (accept && !ticked.includes("read")) ticked.unshift("read");
  const requested = (str(fd, "requested") ?? "").split(" ");
  const scope = [...ticked, ...(requested.includes("offline_access") ? ["offline_access"] : [])].join(" ");
  let next: string | undefined;
  try {
    next = urlOf(
      await auth.api.oauth2Consent({
        body: { accept, scope: accept ? scope : undefined, oauth_query: str(fd, "oauth_query") },
        headers: await headers(),
      }),
    );
  } catch (e) {
    return oauthError(e);
  }
  if (!next) return { error: "Couldn't finish. Start connecting again from your agent." };
  redirect(next);
}

/** Remove an OAuth grant: the agent's next call is refused and it must connect again. */
export async function revokeAgentGrantAction(fd: FormData): Promise<void> {
  const session = await actingCrew(fd);
  if (!session) return;
  const { user, crew } = session;
  const clientId = str(fd, "clientId") ?? "";
  const mine = and(
    eq(s.oauthConsent.clientId, clientId),
    eq(s.oauthConsent.userId, user.id),
    eq(s.oauthConsent.referenceId, crew.crewId),
  );
  await db().transaction(async (tx) => {
    await tx.delete(s.oauthConsent).where(mine);
    // Refresh tokens for this crew too, so the client can't mint new access tokens.
    await tx
      .update(s.oauthRefreshToken)
      .set({ revoked: new Date() })
      .where(
        and(
          eq(s.oauthRefreshToken.clientId, clientId),
          eq(s.oauthRefreshToken.userId, user.id),
          eq(s.oauthRefreshToken.referenceId, crew.crewId),
        ),
      );
  });
  revalidatePath("/settings/agents");
}

export async function createAgentTokenAction(_prev: FormState, fd: FormData): Promise<FormState> {
  // The crew on the page: a token is a key to one crew, so never the one switched to in another tab.
  const session = await actingCrew(fd);
  if (!session) return { error: "You're not a captain of that crew anymore. Reload to see your crews." };
  const { user, crew } = session;
  const scopes = all(fd, "scopes").filter((x): x is Scope => (SCOPES as readonly string[]).includes(x));
  try {
    const { token, view } = await createAgentToken(
      db(),
      { crewId: crew.crewId, userId: user.id },
      { name: str(fd, "name") ?? "", scopes },
    );
    revalidatePath("/settings/agents");
    return { ok: `Created “${view.name}”. Copy it now: it won't be shown again.`, secret: token };
  } catch (e) {
    if (e instanceof z.ZodError) return { error: e.issues[0]?.message ?? "Check the form." };
    throw e;
  }
}

export async function revokeAgentTokenAction(fd: FormData): Promise<void> {
  const session = await actingCrew(fd);
  if (!session) return;
  const { user, crew } = session;
  await revokeAgentToken(db(), { crewId: crew.crewId, userId: user.id }, str(fd, "tokenId") ?? "");
  revalidatePath("/settings/agents");
}
