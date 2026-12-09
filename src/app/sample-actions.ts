"use server";
/**
 * Sample crews (ADR 0019): making one from /welcome and deleting it from its banner. Account-level, like
 * starting a crew, so they call src/core/sample.ts rather than a command.
 */
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { isTimeZone, listMemberships } from "@/core/account";
import { deleteSample, startSample } from "@/core/sample";
import { db } from "@/db/client";
import { str, type FormState } from "@/lib/forms";
import { overLimit } from "@/lib/rate-limit";
import { rememberCrew, requireUser } from "@/lib/session";

/**
 * Make this account's sample crew (or open the one it has) and switch to it, like starting a crew does
 * (ADR 0012). Without JavaScript the browser's zone isn't known: UTC then.
 */
export async function startSampleAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const user = await requireUser();
  // Each sample is a crew's worth of rows, so it counts against the account's writes.
  const limited = await overLimit(["accountWrite", user.id]);
  if (limited) return { error: limited };
  const zone = str(fd, "timezone");
  const { crewId } = await startSample(db(), user.id, zone && isTimeZone(zone) ? zone : "UTC");
  await rememberCrew(crewId);
  revalidatePath("/", "layout");
  redirect("/");
}

/** Delete the sample from its banner. Back to the account's other crews, or to /welcome if it has none. */
export async function deleteSampleAction(fd: FormData): Promise<void> {
  const user = await requireUser();
  const crewId = str(fd, "crewId") ?? "";
  await deleteSample(db(), user.id, crewId);
  revalidatePath("/", "layout");
  redirect((await listMemberships(db(), user.id)).length ? "/" : "/welcome");
}
