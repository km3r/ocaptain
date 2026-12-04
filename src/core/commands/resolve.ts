/**
 * Resolve the references agents and forms pass in: ids, or unambiguous names
 * (DESIGN §11.3). Ambiguity is an error that lists the candidates, so the
 * caller can ask the user which one they meant.
 */
import { and, eq } from "drizzle-orm";
import * as s from "@/db/schema";
import { CommandError, notFound, type Queryable } from "./core";

export type PersonRow = typeof s.people.$inferSelect;
export type EventRow = typeof s.events.$inferSelect;

const norm = (x: string) => x.trim().toLocaleLowerCase().replace(/\s+/g, " ");

export interface Unresolved {
  ref: string;
  problem: "not_found" | "ambiguous";
  candidates?: { id: string; name: string }[];
}

/**
 * Match order: id → exact name → exact nickname → unique first-word or
 * prefix match. Archived people match by id only.
 */
export function matchPerson(people: readonly PersonRow[], ref: string): PersonRow | Unresolved {
  const byId = people.find((p) => p.id === ref);
  if (byId) return byId;
  const q = norm(ref);
  const active = people.filter((p) => !p.archivedAt);
  const tiers: ((p: PersonRow) => boolean)[] = [
    (p) => norm(p.name) === q,
    (p) => p.nickname !== null && norm(p.nickname) === q,
    (p) => norm(p.name).split(" ")[0] === q,
    (p) => q.length >= 2 && (norm(p.name).startsWith(q) || (p.nickname !== null && norm(p.nickname).startsWith(q))),
  ];
  for (const tier of tiers) {
    const hits = active.filter(tier);
    if (hits.length === 1 && hits[0]) return hits[0];
    if (hits.length > 1)
      return { ref, problem: "ambiguous", candidates: hits.map((p) => ({ id: p.id, name: p.name })) };
  }
  return { ref, problem: "not_found" };
}

export const isUnresolved = (x: PersonRow | Unresolved): x is Unresolved => "problem" in x;

export function unresolvedError(problems: readonly Unresolved[]): CommandError {
  const parts = problems.map((p) =>
    p.problem === "ambiguous"
      ? `"${p.ref}" could be ${p.candidates?.map((c) => c.name).join(" or ")}`
      : `"${p.ref}" isn't in this crew`,
  );
  const anyAmbiguous = problems.some((p) => p.problem === "ambiguous");
  return new CommandError(
    anyAmbiguous ? "ambiguous" : "not_found",
    `${parts.join("; ")}. Nothing was saved.`,
    { unresolved: problems },
    `Pass the person's id (candidates are in details), or use list_people to check names${
      anyAmbiguous ? "" : "; create_person adds someone new"
    }.`,
  );
}

export async function crewPeople(db: Queryable, crewId: string): Promise<PersonRow[]> {
  return db.select().from(s.people).where(eq(s.people.crewId, crewId));
}

export async function resolvePeople(db: Queryable, crewId: string, refs: readonly string[]): Promise<PersonRow[]> {
  const people = await crewPeople(db, crewId);
  const out: PersonRow[] = [];
  const problems: Unresolved[] = [];
  for (const ref of refs) {
    const m = matchPerson(people, ref);
    if (isUnresolved(m)) problems.push(m);
    else out.push(m);
  }
  if (problems.length) throw unresolvedError(problems);
  return out;
}

export async function resolvePerson(db: Queryable, crewId: string, ref: string): Promise<PersonRow> {
  const [p] = await resolvePeople(db, crewId, [ref]);
  if (!p) throw notFound(`Person "${ref}"`);
  return p;
}

export async function loadEvent(db: Queryable, crewId: string, eventId: string): Promise<EventRow> {
  const ev = await db.query.events.findFirst({ where: and(eq(s.events.id, eventId), eq(s.events.crewId, crewId)) });
  if (!ev) throw notFound("Event", "Use list_events to find event ids.");
  return ev;
}

export async function loadSeries(db: Queryable, crewId: string, seriesId: string) {
  const row = await db.query.series.findFirst({ where: and(eq(s.series.id, seriesId), eq(s.series.crewId, crewId)) });
  if (!row) throw notFound("Series", "Use list_series to find series ids.");
  return row;
}

export async function resolveVenue(db: Queryable, crewId: string, ref: string) {
  const venues = await db.select().from(s.venues).where(eq(s.venues.crewId, crewId));
  const byId = venues.find((v) => v.id === ref);
  if (byId) return byId;
  const q = norm(ref);
  const hits = venues.filter((v) => norm(v.name) === q);
  const loose = hits.length ? hits : venues.filter((v) => norm(v.name).includes(q));
  if (loose.length === 1 && loose[0]) return loose[0];
  if (loose.length > 1)
    throw new CommandError(
      "ambiguous",
      `Venue "${ref}" could be ${loose.map((v) => v.name).join(" or ")}.`,
      { candidates: loose.map((v) => ({ id: v.id, name: v.name })) },
      "Pass the venue id (candidates are in details).",
    );
  throw notFound(`Venue "${ref}"`, "Use list_venues, or create_venue to add it.");
}

/**
 * Bump an event's version, enforcing `expectedVersion` when given.
 * Returns the new version. Every command that changes an event calls this.
 */
/**
 * Optimistic concurrency for people and series (as bumpEventVersion is for
 * events): check the version the caller read, then bump it in the same
 * guarded update. Two co-captains editing the same thing: the second gets a
 * conflict instead of silently overwriting the first.
 */
export async function bumpRowVersion(
  db: Queryable,
  table: typeof s.people | typeof s.series | typeof s.venues,
  row: { id: string; version: number },
  what: { label: string; reread: string },
  expectedVersion?: number,
): Promise<number> {
  if (expectedVersion !== undefined && expectedVersion !== row.version)
    throw new CommandError(
      "conflict",
      `${what.label} changed since you opened it. Reload and try again.`,
      { currentVersion: row.version },
      `Version is ${row.version}, you had ${expectedVersion}. Call ${what.reread} and retry.`,
    );
  const next = row.version + 1;
  const updated = await db
    .update(table)
    .set({ version: next })
    .where(and(eq(table.id, row.id), eq(table.version, row.version)))
    .returning({ v: table.version });
  if (!updated.length)
    throw new CommandError(
      "conflict",
      `${what.label} was changed by someone else just now. Reload and try again.`,
      undefined,
      `Call ${what.reread} and retry.`,
    );
  return next;
}

export async function bumpEventVersion(db: Queryable, ev: EventRow, expectedVersion?: number): Promise<number> {
  if (expectedVersion !== undefined && expectedVersion !== ev.version)
    throw new CommandError(
      "conflict",
      `${ev.title} changed since you opened it. Reload and try again.`,
      { currentVersion: ev.version },
      `Version is ${ev.version}, you had ${expectedVersion}. Call get_event and retry.`,
    );
  const next = ev.version + 1;
  const updated = await db
    .update(s.events)
    .set({ version: next })
    .where(and(eq(s.events.id, ev.id), eq(s.events.version, ev.version)))
    .returning({ v: s.events.version });
  if (!updated.length)
    throw new CommandError(
      "conflict",
      `${ev.title} was changed by someone else just now. Reload and try again.`,
      undefined,
      "Call get_event and retry.",
    );
  return next;
}
