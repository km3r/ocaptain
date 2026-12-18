/**
 * Money (DESIGN §3 "Money rules", ADR 0003): charges on an event or a series,
 * split evenly, per head or custom, and who's paid. ocaptain never moves
 * money; it records it.
 *
 * - Drafts store no shares: estimates are computed live and labelled "Est.".
 * - finalize_charge locks the shares (collector's own share auto-settles).
 * - resplit_charge never changes a paid share; the rest is re-divided.
 * - finalize, re-split, mark paid and unmark paid are consequential:
 *   preview first, then confirm (DESIGN §11.4). The UI confirms in one tap.
 *
 * Privacy: the collector's payment handle appears only when they allow it
 * (showPaymentHandle) or the caller has `admin`.
 */
import { createHash } from "node:crypto";
import { and, asc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { buildWhoOwesText } from "@/domain/chatUpdate";
import {
  estimateShares,
  formatCents,
  MoneyError,
  paymentLink,
  PaidShareError,
  resplitCharge as resplitShares,
  splitCharge,
  summarizeShares,
  type ShareDraft,
  type SplitRule,
} from "@/domain/money";
import { formatWhen } from "@/domain/time";
import * as s from "@/db/schema";
import {
  CommandError,
  defineConsequential,
  defineRead,
  defineWrite,
  notFound,
  type Queryable,
  type RunContext,
} from "./core";
import { crewPeople, resolvePeople, resolvePerson, type PersonRow } from "./resolve";
import { eventId, optText, personRef } from "./schemas";

type ChargeRow = typeof s.charges.$inferSelect;
type ShareRow = typeof s.chargeShares.$inferSelect;

export const chargeId = z.string().min(1).describe("Charge id (from get_money_summary or get_event's charges)");
const cents = (what: string) =>
  z
    .number()
    .int()
    // Forms send -1 for input parseCents refused ("12,50").
    .min(0, `${what} isn't a valid amount. Use dollars and cents, like 96 or 96.50.`)
    .max(10_000_000)
    .describe(`${what} in integer cents ($96.50 = 9650)`);

// ── Views ────────────────────────────────────────────────────────────────

export interface ShareView {
  personId: string;
  name: string;
  amountCents: number;
  amount: string;
  paid: boolean;
  paidAt: string | null;
  method: string | null;
  note: string | null;
  /** The collector: their share settled when the charge was finalised. */
  collector: boolean;
  /** The organizer who marked it paid (their account name), if one did. */
  markedBy: string | null;
  /** Unpaid, but the player said "I sent it" (M7): check and mark it paid. Never counts as paid. */
  claimedAt: string | null;
}

export interface ChargeView {
  id: string;
  label: string;
  status: "draft" | "final";
  version: number;
  owner: { kind: "event" | "series"; id: string; title: string; when: string | null };
  split: ChargeRow["splitKind"];
  over: ChargeRow["splitOver"];
  totalCents: number;
  total: string;
  perHeadCents: number | null;
  collector: { id: string; name: string; paymentHandle: string | null } | null;
  /** Drafts only: live estimate over who's participating now. Always say "Est." when showing it. */
  estimate: { participants: number; eachCents: number | null; each: string | null; total: string } | null;
  /** Finalised only. */
  shares: ShareView[];
  collected: string;
  outstandingCents: number;
  outstanding: string;
  paidCount: number;
  shareCount: number;
  chat: { url: string; label: string } | null;
  finalizedAt: string | null;
}

/** Everything needed to view or change a set of charges, in a few queries. */
interface ChargeContext {
  people: Map<string, PersonRow>;
  shares: ShareRow[];
  events: Map<string, typeof s.events.$inferSelect>;
  series: Map<string, typeof s.series.$inferSelect>;
  rsvps: (typeof s.rsvps.$inferSelect)[];
  roster: (typeof s.seriesRoster.$inferSelect)[];
  /** Account names of whoever marked shares paid. */
  markers: Map<string, string>;
}

async function chargeContext(db: Queryable, crewId: string, rows: readonly ChargeRow[]): Promise<ChargeContext> {
  const ids = rows.map((c) => c.id);
  const eventIds = [...new Set(rows.flatMap((c) => (c.eventId ? [c.eventId] : [])))];
  const events = eventIds.length ? await db.select().from(s.events).where(inArray(s.events.id, eventIds)) : [];
  const seriesIds = [
    ...new Set([
      ...rows.flatMap((c) => (c.seriesId ? [c.seriesId] : [])),
      ...events.flatMap((e) => (e.seriesId ? [e.seriesId] : [])),
    ]),
  ];
  const [people, shares, series, rsvps, roster] = await Promise.all([
    crewPeople(db, crewId),
    ids.length ? db.select().from(s.chargeShares).where(inArray(s.chargeShares.chargeId, ids)) : [],
    seriesIds.length ? db.select().from(s.series).where(inArray(s.series.id, seriesIds)) : [],
    eventIds.length ? db.select().from(s.rsvps).where(inArray(s.rsvps.eventId, eventIds)) : [],
    seriesIds.length ? db.select().from(s.seriesRoster).where(inArray(s.seriesRoster.seriesId, seriesIds)) : [],
  ]);
  const markerIds = [...new Set(shares.flatMap((sh) => (sh.markedBy ? [sh.markedBy] : [])))];
  const markers = markerIds.length
    ? await db.select({ id: s.user.id, name: s.user.name }).from(s.user).where(inArray(s.user.id, markerIds))
    : [];
  return {
    markers: new Map(markers.map((m) => [m.id, m.name])),
    people: new Map(people.map((p) => [p.id, p])),
    shares,
    events: new Map(events.map((e) => [e.id, e])),
    series: new Map(series.map((x) => [x.id, x])),
    rsvps,
    roster,
  };
}

function ruleOf(
  c: Pick<ChargeRow, "splitKind" | "totalCents" | "perHeadCents">,
  amounts?: Record<string, number>,
): SplitRule {
  if (c.splitKind === "per_head") return { kind: "per_head", amountCents: c.perHeadCents ?? 0 };
  if (c.splitKind === "custom") return { kind: "custom", amounts: amounts ?? {} };
  return { kind: "even", totalCents: c.totalCents };
}

/**
 * What a split's confirm token is bound to: the charge's version plus who owes
 * what. RSVPs and the roster don't bump the charge, so without the shares a
 * token previewed as "6 × $16" could confirm as "8 × $12".
 */
function splitVersion(c: ChargeRow, shares: readonly { personId: string; amountCents: number }[]): string {
  const key = shares
    .map((sh) => `${sh.personId}=${sh.amountCents}`)
    .sort()
    .join(",");
  return `${c.version}:${createHash("sha256").update(key).digest("base64url").slice(0, 16)}`;
}

/**
 * Who a charge is split over right now: "in" RSVPs, or the series roster's
 * regulars. Someone archived after saying they're in still counts for that
 * event (they played, so they pay); the roster only counts active regulars.
 */
function participantsOf(c: ChargeRow, x: ChargeContext): string[] {
  const ev = c.eventId ? x.events.get(c.eventId) : undefined;
  const active = (id: string) => !x.people.get(id)?.archivedAt;
  if (c.splitOver === "attendees" && ev)
    return x.rsvps.filter((r) => r.eventId === ev.id && r.status === "in").map((r) => r.personId);
  const seriesId = c.seriesId ?? ev?.seriesId;
  if (c.splitOver === "roster" && seriesId)
    return x.roster
      .filter((r) => r.seriesId === seriesId && r.role === "regular" && active(r.personId))
      .map((r) => r.personId);
  return [];
}

function ownerOf(
  c: ChargeRow,
  x: ChargeContext,
  crew: RunContext["crew"],
): ChargeView["owner"] & { chat: ChargeView["chat"] } {
  const ev = c.eventId ? x.events.get(c.eventId) : undefined;
  const ser = c.seriesId ? x.series.get(c.seriesId) : ev?.seriesId ? x.series.get(ev.seriesId) : undefined;
  const url = ev?.chatUrl ?? ser?.chatUrl ?? null;
  const chat = url ? { url, label: ev?.chatLabel ?? ser?.chatLabel ?? "the chat" } : null;
  if (ev) return { kind: "event", id: ev.id, title: ev.title, when: formatWhen(ev.startsAt, crew.timezone), chat };
  return { kind: "series", id: c.seriesId ?? "", title: ser?.name ?? "Series", when: null, chat };
}

function chargeView(ctx: RunContext, c: ChargeRow, x: ChargeContext): ChargeView {
  const money = (n: number) => formatCents(n, ctx.crew.currency);
  const name = (id: string) => x.people.get(id)?.name ?? "someone";
  const collectorRow = c.collectorPersonId ? x.people.get(c.collectorPersonId) : undefined;
  const showHandle = !!collectorRow && (collectorRow.showPaymentHandle || ctx.scopes.has("admin"));
  // By name only, so a row doesn't move when it's marked paid (a second tap would land on the next person).
  const shares = x.shares
    .filter((sh) => sh.chargeId === c.id)
    .sort((a, z) => name(a.personId).localeCompare(name(z.personId)));
  const sum = summarizeShares(shares);
  const owner = ownerOf(c, x, ctx.crew);

  let estimate: ChargeView["estimate"] = null;
  let totalCents = c.totalCents;
  if (c.status === "draft" && c.splitKind !== "custom") {
    const parts = participantsOf(c, x);
    const e = estimateShares(ruleOf(c), parts, c.collectorPersonId);
    if (c.splitKind === "per_head") totalCents = e.totalCents;
    estimate = {
      participants: parts.length,
      eachCents: e.eachCents,
      each: e.eachCents === null ? null : money(e.eachCents),
      total: money(e.totalCents),
    };
  }
  if (c.status === "final") totalCents = sum.totalCents;

  return {
    id: c.id,
    label: c.label,
    status: c.status,
    version: c.version,
    owner: { kind: owner.kind, id: owner.id, title: owner.title, when: owner.when },
    split: c.splitKind,
    over: c.splitOver,
    totalCents,
    total: money(totalCents),
    perHeadCents: c.perHeadCents,
    collector: collectorRow
      ? { id: collectorRow.id, name: collectorRow.name, paymentHandle: showHandle ? collectorRow.paymentHandle : null }
      : null,
    estimate,
    shares: shares.map((sh) => ({
      personId: sh.personId,
      name: name(sh.personId),
      amountCents: sh.amountCents,
      amount: money(sh.amountCents),
      paid: !!sh.paidAt,
      paidAt: sh.paidAt?.toISOString() ?? null,
      method: sh.method,
      note: sh.note,
      collector: sh.personId === c.collectorPersonId,
      markedBy: sh.paidAt && sh.markedBy ? (x.markers.get(sh.markedBy)?.split(/\s+/)[0] ?? null) : null,
      claimedAt: !sh.paidAt && sh.claimedAt ? sh.claimedAt.toISOString() : null,
    })),
    collected: money(sum.collectedCents),
    outstandingCents: sum.outstandingCents,
    outstanding: money(sum.outstandingCents),
    paidCount: sum.paidCount,
    shareCount: shares.length,
    chat: owner.chat,
    finalizedAt: c.finalizedAt?.toISOString() ?? null,
  };
}

export async function chargeViews(
  ctx: RunContext,
  where: { ids?: string[]; eventId?: string; seriesId?: string } = {},
): Promise<ChargeView[]> {
  const conds = [eq(s.charges.crewId, ctx.crewId)];
  if (where.ids) conds.push(inArray(s.charges.id, where.ids));
  if (where.eventId) conds.push(eq(s.charges.eventId, where.eventId));
  if (where.seriesId) conds.push(eq(s.charges.seriesId, where.seriesId));
  const rows = await ctx.db
    .select()
    .from(s.charges)
    .where(and(...conds))
    .orderBy(asc(s.charges.createdAt));
  const x = await chargeContext(ctx.db, ctx.crewId, rows);
  return rows.map((c) => chargeView(ctx, c, x));
}

async function loadCharge(ctx: RunContext, id: string) {
  const [c] = await ctx.db
    .select()
    .from(s.charges)
    .where(and(eq(s.charges.id, id), eq(s.charges.crewId, ctx.crewId)));
  if (!c) throw notFound("Charge", "Use get_money_summary or get_event to find charge ids.");
  const x = await chargeContext(ctx.db, ctx.crewId, [c]);
  return { c, x, view: chargeView(ctx, c, x), title: `${ownerOf(c, x, ctx.crew).title} · ${c.label.toLowerCase()}` };
}

function requireStatus(c: ChargeRow, status: ChargeRow["status"], hint: string) {
  if (c.status !== status)
    throw new CommandError(
      "rejected",
      status === "draft" ? `“${c.label}” is already finalized. ${hint}` : `“${c.label}” is still a draft. ${hint}`,
    );
}

async function bumpChargeVersion(db: Queryable, c: ChargeRow, set: Partial<ChargeRow> = {}): Promise<number> {
  const next = c.version + 1;
  const r = await db
    .update(s.charges)
    .set({ ...set, version: next })
    .where(and(eq(s.charges.id, c.id), eq(s.charges.version, c.version)))
    .returning({ v: s.charges.version });
  if (!r.length)
    throw new CommandError("conflict", `“${c.label}” was changed by someone else just now. Reload and try again.`);
  return next;
}

const moneyError = (e: unknown): never => {
  if (e instanceof MoneyError) throw new CommandError("rejected", e.message);
  throw e;
};

// ── Reads ────────────────────────────────────────────────────────────────

export const getCharge = defineRead({
  name: "get_charge",
  title: "Get a charge",
  description:
    "One charge: total, split rule, collector, and either a live estimate (draft; say 'Est.') or the locked shares with who has paid (finalised).",
  scope: "read",
  input: z.object({ chargeId }),
  async run(ctx, input): Promise<ChargeView> {
    return (await loadCharge(ctx, input.chargeId)).view;
  },
});

export const listCharges = defineRead({
  name: "list_charges",
  title: "List charges",
  description:
    "Every charge on an event or a series (drafts with live estimates, finalised with shares and who's paid), oldest first.",
  scope: "read",
  input: z.object({
    eventId: eventId.optional(),
    seriesId: z.string().min(1).optional().describe("Series id (from list_series)"),
  }),
  async run(ctx, input): Promise<ChargeView[]> {
    if (!input.eventId === !input.seriesId) throw new CommandError("invalid_input", "Pass either eventId or seriesId.");
    return chargeViews(ctx, input.eventId ? { eventId: input.eventId } : { seriesId: input.seriesId });
  },
});

export interface MoneySummary {
  currency: string;
  /** Finalised shares not yet paid. */
  outstanding: string;
  outstandingCents: number;
  /** Who owes, most first. */
  byPerson: {
    personId: string;
    name: string;
    owesCents: number;
    owes: string;
    charges: { chargeId: string; title: string; amount: string; owner: { kind: "event" | "series"; id: string } }[];
  }[];
  /** Finalised charges with something unpaid. */
  open: ChargeView[];
  /** Drafts waiting to be finalised. */
  drafts: ChargeView[];
  /** Recently settled (all paid), newest first, up to 10. */
  settled: ChargeView[];
  /** Unpaid shares whose player said "I sent it" (M7), oldest first: check, then mark_paid. */
  claims: { chargeId: string; title: string; personId: string; name: string; amount: string; claimedAt: string }[];
}

/** Unpaid finalised shares per person (get_money_summary's "who owes", and get_person's "owes"). */
export async function moneyOwedBy(ctx: RunContext, views?: readonly ChargeView[]) {
  const money = (n: number) => formatCents(n, ctx.crew.currency);
  const out = new Map<
    string,
    {
      name: string;
      totalCents: number;
      total: string;
      charges: { chargeId: string; title: string; amount: string; owner: { kind: "event" | "series"; id: string } }[];
    }
  >();
  for (const c of views ?? (await chargeViews(ctx))) {
    if (c.status !== "final") continue;
    for (const sh of c.shares.filter((x) => !x.paid && x.amountCents > 0)) {
      const cur = out.get(sh.personId) ?? { name: sh.name, totalCents: 0, total: "", charges: [] };
      cur.totalCents += sh.amountCents;
      cur.total = money(cur.totalCents);
      cur.charges.push({
        chargeId: c.id,
        title: `${c.owner.title} · ${c.label}`,
        amount: sh.amount,
        owner: { kind: c.owner.kind, id: c.owner.id },
      });
      out.set(sh.personId, cur);
    }
  }
  return out;
}

export const getMoneySummary = defineRead({
  name: "get_money_summary",
  title: "Money summary",
  description:
    'What\'s owed across the crew: total outstanding, who owes (by person, with their charges), open charges, drafts to finalise, recently settled charges, and claims (players who said "I sent it" on their link: still unpaid until you check and mark_paid). Only finalised shares count as owed.',
  scope: "read",
  input: z.object({}),
  async run(ctx): Promise<MoneySummary> {
    const all = await chargeViews(ctx);
    const money = (n: number) => formatCents(n, ctx.crew.currency);
    const final = all.filter((c) => c.status === "final");
    const people = [...(await moneyOwedBy(ctx, all)).entries()]
      .map(([personId, p]) => ({
        personId,
        name: p.name,
        owesCents: p.totalCents,
        owes: p.total,
        charges: p.charges,
      }))
      .sort((a, z) => z.owesCents - a.owesCents || a.name.localeCompare(z.name));
    const outstandingCents = people.reduce((n, p) => n + p.owesCents, 0);
    return {
      currency: ctx.crew.currency,
      outstanding: money(outstandingCents),
      outstandingCents,
      byPerson: people,
      open: final.filter((c) => c.outstandingCents > 0),
      drafts: all.filter((c) => c.status === "draft"),
      settled: final
        .filter((c) => c.outstandingCents === 0)
        .sort((a, z) => (z.finalizedAt ?? "").localeCompare(a.finalizedAt ?? ""))
        .slice(0, 10),
      claims: final
        .flatMap((c) =>
          c.shares.flatMap((sh) =>
            sh.claimedAt
              ? [
                  {
                    chargeId: c.id,
                    title: `${c.owner.title} · ${c.label}`,
                    personId: sh.personId,
                    name: sh.name,
                    amount: sh.amount,
                    claimedAt: sh.claimedAt,
                  },
                ]
              : [],
          ),
        )
        .sort((a, z) => a.claimedAt.localeCompare(z.claimedAt)),
    };
  },
});

export const draftWhoOwes = defineRead({
  name: "draft_who_owes",
  title: "Draft a 'who owes' message",
  description:
    "Paste-ready text listing who still owes on a finalised charge, how to pay the collector (if they share their handle; a Venmo handle also gets a pay link, payUrl, with the amount when everyone owes the same), plus the chat link. ocaptain doesn't send it: post it with your own messaging connector after the user approves.",
  scope: "read",
  input: z.object({ chargeId }),
  async run(
    ctx,
    input,
  ): Promise<{ chargeId: string; text: string; chat: { url: string; label: string } | null; payUrl: string | null }> {
    const { view: c } = await loadCharge(ctx, input.chargeId);
    if (c.status !== "final")
      throw new CommandError(
        "rejected",
        `“${c.label}” is still an estimate, so nobody owes anything yet. Lock the amounts first.`,
        undefined,
        "Call finalize_charge (preview, then confirm).",
      );
    const payTo = c.collector ? [c.collector.name, c.collector.paymentHandle].filter(Boolean).join(" · ") : null;
    const owing = c.shares.filter((sh) => !sh.paid && sh.amountCents > 0);
    // One amount for everyone fills it in; otherwise people type their own.
    const amounts = new Set(owing.map((sh) => sh.amountCents));
    const payUrl = owing.length
      ? paymentLink(
          c.collector?.paymentHandle,
          amounts.size === 1 ? ([...amounts][0] ?? null) : null,
          `${c.owner.title} ${c.label.toLowerCase()}`,
          ctx.crew.currency,
        )
      : null;
    const text = buildWhoOwesText({
      title: `${c.owner.title} · ${c.label.toLowerCase()}`,
      when: c.owner.when,
      owes: owing.map((sh) => ({ name: sh.name, amount: sh.amount })),
      paidCount: c.paidCount,
      shareCount: c.shareCount,
      payTo,
      payUrl,
    });
    return { chargeId: c.id, text, chat: c.chat, payUrl };
  },
});

// ── Writes: drafts ───────────────────────────────────────────────────────

const chargeFields = {
  label: z.string().trim().min(1).max(60).describe('e.g. "Court rental", "Entry fee"'),
  split: z
    .enum(["even", "per_head", "custom"])
    .describe("even: total split equally; per_head: everyone pays perHeadCents; custom: amounts given at finalize"),
  over: z
    .enum(["attendees", "roster", "custom"])
    .describe("attendees: people who are in; roster: the series' regulars; custom: people chosen at finalize"),
  totalCents: cents("Total"),
  perHeadCents: cents("Amount per person"),
  collector: personRef.nullable().describe("Who paid the venue and collects; their own share auto-settles"),
};

const draftSnapshot = z.object({
  label: z.string(),
  splitKind: z.enum(["even", "per_head", "custom"]),
  splitOver: z.enum(["attendees", "roster", "custom"]),
  totalCents: z.number(),
  perHeadCents: z.number().nullable(),
  collectorPersonId: z.string().nullable(),
});

function validateDraft(d: z.infer<typeof draftSnapshot>, ownerKind: "event" | "series") {
  if (d.splitKind === "even" && d.totalCents <= 0)
    throw new CommandError("invalid_input", "An even split needs a total above zero.");
  if (d.splitKind === "per_head" && !d.perHeadCents)
    throw new CommandError("invalid_input", "A per-person charge needs an amount per person.");
  if (d.splitKind === "custom" && d.splitOver !== "custom")
    throw new CommandError(
      "invalid_input",
      "Custom amounts need over: custom (you pick the people when you finalize).",
    );
  if (ownerKind === "series" && d.splitOver === "attendees")
    throw new CommandError("invalid_input", "A series charge can be split over its roster, or custom; not attendees.");
}

export const addCharge = defineWrite({
  name: "add_charge",
  title: "Add a charge",
  description:
    "Add a draft charge to an event or a series (e.g. court rental $96 split over who's in, or a season fee over the roster). Drafts lock nothing: get_charge shows a live estimate. Finalize later with finalize_charge.",
  scope: "money",
  idempotent: false,
  destructive: false,
  input: z.object({
    eventId: eventId.optional(),
    seriesId: z.string().min(1).optional().describe("For a series charge (e.g. season fee) instead of an event"),
    label: chargeFields.label,
    split: chargeFields.split.default("even"),
    over: chargeFields.over.optional().describe("Default: attendees for an event, roster for a series"),
    totalCents: chargeFields.totalCents.optional(),
    perHeadCents: chargeFields.perHeadCents.optional(),
    collector: chargeFields.collector.optional(),
  }),
  async run(ctx, input) {
    if (!input.eventId === !input.seriesId) throw new CommandError("invalid_input", "Pass either eventId or seriesId.");
    let title: string;
    if (input.eventId) {
      const ev = await ctx.db.query.events.findFirst({
        where: and(eq(s.events.id, input.eventId), eq(s.events.crewId, ctx.crewId)),
      });
      if (!ev) throw notFound("Event", "Use list_events to find event ids.");
      title = ev.title;
    } else {
      const ser = await ctx.db.query.series.findFirst({
        where: and(eq(s.series.id, input.seriesId ?? ""), eq(s.series.crewId, ctx.crewId)),
      });
      if (!ser) throw notFound("Series", "Use list_series to find series ids.");
      title = ser.name;
    }
    const collector = input.collector ? await resolvePerson(ctx.db, ctx.crewId, input.collector) : null;
    const draft = {
      label: input.label,
      splitKind: input.split,
      splitOver:
        input.split === "custom" ? ("custom" as const) : (input.over ?? (input.eventId ? "attendees" : "roster")),
      totalCents: input.split === "even" ? (input.totalCents ?? 0) : 0,
      perHeadCents: input.split === "per_head" ? (input.perHeadCents ?? null) : null,
      collectorPersonId: collector?.id ?? null,
    };
    validateDraft(draft, input.eventId ? "event" : "series");
    const [row] = await ctx.db
      .insert(s.charges)
      .values({ ...draft, crewId: ctx.crewId, eventId: input.eventId ?? null, seriesId: input.seriesId ?? null })
      .returning();
    if (!row) throw new Error("insert returned no row");
    const view = (await loadCharge(ctx, row.id)).view;
    return {
      result: view,
      summary: `${title}: added ${input.label.toLowerCase()} (${view.split === "per_head" ? `${formatCents(draft.perHeadCents ?? 0, ctx.crew.currency)} each` : view.total}, draft)`,
      undo: { chargeId: row.id, version: row.version },
    };
  },
  async undo(ctx, data) {
    const u = z.object({ chargeId: z.string(), version: z.number() }).parse(data);
    const { c, title } = await loadCharge(ctx, u.chargeId);
    if (c.version !== u.version || c.status !== "draft")
      throw new CommandError("conflict", `“${c.label}” changed since. Delete it directly instead.`);
    await ctx.db.delete(s.charges).where(eq(s.charges.id, c.id));
    return { summary: `Removed ${title}` };
  },
});

export const updateCharge = defineWrite({
  name: "update_charge",
  title: "Edit a draft charge",
  description:
    "Change a draft charge's label, amounts, split, who it's over, or collector. Finalised charges can't be edited: use resplit_charge.",
  scope: "money",
  idempotent: true,
  destructive: false,
  input: z.object({
    chargeId,
    label: chargeFields.label.optional(),
    split: chargeFields.split.optional(),
    over: chargeFields.over.optional(),
    totalCents: chargeFields.totalCents.optional(),
    perHeadCents: chargeFields.perHeadCents.optional(),
    collector: chargeFields.collector.optional(),
    expectedVersion: z.number().int().positive().optional(),
  }),
  async run(ctx, input) {
    const { c, title } = await loadCharge(ctx, input.chargeId);
    requireStatus(c, "draft", "Use resplit_charge to change who owes what.");
    if (input.expectedVersion !== undefined && input.expectedVersion !== c.version)
      throw new CommandError("conflict", `“${c.label}” changed since you opened it. Reload and try again.`);
    const before = draftSnapshot.parse(c);
    const collector =
      input.collector === undefined
        ? undefined
        : input.collector === null
          ? null
          : (await resolvePerson(ctx.db, ctx.crewId, input.collector)).id;
    const splitKind = input.split ?? c.splitKind;
    const after = {
      label: input.label ?? c.label,
      splitKind,
      splitOver:
        splitKind === "custom"
          ? ("custom" as const)
          : (input.over ?? (c.splitOver !== "custom" ? c.splitOver : c.seriesId ? "roster" : "attendees")),
      totalCents: splitKind === "even" ? (input.totalCents ?? c.totalCents) : 0,
      perHeadCents: splitKind === "per_head" ? (input.perHeadCents ?? c.perHeadCents) : null,
      collectorPersonId: collector === undefined ? c.collectorPersonId : collector,
    };
    validateDraft(after, c.eventId ? "event" : "series");
    const changed = (Object.keys(after) as (keyof typeof after)[]).filter((k) => after[k] !== before[k]);
    if (!changed.length)
      return { result: (await loadCharge(ctx, c.id)).view, summary: `No changes to ${title}`, noop: true };
    const version = await bumpChargeVersion(ctx.db, c, after);
    return {
      result: (await loadCharge(ctx, c.id)).view,
      summary: `${title}: updated the draft`,
      undo: { chargeId: c.id, version, before },
    };
  },
  async undo(ctx, data) {
    const u = z.object({ chargeId: z.string(), version: z.number(), before: draftSnapshot }).parse(data);
    const { c, title } = await loadCharge(ctx, u.chargeId);
    if (c.version !== u.version || c.status !== "draft")
      throw new CommandError("conflict", `“${c.label}” changed since. Edit it directly instead.`);
    await bumpChargeVersion(ctx.db, c, u.before);
    return { summary: `Restored the draft of ${title}` };
  },
});

export const deleteCharge = defineWrite({
  name: "delete_charge",
  title: "Delete a charge",
  description:
    "Delete a draft charge, or a finalised one nobody has paid yet (the collector's own settled share doesn't count). Undoable.",
  scope: "money",
  idempotent: false,
  destructive: true,
  input: z.object({ chargeId }),
  async run(ctx, input) {
    const { c, x, title } = await loadCharge(ctx, input.chargeId);
    const shares = x.shares.filter((sh) => sh.chargeId === c.id);
    if (shares.some((sh) => sh.paidAt && sh.personId !== c.collectorPersonId))
      throw new CommandError(
        "rejected",
        `People have already paid toward “${c.label}”, so it can't be deleted. Unmark the payments first if they were mistakes.`,
      );
    await ctx.db.delete(s.charges).where(eq(s.charges.id, c.id));
    return {
      result: { deleted: c.id },
      summary: `Deleted ${title}`,
      undo: {
        charge: { ...c, createdAt: c.createdAt.getTime(), finalizedAt: c.finalizedAt?.getTime() ?? null },
        shares: shares.map(shareSnapshot),
      },
    };
  },
  async undo(ctx, data) {
    const u = z.object({ charge: chargeSnapshotSchema, shares: z.array(shareSnapshotSchema) }).parse(data);
    const ch = u.charge;
    const exists = await ctx.db.query.charges.findFirst({ where: eq(s.charges.id, ch.id) });
    if (exists) throw new CommandError("conflict", `“${ch.label}” already exists again.`);
    await ctx.db.insert(s.charges).values({
      ...ch,
      crewId: ctx.crewId,
      createdAt: new Date(ch.createdAt),
      finalizedAt: ch.finalizedAt ? new Date(ch.finalizedAt) : null,
    });
    if (u.shares.length) await ctx.db.insert(s.chargeShares).values(u.shares.map((sh) => fromSnapshot(ch.id, sh)));
    return { summary: `Restored “${ch.label}”` };
  },
});

// ── Snapshots (for undo) ─────────────────────────────────────────────────

/** A deleted charge, as delete_charge stores it: every column, dates as ms. Unknown fields are dropped. */
const chargeSnapshotSchema = z.object({
  id: z.string(),
  eventId: z.string().nullable(),
  seriesId: z.string().nullable(),
  label: z.string(),
  splitKind: z.enum(["even", "per_head", "custom"]),
  splitOver: z.enum(["attendees", "roster", "custom"]),
  totalCents: z.number().int(),
  perHeadCents: z.number().int().nullable(),
  collectorPersonId: z.string().nullable(),
  status: z.enum(["draft", "final"]),
  finalizedAt: z.number().nullable(),
  version: z.number().int(),
  createdAt: z.number(),
});

const shareSnapshotSchema = z.object({
  personId: z.string(),
  amountCents: z.number(),
  paidAt: z.number().nullable(),
  method: z.string().nullable(),
  note: z.string().nullable(),
  markedBy: z.string().nullable(),
  markedAt: z.number().nullable(),
  /** "I sent it" on a share still owed; absent in undo data from before 2026-12-13. */
  claimedAt: z.number().nullable().optional(),
});
type ShareSnapshot = z.infer<typeof shareSnapshotSchema>;
const shareSnapshot = (sh: ShareRow): ShareSnapshot => ({
  personId: sh.personId,
  amountCents: sh.amountCents,
  paidAt: sh.paidAt?.getTime() ?? null,
  method: sh.method,
  note: sh.note,
  markedBy: sh.markedBy,
  markedAt: sh.markedAt?.getTime() ?? null,
  claimedAt: sh.claimedAt?.getTime() ?? null,
});
const fromSnapshot = (chargeIdValue: string, sh: ShareSnapshot) => ({
  chargeId: chargeIdValue,
  personId: sh.personId,
  amountCents: sh.amountCents,
  paidAt: sh.paidAt === null ? null : new Date(sh.paidAt),
  method: sh.method,
  note: sh.note,
  markedBy: sh.markedBy,
  markedAt: sh.markedAt === null ? null : new Date(sh.markedAt),
  claimedAt: sh.claimedAt ? new Date(sh.claimedAt) : null,
});
/** Payment state only, to detect "someone paid or unpaid since". */
const paymentKey = (shares: readonly { personId: string; paidAt: number | Date | null }[]) =>
  JSON.stringify(
    shares
      .map((sh) => [
        sh.personId,
        sh.paidAt === null ? null : typeof sh.paidAt === "number" ? sh.paidAt : sh.paidAt.getTime(),
      ])
      .sort(),
  );

async function replaceShares(db: Queryable, id: string, rows: (typeof s.chargeShares.$inferInsert)[]) {
  await db.delete(s.chargeShares).where(eq(s.chargeShares.chargeId, id));
  if (rows.length) await db.insert(s.chargeShares).values(rows);
}

// ── Consequential: finalize, re-split ────────────────────────────────────

const amountsInput = z
  .record(z.string(), cents("Amount"))
  .describe('Custom split only: person (id or name) → cents, e.g. {"Diego": 4000, "Lena": 2500}');

interface SharePreview {
  personId: string;
  name: string;
  amount: string;
  amountCents: number;
  /** Collector (settles at once) or already paid (re-split keeps it). */
  note: string | null;
}

async function participantsFromInput(
  ctx: RunContext,
  c: ChargeRow,
  x: ChargeContext,
  input: { people?: string[]; amounts?: Record<string, number> },
): Promise<{ ids: string[]; amounts?: Record<string, number> }> {
  if (c.splitKind === "custom") {
    const entries = Object.entries(input.amounts ?? {});
    if (!entries.length)
      throw new CommandError(
        "invalid_input",
        "A custom split needs an amount for each person.",
        undefined,
        "Pass `amounts`.",
      );
    const people = await resolvePeople(
      ctx.db,
      ctx.crewId,
      entries.map(([k]) => k),
    );
    const amounts = Object.fromEntries(people.map((p, i) => [p.id, entries[i]?.[1] ?? 0]));
    return { ids: people.map((p) => p.id), amounts };
  }
  if (input.people?.length) return { ids: (await resolvePeople(ctx.db, ctx.crewId, input.people)).map((p) => p.id) };
  const ids = participantsOf(c, x);
  if (!ids.length)
    throw new CommandError(
      "rejected",
      c.splitOver === "attendees"
        ? `Nobody is in for this event yet, so there's no one to split “${c.label}” with.`
        : `There's no roster to split “${c.label}” over.`,
      undefined,
      "Set RSVPs first, or pass `people`.",
    );
  return { ids };
}

const previewLine = (
  ctx: RunContext,
  x: ChargeContext,
  sh: { personId: string; amountCents: number },
  note: string | null,
): SharePreview => ({
  personId: sh.personId,
  name: x.people.get(sh.personId)?.name ?? "someone",
  amountCents: sh.amountCents,
  amount: formatCents(sh.amountCents, ctx.crew.currency),
  note,
});

export interface FinalizePreview {
  chargeId: string;
  title: string;
  total: string;
  shares: SharePreview[];
}

export const finalizeCharge = defineConsequential({
  name: "finalize_charge",
  title: "Finalize a charge",
  description:
    "Lock who owes what on a draft charge. Without confirmToken this previews every share (the collector's own share settles at once); call again with the token to lock it. Splits over current RSVPs/roster unless you pass `people`; a custom split needs `amounts`.",
  scope: "money",
  destructive: false,
  input: z.object({
    chargeId,
    people: z.array(personRef).max(100).optional().describe("Override who it's split over"),
    amounts: amountsInput.optional(),
  }),
  async plan(ctx, input) {
    const { c, x, title } = await loadCharge(ctx, input.chargeId);
    requireStatus(c, "draft", "Use resplit_charge to change who owes what.");
    const { ids, amounts } = await participantsFromInput(ctx, c, x, input);
    let shares: ShareDraft[] = [];
    try {
      shares = splitCharge(ruleOf(c, amounts), ids, c.collectorPersonId);
    } catch (e) {
      moneyError(e);
    }
    const total = shares.reduce((n, sh) => n + sh.amountCents, 0);
    const changes: FinalizePreview = {
      chargeId: c.id,
      title,
      total: formatCents(total, ctx.crew.currency),
      shares: shares.map((sh) => previewLine(ctx, x, sh, sh.settled ? "collects, counts as paid now" : null)),
    };
    const each = new Set(shares.map((sh) => sh.amountCents)).size === 1 ? `, ${changes.shares[0]?.amount} each` : "";
    return {
      targetVersion: splitVersion(c, shares),
      changes,
      summary: `Lock amounts for ${title}: ${changes.total} over ${shares.length} ${shares.length === 1 ? "person" : "people"}${each}.`,
    };
  },
  async apply(ctx, input, plan) {
    const { c, title } = await loadCharge(ctx, input.chargeId);
    const now = ctx.now;
    const marker = ctx.actor.kind === "agent" || ctx.actor.kind === "user" ? ctx.actor.userId : null;
    const total = plan.changes.shares.reduce((n, sh) => n + sh.amountCents, 0);
    const version = await bumpChargeVersion(ctx.db, c, {
      status: "final",
      finalizedAt: now,
      totalCents: total,
    });
    await replaceShares(
      ctx.db,
      c.id,
      plan.changes.shares.map((sh) => {
        const settled = sh.personId === c.collectorPersonId;
        return {
          chargeId: c.id,
          personId: sh.personId,
          amountCents: sh.amountCents,
          paidAt: settled ? now : null,
          method: settled ? "collector" : null,
          note: null,
          markedBy: settled ? marker : null,
          markedAt: settled ? now : null,
        };
      }),
    );
    return {
      result: (await loadCharge(ctx, c.id)).view,
      summary: `Locked amounts for ${title}: ${plan.changes.total} over ${plan.changes.shares.length}`,
      undo: { chargeId: c.id, version, totalCents: c.totalCents },
    };
  },
  async undo(ctx, data) {
    const u = z.object({ chargeId: z.string(), version: z.number(), totalCents: z.number() }).parse(data);
    const { c, x, title } = await loadCharge(ctx, u.chargeId);
    const paidByOthers = x.shares.some(
      (sh) => sh.chargeId === c.id && sh.paidAt && sh.personId !== c.collectorPersonId,
    );
    if (c.version !== u.version || paidByOthers)
      throw new CommandError(
        "conflict",
        `Payments were recorded on “${c.label}” since it was finalized, so it can't go back to a draft.`,
      );
    await bumpChargeVersion(ctx.db, c, { status: "draft", finalizedAt: null, totalCents: u.totalCents });
    await ctx.db.delete(s.chargeShares).where(eq(s.chargeShares.chargeId, c.id));
    return { summary: `${title} is a draft again` };
  },
});

export interface ResplitPreview {
  chargeId: string;
  title: string;
  total: string;
  shares: SharePreview[];
  removed: string[];
  added: string[];
}

export const resplitCharge = defineConsequential({
  name: "resplit_charge",
  title: "Re-split a charge",
  description:
    "Recompute a finalised charge for who's participating now (or `people`), optionally with a new total. Paid shares never change, even for people who dropped; what's left is split among those who haven't paid. Without confirmToken this previews; call again with the token to apply.",
  scope: "money",
  destructive: true,
  input: z.object({
    chargeId,
    people: z.array(personRef).max(100).optional().describe("Override who it's split over"),
    totalCents: cents("New total (even split)").optional(),
    amounts: amountsInput.optional(),
  }),
  async plan(ctx, input) {
    const { c, x, title } = await loadCharge(ctx, input.chargeId);
    requireStatus(c, "final", "Edit it with update_charge, or finalize it.");
    const { ids, amounts } = await participantsFromInput(ctx, c, x, input);
    const existing = x.shares
      .filter((sh) => sh.chargeId === c.id)
      .map((sh) => ({ personId: sh.personId, amountCents: sh.amountCents, paid: !!sh.paidAt }));
    const rule = ruleOf({ ...c, totalCents: input.totalCents ?? c.totalCents }, amounts);
    const name = (id: string) => x.people.get(id)?.name ?? "someone";
    let r: ReturnType<typeof resplitShares> | undefined;
    try {
      r = resplitShares(rule, ids, existing, c.collectorPersonId);
    } catch (e) {
      if (e instanceof PaidShareError) {
        const money = (n: number) => formatCents(n, ctx.crew.currency);
        throw new CommandError(
          "rejected",
          `${name(e.personId)} already paid ${money(e.paidCents)}, so their share can't change to ${money(e.askedCents)}. Unmark the payment first if it was a mistake.`,
          undefined,
          "Leave paid people out of `amounts`, or give their paid amount; unmark_paid reopens a share.",
        );
      }
      moneyError(e);
    }
    if (!r) throw new Error("unreachable");
    const total = r.shares.reduce((n, sh) => n + sh.amountCents, 0);
    const changes: ResplitPreview = {
      chargeId: c.id,
      title,
      total: formatCents(total, ctx.crew.currency),
      shares: r.shares.map((sh) =>
        previewLine(
          ctx,
          x,
          sh,
          sh.kept ? "already paid, unchanged" : sh.settled ? "collects, counts as paid now" : null,
        ),
      ),
      removed: r.removed.map(name),
      added: r.added.map(name),
    };
    const parts = [
      changes.added.length ? `adds ${changes.added.join(", ")}` : null,
      changes.removed.length ? `drops ${changes.removed.join(", ")}` : null,
    ].filter(Boolean);
    return {
      targetVersion: splitVersion(c, r.shares),
      changes,
      summary: `Change the split of ${title}: ${changes.total}${parts.length ? `, ${parts.join(", ")}` : ""}. Paid shares stay as they are.`,
    };
  },
  async apply(ctx, input, plan) {
    const { c, x, title } = await loadCharge(ctx, input.chargeId);
    const before = x.shares.filter((sh) => sh.chargeId === c.id);
    const paidBefore = new Map(before.filter((sh) => sh.paidAt).map((sh) => [sh.personId, sh]));
    const now = ctx.now;
    const total = plan.changes.shares.reduce((n, sh) => n + sh.amountCents, 0);
    const version = await bumpChargeVersion(ctx.db, c, { totalCents: total });
    await replaceShares(
      ctx.db,
      c.id,
      plan.changes.shares.map((sh) => {
        const kept = paidBefore.get(sh.personId);
        if (kept) return fromSnapshot(c.id, shareSnapshot(kept));
        const settled = sh.personId === c.collectorPersonId;
        return {
          chargeId: c.id,
          personId: sh.personId,
          amountCents: sh.amountCents,
          paidAt: settled ? now : null,
          method: settled ? "collector" : null,
          note: null,
          markedBy: null,
          markedAt: settled ? now : null,
        };
      }),
    );
    const after = await ctx.db.select().from(s.chargeShares).where(eq(s.chargeShares.chargeId, c.id));
    return {
      result: (await loadCharge(ctx, c.id)).view,
      summary: `Changed the split of ${title}: ${plan.changes.total}`,
      undo: {
        chargeId: c.id,
        version,
        totalCents: c.totalCents,
        before: before.map(shareSnapshot),
        payments: paymentKey(after),
      },
    };
  },
  async undo(ctx, data) {
    const u = z
      .object({
        chargeId: z.string(),
        version: z.number(),
        totalCents: z.number(),
        before: z.array(shareSnapshotSchema),
        payments: z.string(),
      })
      .parse(data);
    const { c, x, title } = await loadCharge(ctx, u.chargeId);
    if (c.version !== u.version || paymentKey(x.shares.filter((sh) => sh.chargeId === c.id)) !== u.payments)
      throw new CommandError(
        "conflict",
        `Payments on “${c.label}” changed since the new split. Change the split again instead.`,
      );
    await bumpChargeVersion(ctx.db, c, { totalCents: u.totalCents });
    await replaceShares(
      ctx.db,
      c.id,
      u.before.map((sh) => fromSnapshot(c.id, sh)),
    );
    return { summary: `Restored the shares of ${title}` };
  },
});

// ── Consequential: payments ──────────────────────────────────────────────

export interface PaymentPreview {
  chargeId: string;
  title: string;
  people: { personId: string; name: string; amount: string; method: string | null; note: string | null }[];
  /** Already in the state asked for; nothing to do for them. */
  unchanged: string[];
}

async function paymentPlan(
  ctx: RunContext,
  input: { chargeId: string; people: { person: string; method?: string | null; note?: string | null }[] },
  paid: boolean,
) {
  const { c, x, title } = await loadCharge(ctx, input.chargeId);
  requireStatus(c, "final", "Lock the amounts first: only locked shares can be paid.");
  const people = await resolvePeople(
    ctx.db,
    ctx.crewId,
    input.people.map((p) => p.person),
  );
  const shares = new Map(x.shares.filter((sh) => sh.chargeId === c.id).map((sh) => [sh.personId, sh]));
  const missing = people.filter((p) => !shares.has(p.id)).map((p) => p.name);
  if (missing.length)
    throw new CommandError(
      "not_found",
      `${missing.join(", ")} ${missing.length === 1 ? "has" : "have"} no share in “${c.label}”.`,
      undefined,
      "get_charge lists the shares; resplit_charge adds people.",
    );
  const changes: PaymentPreview = { chargeId: c.id, title, people: [], unchanged: [] };
  people.forEach((p, i) => {
    const sh = shares.get(p.id);
    if (!sh) return;
    if (!!sh.paidAt === paid) changes.unchanged.push(p.name);
    else
      changes.people.push({
        personId: p.id,
        name: p.name,
        amount: formatCents(sh.amountCents, ctx.crew.currency),
        method: input.people[i]?.method ?? null,
        note: input.people[i]?.note ?? null,
      });
  });
  return { c, x, title, changes };
}

const paymentPeople = z
  .array(
    z.object({
      person: personRef,
      method: z.string().trim().max(40).nullable().optional().describe('How they paid, e.g. "Venmo", "cash"'),
      note: optText(200),
    }),
  )
  .min(1)
  .max(100);

export const markPaid = defineConsequential({
  name: "mark_paid",
  title: "Mark shares paid",
  description:
    'Record that people paid their share of a finalised charge, e.g. from a "sent!" in the group chat: [{person: "Diego", method: "Venmo"}]. ocaptain records it; no money moves. Without confirmToken this previews; call again with the token to record it. Undoable.',
  scope: "money",
  destructive: false,
  input: z.object({ chargeId, people: paymentPeople }),
  async plan(ctx, input) {
    const { c, changes } = await paymentPlan(ctx, input, true);
    if (!changes.people.length)
      throw new CommandError("rejected", `${changes.unchanged.join(", ")} already paid. Nothing to record.`);
    return {
      targetVersion: c.version,
      changes,
      summary: `Mark paid on ${changes.title}: ${changes.people.map((p) => `${p.name} ${p.amount}`).join(", ")}.`,
    };
  },
  async apply(ctx, input, plan) {
    const { c, title } = await loadCharge(ctx, input.chargeId);
    const now = ctx.now;
    const marker = ctx.actor.kind === "agent" || ctx.actor.kind === "user" ? ctx.actor.userId : null;
    const version = await bumpChargeVersion(ctx.db, c);
    for (const p of plan.changes.people) {
      await ctx.db
        .update(s.chargeShares)
        .set({ paidAt: now, method: p.method, note: p.note, markedBy: marker, markedAt: now })
        .where(and(eq(s.chargeShares.chargeId, c.id), eq(s.chargeShares.personId, p.personId)));
    }
    return {
      result: (await loadCharge(ctx, c.id)).view,
      summary: `${title}: ${plan.changes.people.map((p) => `${p.name} paid ${p.amount}${p.method ? ` (${p.method})` : ""}`).join(", ")}`,
      undo: { chargeId: c.id, version, people: plan.changes.people.map((p) => p.personId), at: now.getTime() },
    };
  },
  async undo(ctx, data) {
    const u = z
      .object({ chargeId: z.string(), version: z.number(), people: z.array(z.string()), at: z.number() })
      .parse(data);
    const { c, x, title } = await loadCharge(ctx, u.chargeId);
    const ours = x.shares.filter((sh) => sh.chargeId === c.id && u.people.includes(sh.personId));
    if (c.version !== u.version || ours.some((sh) => sh.paidAt?.getTime() !== u.at))
      throw new CommandError("conflict", `Payments on “${c.label}” changed since. Unmark them directly instead.`);
    await bumpChargeVersion(ctx.db, c);
    await ctx.db
      .update(s.chargeShares)
      .set({ paidAt: null, method: null, note: null, markedBy: null, markedAt: null })
      .where(and(eq(s.chargeShares.chargeId, c.id), inArray(s.chargeShares.personId, u.people)));
    return { summary: `${title}: payments unmarked` };
  },
});

export const unmarkPaid = defineConsequential({
  name: "unmark_paid",
  title: "Unmark shares paid",
  description:
    "Undo a recorded payment (e.g. marked by mistake): the share is owed again. Without confirmToken this previews; call again with the token to apply. Undoable.",
  scope: "money",
  destructive: true,
  input: z.object({ chargeId, people: z.array(personRef).min(1).max(100) }),
  async plan(ctx, input) {
    const { c, changes } = await paymentPlan(
      ctx,
      { chargeId: input.chargeId, people: input.people.map((person) => ({ person })) },
      false,
    );
    if (!changes.people.length)
      throw new CommandError("rejected", `${changes.unchanged.join(", ")} hadn't paid. Nothing to unmark.`);
    return {
      targetVersion: c.version,
      changes,
      summary: `Unmark paid on ${changes.title}: ${changes.people.map((p) => p.name).join(", ")} will owe again.`,
    };
  },
  async apply(ctx, input, plan) {
    const { c, x, title } = await loadCharge(ctx, input.chargeId);
    const ids = plan.changes.people.map((p) => p.personId);
    const before = x.shares.filter((sh) => sh.chargeId === c.id && ids.includes(sh.personId)).map(shareSnapshot);
    const version = await bumpChargeVersion(ctx.db, c);
    // A claim was about this payment: unmarking means it didn't arrive, so it goes too.
    await ctx.db
      .update(s.chargeShares)
      .set({ paidAt: null, method: null, note: null, markedBy: null, markedAt: null, claimedAt: null })
      .where(and(eq(s.chargeShares.chargeId, c.id), inArray(s.chargeShares.personId, ids)));
    return {
      result: (await loadCharge(ctx, c.id)).view,
      summary: `${title}: ${plan.changes.people.map((p) => p.name).join(", ")} marked unpaid`,
      undo: { chargeId: c.id, version, before },
    };
  },
  async undo(ctx, data) {
    const u = z.object({ chargeId: z.string(), version: z.number(), before: z.array(shareSnapshotSchema) }).parse(data);
    const { c, title } = await loadCharge(ctx, u.chargeId);
    if (c.version !== u.version)
      throw new CommandError("conflict", `Payments on “${c.label}” changed since. Mark them paid directly instead.`);
    await bumpChargeVersion(ctx.db, c);
    for (const sh of u.before) {
      const row = fromSnapshot(c.id, sh);
      await ctx.db
        .update(s.chargeShares)
        .set({
          paidAt: row.paidAt,
          method: row.method,
          note: row.note,
          markedBy: row.markedBy,
          markedAt: row.markedAt,
          claimedAt: row.claimedAt,
        })
        .where(and(eq(s.chargeShares.chargeId, c.id), eq(s.chargeShares.personId, sh.personId)));
    }
    return { summary: `${title}: payments restored` };
  },
});

// ── Player side: "I sent it" (ideation review M7) ──────────────────────────

export const claimPaid = defineWrite({
  name: "claim_paid",
  title: "Say I paid",
  description:
    "A player says they sent their share of a finalised charge (or takes that back with claimed: false). It's a claim, not a payment: the share stays owed until an organizer marks it paid. Player links and accounts only; organizers and agents use mark_paid.",
  scope: "rsvp",
  forPlayers: true,
  idempotent: true,
  destructive: false,
  input: z.object({ chargeId, claimed: z.boolean().default(true) }),
  async run(ctx, input) {
    const actor = ctx.actor;
    if (actor.kind !== "player")
      throw new CommandError("forbidden", "Only the player can say they paid.", undefined, "Use mark_paid instead.");
    const { c, x, title } = await loadCharge(ctx, input.chargeId);
    requireStatus(c, "final", "Nothing is owed on it yet.");
    const share = x.shares.find((sh) => sh.chargeId === c.id && sh.personId === actor.personId);
    if (!share) throw notFound("Charge");
    if (share.paidAt) throw new CommandError("rejected", "That's already marked paid. Thanks!");
    const was = share.claimedAt?.getTime() ?? null;
    if (input.claimed === (was !== null))
      return { result: { chargeId: c.id, claimed: input.claimed }, summary: `No change on ${title}`, noop: true };
    await bumpChargeVersion(ctx.db, c);
    await ctx.db
      .update(s.chargeShares)
      .set({ claimedAt: input.claimed ? ctx.now : null })
      .where(and(eq(s.chargeShares.chargeId, c.id), eq(s.chargeShares.personId, actor.personId)));
    const name = x.people.get(actor.personId)?.name ?? "Someone";
    return {
      result: { chargeId: c.id, claimed: input.claimed },
      summary: input.claimed
        ? `${name} says they paid ${formatCents(share.amountCents, ctx.crew.currency)} for ${title}`
        : `${name} took back "I paid" for ${title}`,
      undo: { chargeId: c.id, personId: actor.personId, claimedAt: was },
    };
  },
  async undo(ctx, data) {
    const u = z.object({ chargeId: z.string(), personId: z.string(), claimedAt: z.number().nullable() }).parse(data);
    const { c, x, title } = await loadCharge(ctx, u.chargeId);
    const share = x.shares.find((sh) => sh.chargeId === c.id && sh.personId === u.personId);
    if (!share || share.paidAt)
      throw new CommandError("conflict", `That share of ${title} has been marked paid since. Unmark it instead.`);
    await bumpChargeVersion(ctx.db, c);
    await ctx.db
      .update(s.chargeShares)
      .set({ claimedAt: u.claimedAt === null ? null : new Date(u.claimedAt) })
      .where(and(eq(s.chargeShares.chargeId, c.id), eq(s.chargeShares.personId, u.personId)));
    return { summary: `Restored the payment claim on ${title}` };
  },
});
