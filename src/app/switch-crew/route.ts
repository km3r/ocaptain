/**
 * Switch to another of the account's crews, then go on to `next`. Pages about
 * one record send a captain here when the record is in another of their crews
 * (requireCrewAt), so a link from a co-captain, history or another tab opens
 * where the record lives. Only crews the account organizes; only same-site
 * paths. It changes nothing but which crew opens: every write still acts in
 * the crew its page showed (actingCrew).
 */
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { listMemberships } from "@/core/account";
import { db } from "@/db/client";
import { safeNext } from "@/lib/forms";
import { getSessionUser, rememberCrew } from "@/lib/session";

export async function GET(req: Request) {
  const url = new URL(req.url);
  const next = safeNext(url.searchParams.get("next"));
  const user = await getSessionUser();
  if (!user) redirect(`/sign-in?${new URLSearchParams({ next: url.pathname + url.search })}`);
  const to = url.searchParams.get("to");
  const memberships = await listMemberships(db(), user.id);
  if (to && memberships.some((m) => m.crewId === to)) {
    await rememberCrew(to);
    revalidatePath("/", "layout");
  }
  redirect(next);
}
