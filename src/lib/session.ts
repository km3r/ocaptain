/**
 * The data access layer for pages and server actions: who is signed in,
 * which crew they're working in, and the CommandContext to run commands with.
 * Every server action calls requireCrew() itself (Next docs: actions are
 * reachable by direct POST, so they must authorize on their own).
 */
import "server-only";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { listMemberships, type Membership } from "@/core/account";
import { ALL_SCOPES, type CommandContext } from "@/core/commands";
import { db } from "@/db/client";
import { auth } from "./auth";

export const CREW_COOKIE = "ocaptain_crew";

export interface SessionUser {
  id: string;
  name: string;
  email: string;
}

export const getSessionUser = cache(async (): Promise<SessionUser | null> => {
  const s = await auth.api.getSession({ headers: await headers() });
  return s ? { id: s.user.id, name: s.user.name, email: s.user.email } : null;
});

export async function requireUser(): Promise<SessionUser> {
  const user = await getSessionUser();
  if (!user) redirect("/sign-in");
  return user;
}

export interface CrewSession {
  user: SessionUser;
  crew: Membership;
  memberships: Membership[];
  ctx: CommandContext;
}

/** The signed-in organizer and their current crew; redirects to sign-in or crew setup. */
export const requireCrew = cache(async (): Promise<CrewSession> => {
  const user = await requireUser();
  const memberships = await listMemberships(db(), user.id);
  const chosen = (await cookies()).get(CREW_COOKIE)?.value;
  const crew = memberships.find((m) => m.crewId === chosen) ?? memberships[0];
  if (!crew) redirect("/welcome");
  return {
    user,
    crew,
    memberships,
    ctx: { db: db(), crewId: crew.crewId, actor: { kind: "user", userId: user.id }, scopes: ALL_SCOPES },
  };
});
