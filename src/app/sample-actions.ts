"use server";
/**
 * Sample crews (ADR 0019): making one from /welcome and deleting it from its banner. Account-level, like
 * starting a crew, so they call src/core/sample.ts rather than a command.
 */
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { listMemberships } from "@/core/account";
import { deleteSampleCrew, executeAccount, startSampleCrew } from "@/core/account-commands";
import { db } from "@/db/client";
import { str, type FormState } from "@/lib/forms";
import { failMessage } from "@/lib/run";
import { accountContext, rememberCrew, requireUser } from "@/lib/session";

/**
 * Make this account's sample crew (or open the one it has) and switch to it, like starting a crew does
 * (ADR 0012). Without JavaScript the browser's zone isn't known: UTC then.
 */
export async function startSampleAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const user = await requireUser();
  // Each sample is a crew's worth of rows, so it counts against the account's writes (the command's limit).
  const zone = str(fd, "timezone");
  const r = await executeAccount(accountContext(user), startSampleCrew, zone ? { timezone: zone } : {});
  if (!r.ok) return { error: failMessage(r) };
  await rememberCrew(r.result.crewId);
  revalidatePath("/", "layout");
  redirect("/");
}

/** Delete the sample from its banner. Back to the account's other crews, or to /welcome if it has none. */
export async function deleteSampleAction(fd: FormData): Promise<void> {
  const user = await requireUser();
  await executeAccount(accountContext(user), deleteSampleCrew, { crewId: str(fd, "crewId") ?? "" });
  revalidatePath("/", "layout");
  redirect((await listMemberships(db(), user.id)).length ? "/" : "/welcome");
}
