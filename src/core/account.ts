/**
 * Account-level actions that sit outside any one crew: starting a crew and
 * listing the crews a user organizes. Crew-scoped work goes through commands.
 */
import { asc, eq } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "@/db/client";
import * as s from "@/db/schema";

export const isTimeZone = (tz: string) => {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
};

export const newCrewInput = z.object({
  name: z.string().trim().min(1, "Give your crew a name").max(80),
  timezone: z.string().refine(isTimeZone, "Pick a valid time zone"),
});

export interface Membership {
  crewId: string;
  name: string;
  timezone: string;
  /** ISO 4217, e.g. "USD". */
  currency: string;
  role: "owner" | "organizer";
}

export async function createCrew(db: Db, userId: string, input: z.input<typeof newCrewInput>): Promise<Membership> {
  const { name, timezone } = newCrewInput.parse(input);
  return db.transaction(async (tx) => {
    const [crew] = await tx.insert(s.crews).values({ name, timezone }).returning();
    if (!crew) throw new Error("insert returned no row");
    await tx.insert(s.crewMembers).values({ crewId: crew.id, userId, role: "owner" });
    return { crewId: crew.id, name: crew.name, timezone: crew.timezone, currency: crew.currency, role: "owner" };
  });
}

export async function listMemberships(db: Db, userId: string): Promise<Membership[]> {
  const rows = await db
    .select({
      crewId: s.crews.id,
      name: s.crews.name,
      timezone: s.crews.timezone,
      currency: s.crews.currency,
      role: s.crewMembers.role,
    })
    .from(s.crewMembers)
    .innerJoin(s.crews, eq(s.crews.id, s.crewMembers.crewId))
    .where(eq(s.crewMembers.userId, userId))
    .orderBy(asc(s.crews.name));
  return rows;
}
