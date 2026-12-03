/** Venues: where events happen. */
import { asc, eq } from "drizzle-orm";
import { z } from "zod";
import * as s from "@/db/schema";
import { CommandError, defineRead, defineWrite } from "./core";
import { optText, url } from "./schemas";

export interface VenueView {
  id: string;
  name: string;
  address: string | null;
  mapUrl: string | null;
  notes: string | null;
}

const view = (v: typeof s.venues.$inferSelect): VenueView => ({
  id: v.id,
  name: v.name,
  address: v.address,
  mapUrl: v.mapUrl,
  notes: v.notes,
});

export const listVenues = defineRead({
  name: "list_venues",
  title: "List venues",
  description: "The crew's venues with address, map link and court notes.",
  scope: "read",
  input: z.object({}),
  async run(ctx): Promise<VenueView[]> {
    const rows = await ctx.db
      .select()
      .from(s.venues)
      .where(eq(s.venues.crewId, ctx.crewId))
      .orderBy(asc(s.venues.name));
    return rows.map(view);
  },
});

export const createVenue = defineWrite({
  name: "create_venue",
  title: "Add a venue",
  description: "Add a venue. Fails if one with the same name exists.",
  scope: "schedule",
  idempotent: false,
  destructive: false,
  input: z.object({
    name: z.string().trim().min(1).max(80),
    address: optText(200),
    mapUrl: url.nullable().optional(),
    notes: optText(1000).describe('Court notes, e.g. "court 3 is the bad one", parking'),
  }),
  async run(ctx, input) {
    const all = await ctx.db.select().from(s.venues).where(eq(s.venues.crewId, ctx.crewId));
    const dup = all.find((v) => v.name.toLocaleLowerCase() === input.name.toLocaleLowerCase());
    if (dup) throw new CommandError("conflict", `${dup.name} already exists (${dup.id}).`, { existingId: dup.id });
    const [v] = await ctx.db
      .insert(s.venues)
      .values({ ...input, crewId: ctx.crewId })
      .returning();
    if (!v) throw new Error("insert returned no row");
    return { result: view(v), summary: `Added venue ${v.name}` };
  },
});
