/** What an agent polls: the attention brief, the activity log, and paste-ready chat text. */
import { and, asc, desc, eq, getTableColumns, gt, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { computeAttention, DISMISSABLE_KINDS, type AttentionItem, type DismissableKind } from "@/domain/attention";
import { buildRecapText, buildUpdateText } from "@/domain/chatUpdate";
import { paymentLink } from "@/domain/money";
import { computeCoverage } from "@/domain/coverage";
import { getFormat } from "@/domain/formats";
import { formatWhen } from "@/domain/time";
import * as s from "@/db/schema";
import { CommandError, defineRead, defineWrite, notFound, type RunContext } from "./core";
import { getCommand } from "./registry";
import { eventRsvpUrl } from "./rsvp-links";
import { loadEvent } from "./resolve";
import { eventId } from "./schemas";
import { chargeViews } from "./money";
import { eventDetail, loadEventBundles, snapshot, type EventBundle } from "./views";

const DAY = 86_400_000;
/** Past events stay relevant for unpaid shares and unfinalised charges this long. */
const LOOKBACK_DAYS = 60;

export interface AttentionView extends AttentionItem {
  /** Crew-local time of the event, e.g. "Thu 12/3 · 7:00 pm". */
  when: string;
}

export const getAttention = defineRead({
  name: "get_attention",
  title: "What needs attention",
  description:
    "The brief: what needs action across the crew, most urgent first. Short positions, closing RSVP deadlines, missing lineups, unpaid shares (event charges and season fees), players who say they paid (payment_claimed), and reminders to draft (game_soon, maybes_pending, waitlist_spot: draft them with draft_chat_update and send them with your own connector after the user approves; ocaptain sends nothing to the chat). Items with `dismissable: true` (game_soon) can be put away for the whole crew with dismiss_attention_item, e.g. once the reminder is sent. It looks ahead: from games that are over, only money still owed shows (never urgent); recaps (draft_recap) and draft charges (finalize_charge) are yours to offer after a game. Captains who turned on notifications also get urgent items, spots opening and new names on their own devices. Each item names the event (or, for a season fee, the series) and the tools that resolve it. Built for polling every few hours.",
  scope: "read",
  input: z.object({ horizonDays: z.number().int().min(1).max(60).default(10) }),
  async run(ctx, input): Promise<{ generatedAt: string; items: AttentionView[] }> {
    const bundles = await loadEventBundles(ctx.db, ctx.crewId, {
      from: new Date(ctx.now.getTime() - LOOKBACK_DAYS * DAY),
      to: new Date(ctx.now.getTime() + input.horizonDays * DAY),
      // Their finalised charges can still be unpaid; computeAttention skips the rest.
      includeCancelled: true,
    });
    const names = new Map<string, string>();
    for (const b of bundles)
      for (const sh of b.charges.flatMap((c) => c.shares)) names.set(sh.personId, b.nameOf(sh.personId));
    const seasonFees = await seriesChargeSnapshots(ctx);
    for (const sh of seasonFees.flatMap((c) => c.shares)) if (sh.name) names.set(sh.personId, sh.name);
    for (const b of bundles) for (const r of b.rsvps) names.set(r.personId, r.person.name);
    const dismissed = await ctx.db
      .select()
      .from(s.attentionDismissals)
      .where(
        and(
          eq(s.attentionDismissals.crewId, ctx.crewId),
          // Only events still in view; the domain also checks each one's start hasn't moved.
          gt(s.attentionDismissals.eventStartsAt, new Date(ctx.now.getTime() - LOOKBACK_DAYS * DAY)),
        ),
      );
    const items = computeAttention(
      ctx.now,
      // Every event has its shared link (ADR 0018), so there's always somewhere to send a reminder.
      bundles.map((b) => ({ ...snapshot(b), remindable: true })),
      {
        horizonDays: input.horizonDays,
        names: (id) => names.get(id) ?? "someone",
        seriesCharges: seasonFees,
        currency: ctx.crew.currency,
        dismissed,
      },
    );
    const when = new Map(bundles.map((b) => [b.ev.id, b.ev.startsAt]));
    const since = new Map(seasonFees.map((c) => [c.id, c.finalizedAt]));
    return {
      generatedAt: ctx.now.toISOString(),
      items: items.map((i) => {
        const at = i.eventId ? when.get(i.eventId) : undefined;
        const fee = !i.eventId && i.chargeId ? since.get(i.chargeId) : undefined;
        return {
          ...i,
          // The domain names the ideal tools; only offer the ones that exist yet (lineups M2, money M3).
          suggestedTools: i.suggestedTools.filter((name) => getCommand(name)),
          when: at
            ? formatWhen(at, ctx.crew.timezone)
            : fee
              ? `Season fee since ${fee.toLocaleDateString("en-US", { month: "numeric", day: "numeric", timeZone: ctx.crew.timezone })}`
              : "Season fee",
        };
      }),
    };
  },
});

const REMINDER_WORDS: Record<DismissableKind, string> = { game_soon: "game reminder" };

/**
 * Put a reminder away for the whole crew (ADR 0021): one captain or agent sending it is enough. Keyed by kind
 * and event, so the next game's reminder still shows, and by the event's start, so moving the game brings it back.
 */
export const dismissAttentionItem = defineWrite({
  name: "dismiss_attention_item",
  title: "Dismiss a reminder",
  description:
    "Take a reminder off get_attention (and Home's Needs attention) for the whole crew, e.g. after you've sent it. Only items with `dismissable: true`: game_soon. Problems (short positions, unpaid, no lineup) and chases that can turn urgent (maybes_pending, waitlist_spot) can't be dismissed: fix them instead. It comes back if the event moves to another time. Undo (list_activity → undo) brings it back.",
  scope: "schedule",
  idempotent: true,
  destructive: false,
  input: z.object({
    kind: z.enum(DISMISSABLE_KINDS).describe("The item's kind from get_attention: game_soon"),
    eventId: eventId.describe("The item's eventId from get_attention"),
  }),
  async run(ctx, input) {
    const ev = await loadEvent(ctx.db, ctx.crewId, input.eventId);
    const key = and(eq(s.attentionDismissals.eventId, ev.id), eq(s.attentionDismissals.kind, input.kind));
    const summary = `Dismissed the ${REMINDER_WORDS[input.kind]} for ${ev.title}`;
    const result = { kind: input.kind, eventId: ev.id, dismissed: true as const };
    const before = await ctx.db.query.attentionDismissals.findFirst({ where: key });
    if (before?.eventStartsAt.getTime() === ev.startsAt.getTime()) return { result, summary, noop: true };
    await ctx.db
      .insert(s.attentionDismissals)
      .values({
        crewId: ctx.crewId,
        eventId: ev.id,
        kind: input.kind,
        eventStartsAt: ev.startsAt,
        dismissedAt: ctx.now,
      })
      .onConflictDoUpdate({
        target: [s.attentionDismissals.eventId, s.attentionDismissals.kind],
        set: { eventStartsAt: ev.startsAt, dismissedAt: ctx.now },
      });
    return {
      result,
      summary,
      undo: { eventId: ev.id, kind: input.kind, eventStartsAt: ev.startsAt.getTime(), title: ev.title },
    };
  },
  async undo(ctx, data) {
    const d = data as { eventId: string; kind: DismissableKind; eventStartsAt: number; title: string };
    // A stale row (the game moved since) dismisses nothing, so deleting this one is the whole undo.
    await ctx.db
      .delete(s.attentionDismissals)
      .where(
        and(
          eq(s.attentionDismissals.crewId, ctx.crewId),
          eq(s.attentionDismissals.eventId, d.eventId),
          eq(s.attentionDismissals.kind, d.kind),
          eq(s.attentionDismissals.eventStartsAt, new Date(d.eventStartsAt)),
        ),
      );
    return { summary: `Brought back the ${REMINDER_WORDS[d.kind]} for ${d.title}` };
  },
});

/** Finalized season charges (on a series) with their shares and people's names. */
async function seriesChargeSnapshots(ctx: RunContext) {
  const rows = await ctx.db
    .select({ c: s.charges, seriesName: s.series.name })
    .from(s.charges)
    .innerJoin(s.series, eq(s.series.id, s.charges.seriesId))
    .where(and(eq(s.charges.crewId, ctx.crewId), eq(s.charges.status, "final")));
  if (!rows.length) return [];
  const shares = await ctx.db
    .select({ sh: s.chargeShares, name: s.people.name })
    .from(s.chargeShares)
    .innerJoin(s.people, eq(s.people.id, s.chargeShares.personId))
    .where(
      inArray(
        s.chargeShares.chargeId,
        rows.map((r) => r.c.id),
      ),
    );
  return rows.map(({ c, seriesName }) => ({
    id: c.id,
    seriesId: c.seriesId ?? "",
    seriesName,
    label: c.label,
    finalizedAt: c.finalizedAt,
    shares: shares
      .filter((x) => x.sh.chargeId === c.id)
      .map((x) => ({
        personId: x.sh.personId,
        amountCents: x.sh.amountCents,
        paidAt: x.sh.paidAt,
        claimedAt: x.sh.claimedAt,
        name: x.name,
      })),
  }));
}

export interface ActivityView {
  id: string;
  at: string;
  /** "Maya", "Maya via Claude", "Diego (player link)", "Shared RSVP link", "ocaptain". */
  actor: string;
  actorKind: s.ActorKind;
  command: string;
  summary: string;
  undoable: boolean;
  undoneAt: string | null;
}

/**
 * Activity is ordered by SQLite's rowid, which follows insertion order even
 * when two entries share a millisecond. Rows are never deleted on their own,
 * so rowids aren't reused. The cursor is that rowid, opaque to callers.
 */
const seq = sql<number>`${s.activity}.rowid`;
type ActivityRow = typeof s.activity.$inferSelect & { seq: number };

function decodeCursor(c: string): number {
  if (!/^\d+$/.test(c))
    throw new CommandError(
      "invalid_input",
      "Bad cursor.",
      undefined,
      "Pass the `cursor` from a previous list_activity.",
    );
  return Number(c);
}

async function actorLabeler(ctx: RunContext, rows: ActivityRow[]) {
  const personIds = [...new Set(rows.flatMap((r) => (r.actorPersonId ? [r.actorPersonId] : [])))];
  const people = personIds.length
    ? await ctx.db
        .select({ id: s.people.id, name: s.people.name })
        .from(s.people)
        .where(inArray(s.people.id, personIds))
    : [];
  const userIds = [...new Set(rows.flatMap((r) => (r.actorUserId ? [r.actorUserId] : [])))];
  const userNames = await organizerNames(ctx, userIds);
  // Accounts linked to people in this crew (players who claimed their link): their own names.
  const playerUserIds = rows.flatMap((r) => (r.actorKind === "player" && r.actorUserId ? [r.actorUserId] : []));
  const accountNames = new Map(
    playerUserIds.length
      ? (
          await ctx.db
            .select({ id: s.user.id, name: s.user.name })
            .from(s.user)
            .innerJoin(s.people, and(eq(s.people.userId, s.user.id), eq(s.people.crewId, ctx.crewId)))
            .where(inArray(s.user.id, [...new Set(playerUserIds)]))
        ).map((u) => [u.id, u.name])
      : [],
  );
  return (r: typeof s.activity.$inferSelect) => {
    const user = (r.actorUserId && userNames.get(r.actorUserId)) || "An organizer";
    switch (r.actorKind) {
      case "user":
        return user;
      case "agent":
        return `${user} via ${r.clientName ?? "an agent"}`;
      case "player": {
        const who = people.find((p) => p.id === r.actorPersonId)?.name ?? "A player";
        if (!r.actorUserId) return `${who} (player link)`;
        // Signed in at /me. Name the account when it's an organizer's, so a captain marked as
        // someone else (add_me with person) can't pass as them.
        const account = userNames.get(r.actorUserId) ?? accountNames.get(r.actorUserId);
        return account && account !== who ? `${who} (signed in as ${account})` : `${who} (signed in)`;
      }
      case "link":
        return "Shared RSVP link";
      case "system":
        return "ocaptain";
    }
  };
}

/** Display names of organizers who are members of this crew (never other crews' users). */
async function organizerNames(ctx: RunContext, ids: string[]): Promise<Map<string, string>> {
  if (!ids.length) return new Map();
  const rows = await ctx.db
    .select({ id: s.user.id, name: s.user.name })
    .from(s.user)
    .innerJoin(s.crewMembers, and(eq(s.crewMembers.userId, s.user.id), eq(s.crewMembers.crewId, ctx.crewId)))
    .where(inArray(s.user.id, ids));
  return new Map(rows.map((r) => [r.id, r.name]));
}

export const listActivity = defineRead({
  name: "list_activity",
  title: "Recent activity",
  description:
    "What changed and who did it (people and agents). Without `since`: the latest entries, newest first. With `since` (a cursor from a previous call): entries after it, oldest first, so a poller can catch up page by page while hasMore is true.",
  scope: "read",
  input: z.object({
    since: z.string().optional().describe("Cursor from a previous list_activity"),
    limit: z.number().int().min(1).max(200).default(30),
  }),
  async run(ctx, input): Promise<{ asOf: string; entries: ActivityView[]; cursor: string | null; hasMore: boolean }> {
    const a = s.activity;
    const base = ctx.db.select({ ...getTableColumns(a), seq }).from(a);
    const rows0: ActivityRow[] = input.since
      ? await base
          .where(and(eq(a.crewId, ctx.crewId), gt(seq, decodeCursor(input.since))))
          .orderBy(asc(seq))
          .limit(input.limit + 1)
      : await base
          .where(eq(a.crewId, ctx.crewId))
          .orderBy(desc(seq))
          .limit(input.limit + 1);
    let rows = rows0;
    const hasMore = rows.length > input.limit;
    rows = rows.slice(0, input.limit);
    const label = await actorLabeler(ctx, rows);
    const newest = input.since ? rows.at(-1) : rows[0];
    return {
      asOf: ctx.now.toISOString(),
      entries: rows.map((r) => ({
        id: r.id,
        at: r.createdAt.toISOString(),
        actor: label(r),
        actorKind: r.actorKind,
        command: r.command,
        summary: r.summary,
        undoable: r.undo !== null && r.undoneAt === null,
        undoneAt: r.undoneAt?.toISOString() ?? null,
      })),
      cursor: newest ? String(newest.seq) : (input.since ?? null),
      hasMore: input.since ? hasMore : false,
    };
  },
});

/**
 * The shared RSVP link to post with an event: its own, which every event has (ADR 0018), with its name in the
 * URL. Admin only, like get_rsvp_link: anyone holding it can answer for anyone.
 */
export async function rsvpUrlFor(ctx: RunContext, b: EventBundle): Promise<string | null> {
  return ctx.scopes.has("admin") ? eventRsvpUrl(ctx, b.ev) : null;
}

export interface ChatUpdate {
  eventId: string;
  text: string;
  chat: { url: string; label: string } | null;
  /** The shared RSVP link in the text, if any (admin only): share it as the link, so the chat shows its preview. */
  rsvpUrl: string | null;
}

/** draft_chat_update for one loaded event. `details: false` is one short line and the link. */
export async function chatUpdateFor(
  ctx: RunContext,
  b: EventBundle,
  { nudge = true, details = true } = {},
): Promise<ChatUpdate> {
  const d = eventDetail(b, ctx.crew);
  const where = [d.venue?.name, d.court].filter(Boolean).join(" ") || undefined;
  if (!details || d.status === "cancelled") {
    const rsvpUrl = d.status === "cancelled" ? null : await rsvpUrlFor(ctx, b);
    const text =
      d.status === "cancelled"
        ? `CANCELLED: ${d.when} · ${d.title}${where ? ` @ ${where}` : ""}`
        : [`${d.title} · ${d.when}`, rsvpUrl ? `In or out? Tap your name: ${rsvpUrl}` : null]
            .filter(Boolean)
            .join("\n");
    return { eventId: d.id, text, chat: d.chat, rsvpUrl };
  }
  const format = getFormat(d.format);
  const snap = snapshot(b);
  const coverage =
    format.onCourt > 0 ? computeCoverage(format, snap.attendees, d.coverage?.system ?? "standard") : null;
  // One cost line from the event's first charge: what each person pays, "Est." while it's a draft.
  const [charge] = await chargeViews(ctx, { eventId: d.id });
  let costLine: string | null = null;
  if (charge) {
    const amounts = new Set(charge.shares.filter((sh) => !sh.collector).map((sh) => sh.amount));
    const each = charge.status === "final" ? (amounts.size === 1 ? [...amounts][0] : null) : charge.estimate?.each;
    const pay = charge.collector?.paymentHandle ? `, ${charge.collector.paymentHandle}` : "";
    if (each)
      costLine = `${charge.status === "draft" ? "Est. " : ""}${each} each (${charge.label.toLowerCase()})${pay}`;
  }
  const rsvpUrl = await rsvpUrlFor(ctx, b);
  const open =
    b.ev.rsvpDeadline && b.ev.rsvpDeadline > ctx.now ? formatWhen(b.ev.rsvpDeadline, ctx.crew.timezone) : null;
  const text = buildUpdateText({
    when: d.when,
    title: d.title,
    where,
    inNames: d.rsvps.filter((r) => r.status === "in").map((r) => r.name),
    maybeNames: d.rsvps.filter((r) => r.status === "maybe").map((r) => r.name),
    noAnswerNames: nudge ? d.rsvps.filter((r) => r.status === "invited").map((r) => r.name) : [],
    answerBy: open,
    coverage,
    costLine,
    rsvpUrl,
  });
  return { eventId: d.id, text, chat: d.chat, rsvpUrl };
}

export const draftChatUpdate = defineRead({
  name: "draft_chat_update",
  title: "Draft a chat update",
  description:
    "Paste-ready text for the event's group chat (who's in, maybes, who hasn't answered yet, what positions are needed, when RSVPs close) plus the chat link and label. nudge: false leaves out the names of people who haven't answered, for groups that find it pushy. details: false is just one short line (the game and when) and the link. With the admin scope, it ends with the event's own shared RSVP link, which every event has (also returned as rsvpUrl; the URL names the game, e.g. /r/week-4-vs-net-results-dec-10/<token>). ocaptain doesn't send it: post it with your own messaging connector, after the user approves.",
  scope: "read",
  input: z.object({
    eventId,
    nudge: z.boolean().default(true).describe("Name the people who haven't answered yet (default true)"),
    details: z
      .boolean()
      .default(true)
      .describe("Include the game details (who's in, needs, cost). false: one short line and the link"),
  }),
  async run(ctx, input): Promise<ChatUpdate> {
    const [b] = await loadEventBundles(ctx.db, ctx.crewId, { ids: [input.eventId], includeCancelled: true });
    if (!b) throw notFound("Event", "Use list_events to find event ids.");
    return chatUpdateFor(ctx, b, { nudge: input.nudge, details: input.details });
  },
});

export interface Recap {
  eventId: string;
  text: string;
  chat: { url: string; label: string } | null;
  /** A Venmo pay link for the first final charge, when the collector shares a Venmo handle. */
  payUrl: string | null;
  /** Charges still in draft: finalize them first (finalize_charge) so the recap has final amounts. */
  unfinalized: { chargeId: string; label: string }[];
  /** The next game in the same series, if any. */
  next: { eventId: string; when: string; title: string } | null;
}

export const draftRecap = defineRead({
  name: "draft_recap",
  title: "Draft a post-game recap",
  description:
    "Paste-ready after-game message for the group chat: how many played, what each person owes and how to pay (with a Venmo pay link when the collector shares one), the shared photo album link if the event or series has one, and the next game in the series with its RSVP link (admin). unfinalized lists draft charges: offer finalize_charge first so the amounts are final. ocaptain doesn't send it: post it with your own messaging connector after the user approves.",
  scope: "read",
  input: z.object({ eventId }),
  async run(ctx, input): Promise<Recap> {
    const [b] = await loadEventBundles(ctx.db, ctx.crewId, { ids: [input.eventId], includeCancelled: true });
    if (!b) throw notFound("Event", "Use list_events to find event ids.");
    if (b.ev.status === "cancelled")
      throw new CommandError("rejected", `${b.ev.title} was cancelled, so there's nothing to recap.`);
    const d = eventDetail(b, ctx.crew);
    const charges = await chargeViews(ctx, { eventId: d.id });
    const costLines = charges.flatMap((c): string[] => {
      if (c.status === "final") {
        const amounts = new Set(c.shares.filter((sh) => !sh.collector).map((sh) => sh.amount));
        const [each] = [...amounts];
        return [`${c.label} ${c.total}${amounts.size === 1 && each ? ` → ${each} each` : ""}`];
      }
      return c.estimate?.each ? [`${c.label} ${c.total} → est. ${c.estimate.each} each (not final yet)`] : [];
    });
    const first = charges.find((c) => c.status === "final") ?? charges[0];
    const payTo = first?.collector
      ? [first.collector.name, first.collector.paymentHandle].filter(Boolean).join(" · ")
      : null;
    const owing = first?.status === "final" ? first.shares.filter((sh) => !sh.paid && sh.amountCents > 0) : [];
    const amounts = new Set(owing.map((sh) => sh.amountCents));
    const payUrl =
      first && owing.length
        ? paymentLink(
            first.collector?.paymentHandle,
            amounts.size === 1 ? ([...amounts][0] ?? null) : null,
            `${d.title} ${first.label.toLowerCase()}`,
            ctx.crew.currency,
          )
        : null;
    const [nb] = b.ev.seriesId
      ? await loadEventBundles(ctx.db, ctx.crewId, {
          seriesId: b.ev.seriesId,
          from: new Date(Math.max(b.ev.startsAt.getTime() + 1, ctx.now.getTime())),
          limit: 1,
        })
      : [];
    const next = nb
      ? { eventId: nb.ev.id, when: formatWhen(nb.ev.startsAt, ctx.crew.timezone), title: nb.ev.title }
      : null;
    const text = buildRecapText({
      played: d.counts.in,
      costLines,
      payTo,
      payUrl,
      album: d.album,
      next: next && nb ? { when: `${next.when} · ${next.title}`, rsvpUrl: await rsvpUrlFor(ctx, nb) } : null,
    });
    return {
      eventId: d.id,
      text,
      chat: d.chat,
      payUrl,
      unfinalized: charges.filter((c) => c.status === "draft").map((c) => ({ chargeId: c.id, label: c.label })),
      next,
    };
  },
});
