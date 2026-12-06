/** People: the crew's player pool (DESIGN §3). */
import { and, asc, desc, eq, gte, lte } from "drizzle-orm";
import { z } from "zod";
import { formatCents } from "@/domain/money";
import { formatWhen } from "@/domain/time";
import type { RsvpStatus } from "@/domain/types";
import * as s from "@/db/schema";
import { CommandError, defineRead, defineWrite, requireScope, type RunContext } from "./core";
import { moneyOwedBy } from "./money";
import { personView, type PersonView } from "./views";
import { bumpRowVersion, crewPeople, resolvePerson, type PersonRow } from "./resolve";
import { expectedVersion, optText, personRef, positions } from "./schemas";

/** Fields that need `admin` to set (contact details and the private coed category). */
const ADMIN_FIELDS = ["phone", "paymentHandle", "showPaymentHandle", "notes", "lineupCategory"] as const;

const personFields = {
  nickname: optText(60),
  positions: positions.optional(),
  phone: optText(40),
  paymentHandle: optText(120).describe('Free text, e.g. "Venmo @maya-sets"'),
  showPaymentHandle: z.boolean().optional().describe("Show the payment handle on player links"),
  notes: optText(1000),
  lineupCategory: optText(20).describe("Only for coed rule checks; never shown per person"),
};

function guardAdminFields(ctx: RunContext, input: Record<string, unknown>) {
  const touched = ADMIN_FIELDS.filter((f) => input[f] !== undefined);
  if (touched.length) requireScope(ctx, "admin", `Setting ${touched.join(", ")}`);
}

export const listPeople = defineRead({
  name: "list_people",
  title: "List people",
  description:
    "The crew's players with ranked positions. Archived people are hidden unless includeArchived. Contact details only with the admin scope.",
  scope: "read",
  input: z.object({
    includeArchived: z.boolean().default(false),
    query: z.string().trim().optional().describe("Filter by name or nickname (case-insensitive substring)"),
  }),
  async run(ctx, input): Promise<PersonView[]> {
    const rows = await ctx.db
      .select()
      .from(s.people)
      .where(eq(s.people.crewId, ctx.crewId))
      .orderBy(asc(s.people.name));
    const q = input.query?.toLocaleLowerCase();
    return rows
      .filter((p) => input.includeArchived || !p.archivedAt)
      .filter(
        (p) => !q || p.name.toLocaleLowerCase().includes(q) || (p.nickname?.toLocaleLowerCase().includes(q) ?? false),
      )
      .map((p) => personView(p, ctx));
  },
});

/** A person's recent games, newest first: what they answered (DESIGN §6 "history"). */
export interface PersonGame {
  eventId: string;
  title: string;
  /** Crew-local, e.g. "Sat 12/5 · 10:00 am". */
  when: string;
  status: RsvpStatus;
  cancelled: boolean;
  upcoming: boolean;
}

export type PersonDetail = PersonView & {
  /** Up to 8 games from the last 60 days and the next 14, newest first. */
  recentGames: PersonGame[];
  /** Finalised shares they haven't paid, from get_money_summary. */
  owes: {
    totalCents: number;
    total: string;
    charges: { chargeId: string; title: string; amount: string; owner: { kind: "event" | "series"; id: string } }[];
  };
};

const DAY = 86_400_000;

export const getPerson = defineRead({
  name: "get_person",
  title: "Get a person",
  description:
    "One person by id or name, with ranked positions, their recent and upcoming games (what they answered) and what they owe. Contact details only with the admin scope.",
  scope: "read",
  input: z.object({ person: personRef }),
  async run(ctx, input): Promise<PersonDetail> {
    const p = await resolvePerson(ctx.db, ctx.crewId, input.person);
    const rows = await ctx.db
      .select({ e: s.events, status: s.rsvps.status })
      .from(s.rsvps)
      .innerJoin(s.events, eq(s.events.id, s.rsvps.eventId))
      .where(
        and(
          eq(s.rsvps.personId, p.id),
          eq(s.events.crewId, ctx.crewId),
          gte(s.events.startsAt, new Date(ctx.now.getTime() - 60 * DAY)),
          lte(s.events.startsAt, new Date(ctx.now.getTime() + 14 * DAY)),
        ),
      )
      .orderBy(desc(s.events.startsAt))
      .limit(8);
    const recentGames = rows.map(({ e, status }) => ({
      eventId: e.id,
      title: e.title,
      when: formatWhen(e.startsAt, ctx.crew.timezone),
      status,
      cancelled: e.status === "cancelled",
      upcoming: e.startsAt.getTime() > ctx.now.getTime(),
    }));
    const mine = (await moneyOwedBy(ctx)).get(p.id);
    return {
      ...personView(p, ctx),
      recentGames,
      owes: mine ?? { totalCents: 0, total: formatCents(0, ctx.crew.currency), charges: [] },
    };
  },
});

export const createPerson = defineWrite({
  name: "create_person",
  title: "Add a person",
  description:
    "Add a player to the crew. Contact fields and lineupCategory need the admin scope. Fails if an active person already has this exact name.",
  scope: "schedule",
  idempotent: false,
  destructive: false,
  input: z.object({ name: z.string().trim().min(1).max(80), ...personFields }),
  async run(ctx, input) {
    guardAdminFields(ctx, input);
    const existing = (await crewPeople(ctx.db, ctx.crewId)).find(
      (p) => !p.archivedAt && p.name.toLocaleLowerCase() === input.name.toLocaleLowerCase(),
    );
    if (existing)
      throw new CommandError(
        "conflict",
        `${existing.name} is already in the crew. Edit them, or add a last initial to tell two people apart.`,
        { existingId: existing.id },
        `Use update_person with person "${existing.id}".`,
      );
    const [p] = await ctx.db
      .insert(s.people)
      .values({ ...input, positions: input.positions ?? [], crewId: ctx.crewId })
      .returning();
    if (!p) throw new Error("insert returned no row");
    return { result: personView(p, ctx), summary: `Added ${p.name}`, undo: { personId: p.id } };
  },
  async undo(ctx, data) {
    const { personId } = z.object({ personId: z.string() }).parse(data);
    const p = await resolvePerson(ctx.db, ctx.crewId, personId);
    await ctx.db.update(s.people).set({ archivedAt: ctx.now }).where(eq(s.people.id, p.id));
    return { summary: `Archived ${p.name}` };
  },
});

