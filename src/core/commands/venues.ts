/** Venues: where events happen. */
import { and, asc, eq } from "drizzle-orm";
import { z } from "zod";
import * as s from "@/db/schema";
import { CommandError, defineRead, defineWrite } from "./core";
import { bumpRowVersion, resolveVenue } from "./resolve";
import { expectedVersion, optText, url } from "./schemas";

export interface VenueView {
  id: string;
  name: string;
  address: string | null;
  mapUrl: string | null;
  notes: string | null;
  /** Pass back as expectedVersion to update_venue. */
  version: number;
}

const view = (v: typeof s.venues.$inferSelect): VenueView => ({
  id: v.id,
  name: v.name,
  address: v.address,
  mapUrl: v.mapUrl,
  notes: v.notes,
  version: v.version,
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

type VenueRow = typeof s.venues.$inferSelect;
type Editable = "name" | "address" | "mapUrl" | "notes";
type VenuePatch = Partial<Pick<VenueRow, Editable>>;
const FIELD_LABELS: Record<Editable, string> = {
  name: "name",
  address: "address",
  mapUrl: "map link",
  notes: "court notes",
};
const labels = (keys: string[]) => keys.map((k) => FIELD_LABELS[k as Editable] ?? k).join(", ");
const same = (a: unknown, b: unknown) => (a ?? null) === (b ?? null);
const reread = (v: VenueRow) => ({ label: v.name, reread: "list_venues" });

export const updateVenue = defineWrite({
  name: "update_venue",
  title: "Edit a venue",
  description:
    "Rename a venue or change its address, map link or court notes. Every event at the venue, past and upcoming, shows the change. Null or empty clears a field. Pass expectedVersion (from list_venues) to fail with `conflict` if someone edited it since.",
  scope: "schedule",
  idempotent: true,
  destructive: false,
  input: z.object({
    venue: z.string().min(1).describe("Venue id or name"),
    name: z.string().trim().min(1).max(80).optional(),
    address: optText(200),
    mapUrl: z
      .union([url, z.literal("")])
      .nullable()
      .optional(),
    notes: optText(1000).describe('Court notes, e.g. "court 3 is the bad one", parking'),
    expectedVersion: expectedVersion.describe("The venue's version you read; fails with `conflict` if it changed"),
  }),
  async run(ctx, { venue, expectedVersion: expected, ...input }) {
    const v = await resolveVenue(ctx.db, ctx.crewId, venue);
    if (expected !== undefined && expected !== v.version)
      await bumpRowVersion(ctx.db, s.venues, v, reread(v), expected);
    // "" clears, like null; forms send every field, so only what differs is a change.
    const patch: VenuePatch = Object.fromEntries(
      Object.entries(input)
        .filter(([, x]) => x !== undefined)
        .map(([k, x]) => [k, x === "" ? null : x]),
    );
    if (!Object.keys(patch).length)
      throw new CommandError("invalid_input", "Nothing to change. Pass at least one field.");
    const changes = Object.fromEntries(
      Object.entries(patch).filter(([k, x]) => !same(v[k as Editable], x)),
    ) as VenuePatch;
    const keys = Object.keys(changes) as Editable[];
    if (!keys.length) return { result: view(v), summary: `No changes to ${v.name}`, noop: true };
    if (changes.name) {
      const wanted = changes.name.toLocaleLowerCase();
      const others = await ctx.db.select().from(s.venues).where(eq(s.venues.crewId, ctx.crewId));
      const dup = others.find((o) => o.id !== v.id && o.name.toLocaleLowerCase() === wanted);
      if (dup) throw new CommandError("conflict", `${dup.name} already exists (${dup.id}).`, { existingId: dup.id });
    }
    const before = Object.fromEntries(keys.map((k) => [k, v[k]])) as VenuePatch;
    await bumpRowVersion(ctx.db, s.venues, v, reread(v), expected);
    const [updated] = await ctx.db.update(s.venues).set(changes).where(eq(s.venues.id, v.id)).returning();
    if (!updated) throw new Error("update returned no row");
    return {
      result: view(updated),
      summary: `Updated venue ${updated.name} (${labels(keys)})`,
      undo: { venueId: v.id, before, after: changes },
    };
  },
  async undo(ctx, data) {
    const patch = z.record(z.string(), z.string().nullable());
    const { venueId, before, after } = z.object({ venueId: z.string(), before: patch, after: patch }).parse(data);
    const v = await resolveVenue(ctx.db, ctx.crewId, venueId);
    const moved = Object.entries(after).filter(([k, x]) => !same(v[k as Editable], x));
    if (moved.length)
      throw new CommandError(
        "conflict",
        `${v.name} was edited again since (${labels(moved.map(([k]) => k))}). Edit it directly instead.`,
      );
    await bumpRowVersion(ctx.db, s.venues, v, reread(v));
    await ctx.db
      .update(s.venues)
      .set(before as VenuePatch)
      .where(and(eq(s.venues.id, v.id), eq(s.venues.crewId, ctx.crewId)));
    return { summary: `Restored ${v.name}'s previous details` };
  },
});