type Updatable = "name" | "nickname" | "positions" | (typeof ADMIN_FIELDS)[number];
type PersonPatch = Partial<Pick<PersonRow, Updatable>>;

/** How a changed field reads in the activity log. */
const FIELD_LABELS: Record<Updatable, string> = {
  name: "name",
  nickname: "nickname",
  positions: "positions",
  phone: "phone",
  paymentHandle: "payment handle",
  showPaymentHandle: "payment handle visibility",
  notes: "notes",
  lineupCategory: "lineup category",
};
const labels = (keys: string[]) => keys.map((k) => FIELD_LABELS[k as Updatable] ?? k).join(", ");
const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

export const updatePerson = defineWrite({
  name: "update_person",
  title: "Edit a person",
  description:
    "Change a person's name, nickname or positions (and, with admin, contact details). Null clears a field. Pass expectedVersion (from get_person) to fail with `conflict` if someone edited them since.",
  scope: "schedule",
  idempotent: true,
  destructive: false,
  input: z.object({
    person: personRef,
    name: z.string().trim().min(1).max(80).optional(),
    ...personFields,
    expectedVersion: expectedVersion.describe("The person's version you read; fails with `conflict` if it changed"),
  }),
  async run(ctx, { person, expectedVersion: expected, ...patch }) {
    guardAdminFields(ctx, patch);
    const p = await resolvePerson(ctx.db, ctx.crewId, person);
    const what = { label: p.name, reread: "get_person" };
    if (expected !== undefined && expected !== p.version) await bumpRowVersion(ctx.db, s.people, p, what, expected);
    const given = Object.entries(patch).filter(([, v]) => v !== undefined);
    if (!given.length) throw new CommandError("invalid_input", "Nothing to change. Pass at least one field.");
    // Forms send every field; only what actually differs is a change.
    const changes = Object.fromEntries(given.filter(([k, v]) => !same(p[k as Updatable], v))) as PersonPatch;
    if (!Object.keys(changes).length)
      return { result: personView(p, ctx), summary: `No changes to ${p.name}`, noop: true };
    const before = Object.fromEntries(Object.keys(changes).map((k) => [k, p[k as Updatable]])) as PersonPatch;
    await bumpRowVersion(ctx.db, s.people, p, what, expected);
    const [updated] = await ctx.db.update(s.people).set(changes).where(eq(s.people.id, p.id)).returning();
    if (!updated) throw new Error("update returned no row");
    return {
      result: personView(updated, ctx),
      summary: `Updated ${updated.name} (${labels(Object.keys(changes))})`,
      undo: { personId: p.id, before, after: changes },
    };
  },
  async undo(ctx, data) {
    const { personId, before, after } = z
      .object({
        personId: z.string(),
        before: z.record(z.string(), z.unknown()),
        after: z.record(z.string(), z.unknown()),
      })
      .parse(data);
    const p = await resolvePerson(ctx.db, ctx.crewId, personId);
    const moved = Object.entries(after).filter(([k, v]) => !same(p[k as Updatable], v));
    if (moved.length)
      throw new CommandError(
        "conflict",
        `${p.name} was edited again since (${labels(moved.map(([k]) => k))}). Edit them directly instead.`,
      );
    await bumpRowVersion(ctx.db, s.people, p, { label: p.name, reread: "get_person" });
    await ctx.db
      .update(s.people)
      .set(before as PersonPatch)
      .where(and(eq(s.people.id, p.id), eq(s.people.crewId, ctx.crewId)));
    return { summary: `Restored ${p.name}'s previous details` };
  },
});

export const archivePerson = defineWrite({
  name: "archive_person",
  title: "Archive or restore a person",
  description:
    "Archive hides a person from lists and name matching but keeps their history and money. archived=false restores them.",
  scope: "schedule",
  idempotent: true,
  destructive: false,
  input: z.object({ person: personRef, archived: z.boolean().default(true) }),
  async run(ctx, input) {
    const p = await resolvePerson(ctx.db, ctx.crewId, input.person);
    const was = p.archivedAt !== null;
    if (was !== input.archived) await bumpRowVersion(ctx.db, s.people, p, { label: p.name, reread: "get_person" });
    const [updated] = await ctx.db
      .update(s.people)
      .set({ archivedAt: input.archived ? (p.archivedAt ?? ctx.now) : null })
      .where(eq(s.people.id, p.id))
      .returning();
    if (!updated) throw new Error("update returned no row");
    return {
      result: personView(updated, ctx),
      summary: `${input.archived ? "Archived" : "Restored"} ${p.name}`,
      undo: was === input.archived ? undefined : { personId: p.id, archived: was },
    };
  },
  async undo(ctx, data) {
    const { personId, archived } = z.object({ personId: z.string(), archived: z.boolean() }).parse(data);
    const p = await resolvePerson(ctx.db, ctx.crewId, personId);
    await ctx.db
      .update(s.people)
      .set({ archivedAt: archived ? ctx.now : null })
      .where(eq(s.people.id, p.id));
    return { summary: `${archived ? "Archived" : "Restored"} ${p.name}` };
  },
});
