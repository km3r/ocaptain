/**
 * merge_people (ADR 0023): one human on a crew's list twice becomes one person. Consequential: the preview
 * names everything that moves, and the merge can't be undone (the preview says so). Pure rules live in
 * src/domain/merge.ts; this loads the rows, explains the plan and applies it in one transaction.
 */
import { createHash } from "node:crypto";
import { and, eq, inArray, or, sql } from "drizzle-orm";
import { z } from "zod";
import { formatCents } from "@/domain/money";
import {
  mergeDetails,
  planLinks,
  planRosters,
  planRsvps,
  planShares,
  planSlots,
  type CombinedShare,
  type FilledField,
} from "@/domain/merge";
import type { RsvpStatus } from "@/domain/types";
import * as s from "@/db/schema";
import { canonicalJson } from "../confirm";
import { CommandError, defineConsequential, requireScope, type RunContext } from "./core";
import { bumpRowVersion, resolvePerson, type PersonRow } from "./resolve";
import { personRef } from "./schemas";
import { personView, type PersonView } from "./views";

const FIELD_LABEL: Record<FilledField, string> = {
  nickname: "nickname",
  positions: "positions",
  phone: "phone",
  paymentHandle: "payment handle",
  notes: "notes",
};

const STATUS_WORD: Record<RsvpStatus, string> = {
  in: "in",
  maybe: "maybe",
  out: "out",
  invited: "not answered",
  waitlist: "waitlist",
};

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** What merge_people will do: ids for apply, `lines` for people. */
export interface MergePreview {
  keep: { id: string; name: string };
  duplicate: { id: string; name: string };
  rsvps: {
    move: string[];
    replace: string[];
    drop: string[];
    /** Events both answered for: whose answer stays. */
    conflicts: { eventId: string; title: string; kept: string; status: RsvpStatus }[];
  };
  rosters: { move: string[]; drop: string[]; promote: string[] };
  lineups: {
    move: { lineupId: string; slotKey: string }[];
    clear: { lineupId: string; slotKey: string }[];
  };
  money: { moveShares: string[]; combine: CombinedShare[]; collects: string[] };
  details: { filled: FilledField[] };
  links: {
    accountMoves: boolean;
    linkMoves: boolean;
    linkStops: boolean;
    feedMoves: boolean;
    feedStops: boolean;
    restores: boolean;
  };
  devices: number;
  undoable: false;
  /** One line per change, for the confirm screen. */
  lines: string[];
}

export interface MergeResult {
  person: PersonView;
  removed: { id: string; name: string };
}

async function loadMerge(ctx: RunContext, input: { keep: string; duplicate: string }) {
  const [keep, dup] = await Promise.all([
    resolvePerson(ctx.db, ctx.crewId, input.keep),
    resolvePerson(ctx.db, ctx.crewId, input.duplicate),
  ]);
  if (keep.id === dup.id)
    throw new CommandError("invalid_input", `That's ${keep.name} twice. Pick the other person to merge in.`);
  const ids = [keep.id, dup.id];

  const rsvps = await ctx.db
    .select({ r: s.rsvps, title: s.events.title })
    .from(s.rsvps)
    .innerJoin(s.events, eq(s.events.id, s.rsvps.eventId))
    .where(and(eq(s.events.crewId, ctx.crewId), inArray(s.rsvps.personId, ids)));
  const roster = await ctx.db
    .select({ r: s.seriesRoster, name: s.series.name })
    .from(s.seriesRoster)
    .innerJoin(s.series, eq(s.series.id, s.seriesRoster.seriesId))
    .where(and(eq(s.series.crewId, ctx.crewId), inArray(s.seriesRoster.personId, ids)));
  // Lineups (event plans and series templates) that hold either person, in this crew.
  const slots = await ctx.db
    .select({
      slot: s.lineupSlots,
      lineup: s.lineups.name,
      event: s.events.title,
      series: s.series.name,
    })
    .from(s.lineupSlots)
    .innerJoin(s.lineups, eq(s.lineups.id, s.lineupSlots.lineupId))
    .leftJoin(s.events, eq(s.events.id, s.lineups.eventId))
    .leftJoin(s.series, eq(s.series.id, s.lineups.seriesId))
    .where(
      and(inArray(s.lineupSlots.personId, ids), or(eq(s.events.crewId, ctx.crewId), eq(s.series.crewId, ctx.crewId))),
    );
  const shares = await ctx.db
    .select({ sh: s.chargeShares, c: s.charges, event: s.events.title, series: s.series.name })
    .from(s.chargeShares)
    .innerJoin(s.charges, eq(s.charges.id, s.chargeShares.chargeId))
    .leftJoin(s.events, eq(s.events.id, s.charges.eventId))
    .leftJoin(s.series, eq(s.series.id, s.charges.seriesId))
    .where(and(eq(s.charges.crewId, ctx.crewId), inArray(s.chargeShares.personId, ids)));
  const collects = await ctx.db
    .select({ c: s.charges, event: s.events.title, series: s.series.name })
    .from(s.charges)
    .leftJoin(s.events, eq(s.events.id, s.charges.eventId))
    .leftJoin(s.series, eq(s.series.id, s.charges.seriesId))
    .where(and(eq(s.charges.crewId, ctx.crewId), eq(s.charges.collectorPersonId, dup.id)));
  const [devices] = await ctx.db
    .select({ n: sql<number>`count(*)` })
    .from(s.pushSubscriptions)
    .where(and(eq(s.pushSubscriptions.crewId, ctx.crewId), eq(s.pushSubscriptions.personId, dup.id)));
  return { keep, dup, rsvps, roster, slots, shares, collects, devices: devices?.n ?? 0 };
}

const chargeTitle = (c: { label: string }, event: string | null, series: string | null) =>
  `${c.label} (${event ?? series ?? "no event"})`;

function linksOf(p: PersonRow) {
  return {
    userId: p.userId,
    playerToken: p.playerToken,
    calendarToken: p.calendarToken,
    archived: p.archivedAt !== null,
  };
}

async function planMerge(ctx: RunContext, input: { keep: string; duplicate: string }) {
  const m = await loadMerge(ctx, input);
  const { keep, dup } = m;
  const K = keep.name;
  const D = dup.name === keep.name ? `the other ${dup.name}` : dup.name;
  const money = (n: number) => formatCents(n, ctx.crew.currency);

  const links = planLinks(linksOf(keep), linksOf(dup));
  if (!links.ok)
    throw new CommandError(
      "rejected",
      `${K} and ${D} each have their own account, so they may be two people. If they're really one, unlink the account that isn't theirs first.`,
      undefined,
      `Use unlink_account on whichever of "${keep.id}" or "${dup.id}" has the wrong account, then merge again.`,
    );

  const mine = <T extends { personId: string }>(rows: T[], id: string) => rows.filter((r) => r.personId === id);
  const rsvpRows = m.rsvps.map((x) => x.r);
  const rsvps = planRsvps(mine(rsvpRows, keep.id), mine(rsvpRows, dup.id));
  const rosterRows = m.roster.map((x) => x.r);
  const rosters = planRosters(mine(rosterRows, keep.id), mine(rosterRows, dup.id));
  const slots = planSlots(
    m.slots.map((x) => x.slot),
    keep.id,
    dup.id,
  );
  const shareRows = m.shares.map((x) => x.sh);
  const shares = planShares(mine(shareRows, keep.id), mine(shareRows, dup.id));

  const titleOfCharge = new Map(
    [...m.shares, ...m.collects].map((x) => [x.c.id, chargeTitle(x.c, x.event, x.series)] as const),
  );
  if (shares.refuse.length) {
    const titles = shares.refuse.map((id) => titleOfCharge.get(id) ?? "a charge");
    throw new CommandError(
      "rejected",
      `${K} and ${D} both have a share of ${titles.join(" and ")}, and only one of them is paid. One line can't be half paid, so nothing was merged. Re-split ${shares.refuse.length === 1 ? "it" : "them"} without the unpaid share (paid shares stay as they are), then merge.`,
      { chargeIds: shares.refuse },
      "Use resplit_charge with `people` leaving out whichever of the two has the unpaid share, then call merge_people again.",
    );
  }
  if (shares.move.length || shares.combine.length || m.collects.length)
    requireScope(ctx, "money", "Merging people who have charge shares");

  const details = mergeDetails(keep, dup);
  const titleOfEvent = new Map(m.rsvps.map((x) => [x.r.eventId, x.title] as const));
  const statusOf = new Map(m.rsvps.map((x) => [`${x.r.personId}:${x.r.eventId}`, x.r.status] as const));
  const conflicts = [
    ...rsvps.replace.map((e) => ({ eventId: e, kept: D, status: statusOf.get(`${dup.id}:${e}`) })),
    ...rsvps.drop.map((e) => ({ eventId: e, kept: K, status: statusOf.get(`${keep.id}:${e}`) })),
  ].map((c) => ({ ...c, title: titleOfEvent.get(c.eventId) ?? "a game", status: c.status ?? ("invited" as const) }));
  const lineupName = new Map(
    m.slots.map((x) => [x.slot.lineupId, `${x.lineup} (${x.event ?? `${x.series ?? ""} starting lineup`})`] as const),
  );
  const seriesName = new Map(m.roster.map((x) => [x.r.seriesId, x.name] as const));
  const shareOf = new Map(m.shares.filter((x) => x.sh.personId === dup.id).map((x) => [x.sh.chargeId, x.sh] as const));

  const lines: string[] = [];
  const answers = rsvps.move.length + rsvps.replace.length + rsvps.drop.length;
  if (answers) lines.push(`${plural(answers, "RSVP")} of ${D}’s ${answers === 1 ? "becomes" : "become"} ${K}’s.`);
  for (const c of conflicts)
    lines.push(`${c.title}: both answered; keeps ${c.kept}’s later answer (${STATUS_WORD[c.status]}).`);
  if (rosters.move.length)
    lines.push(`Joins the roster of ${rosters.move.map((id) => seriesName.get(id) ?? "a series").join(", ")}.`);
  for (const id of rosters.drop)
    lines.push(
      `${seriesName.get(id) ?? "A series"}: on the roster once${rosters.promote.includes(id) ? ", as a regular" : ""}.`,
    );
  if (slots.move.length) lines.push(`${plural(slots.move.length, "lineup spot")} move to ${K}.`);
  for (const x of slots.clear)
    lines.push(
      `${lineupName.get(x.lineupId) ?? "A lineup"}: ${K} is already in it, so ${D}’s ${x.slotKey} spot is left empty.`,
    );
  for (const id of shares.move) {
    const sh = shareOf.get(id);
    if (sh)
      lines.push(
        `${titleOfCharge.get(id) ?? "A charge"}: ${D}’s share of ${money(sh.amountCents)}${sh.paidAt ? " (paid)" : ""} becomes ${K}’s.`,
      );
  }
  for (const c of shares.combine)
    lines.push(
      `${titleOfCharge.get(c.chargeId) ?? "A charge"}: they had two shares, now one line of ${money(c.amountCents)} (${money(c.keepCents)} + ${money(c.dupCents)}), ${c.paid ? "paid" : "unpaid"}.${c.paid ? "" : ` Re-split it after if ${K} should pay once.`}`,
    );
  if (m.collects.length)
    lines.push(
      `${K} collects ${m.collects.map((x) => titleOfCharge.get(x.c.id) ?? x.c.label).join(", ")} instead of ${D}.`,
    );
  if (details.filled.length)
    lines.push(`Fills in ${K}’s ${details.filled.map((f) => FIELD_LABEL[f]).join(", ")} from ${D}.`);
  if (links.accountMoves) lines.push(`${D}’s account is linked to ${K} instead.`);
  if (links.linkMoves) lines.push(`${D}’s private link keeps working, as ${K}’s.`);
  if (links.linkStops) lines.push(`${D}’s private link stops working; ${K}’s stays.`);
  if (links.feedMoves) lines.push(`${D}’s calendar feed keeps working, as ${K}’s.`);
  if (links.feedStops) lines.push(`${D}’s calendar feed stops updating; ${K}’s stays.`);
  if (m.devices) lines.push(`Notifications on ${plural(m.devices, "device")} go to ${K}.`);
  if (links.restores) lines.push(`${K} was archived and comes back to the list.`);
  lines.push(`${D} is then removed. A merge can’t be undone.`);

  const changes: MergePreview = {
    keep: { id: keep.id, name: keep.name },
    duplicate: { id: dup.id, name: dup.name },
    rsvps: { ...rsvps, conflicts },
    rosters,
    lineups: slots,
    money: { moveShares: shares.move, combine: shares.combine, collects: m.collects.map((x) => x.c.id) },
    details: { filled: details.filled },
    links: {
      accountMoves: links.accountMoves,
      linkMoves: links.linkMoves,
      linkStops: links.linkStops,
      feedMoves: links.feedMoves,
      feedStops: links.feedStops,
      restores: links.restores,
    },
    devices: m.devices,
    undoable: false,
    lines,
  };
  // Bound to everything the merge would do, so any change in between (a new RSVP, a payment) needs a new preview.
  const targetVersion = createHash("sha256")
    .update(`${keep.version}:${dup.version}:${canonicalJson(changes)}`)
    .digest("base64url")
    .slice(0, 16);
  return { m, links, details, changes, targetVersion, D };
}

const bump = async (
  ctx: RunContext,
  table: typeof s.events | typeof s.lineups | typeof s.charges | typeof s.series,
  ids: readonly string[],
) => {
  if (ids.length)
    await ctx.db
      .update(table)
      .set({ version: sql`${table.version} + 1` })
      .where(inArray(table.id, [...new Set(ids)]));
};

export const mergePeople = defineConsequential({
  name: "merge_people",
  title: "Merge two people",
  description:
    'One human on the list twice ("Sam" and "Sam R"): merge `duplicate` into `keep`. The kept person\'s name and details stay (blanks are filled from the duplicate); the duplicate\'s RSVPs, lineup spots, rosters, charge shares, collected charges, private link, calendar feed, account and notification devices move to them; then the duplicate is removed. Where both answered one event, the later answer stays. Two shares of one charge become one line with both amounts (refused if only one is paid). Refused if each is linked to a different account. Not undoable. Without confirmToken this previews every change (`lines`); call again with the token to merge. Needs `money` too when shares or collected charges move.',
  scope: "admin",
  destructive: true,
  input: z.object({
    keep: personRef.describe("The person to keep (id or name)"),
    duplicate: personRef.describe(
      "The extra row for the same human, merged in and then removed (id; archived people too)",
    ),
  }),
  async plan(ctx, input) {
    const { changes, targetVersion, D } = await planMerge(ctx, input);
    return {
      targetVersion,
      changes,
      summary: `Merge ${D} into ${changes.keep.name}: one person, with both histories. This can’t be undone.`,
    };
  },
  async apply(ctx, input) {
    // Re-plan inside the transaction: the token already proved it matches what was previewed.
    const { m, links, details, changes, D } = await planMerge(ctx, input);
    const { keep, dup } = m;
    if (!links.ok) throw new Error("unreachable: planMerge refuses two accounts");

    await bumpRowVersion(ctx.db, s.people, keep, { label: keep.name, reread: "get_person" });
    // Free the unique account, link and feed values before the kept person takes them.
    await ctx.db
      .update(s.people)
      .set({ userId: null, playerToken: null, calendarToken: null })
      .where(and(eq(s.people.id, dup.id), eq(s.people.crewId, ctx.crewId)));

    // RSVPs: the duplicate's answer replaces, or gives way to, the kept person's.
    const r = changes.rsvps;
    if (r.replace.length)
      await ctx.db.delete(s.rsvps).where(and(eq(s.rsvps.personId, keep.id), inArray(s.rsvps.eventId, r.replace)));
    if (r.drop.length)
      await ctx.db.delete(s.rsvps).where(and(eq(s.rsvps.personId, dup.id), inArray(s.rsvps.eventId, r.drop)));
    if (r.move.length || r.replace.length)
      await ctx.db
        .update(s.rsvps)
        .set({ personId: keep.id })
        .where(and(eq(s.rsvps.personId, dup.id), inArray(s.rsvps.eventId, [...r.move, ...r.replace])));
    await bump(ctx, s.events, [...r.move, ...r.replace, ...r.drop]);

    // Rosters.
    const ro = changes.rosters;
    if (ro.drop.length)
      await ctx.db
        .delete(s.seriesRoster)
        .where(and(eq(s.seriesRoster.personId, dup.id), inArray(s.seriesRoster.seriesId, ro.drop)));
    if (ro.promote.length)
      await ctx.db
        .update(s.seriesRoster)
        .set({ role: "regular" })
        .where(and(eq(s.seriesRoster.personId, keep.id), inArray(s.seriesRoster.seriesId, ro.promote)));
    if (ro.move.length)
      await ctx.db
        .update(s.seriesRoster)
        .set({ personId: keep.id })
        .where(and(eq(s.seriesRoster.personId, dup.id), inArray(s.seriesRoster.seriesId, ro.move)));
    await bump(ctx, s.series, [...ro.move, ...ro.drop]);

    // Lineup spots.
    const l = changes.lineups;
    for (const x of l.clear)
      await ctx.db
        .delete(s.lineupSlots)
        .where(and(eq(s.lineupSlots.lineupId, x.lineupId), eq(s.lineupSlots.slotKey, x.slotKey)));
    for (const x of l.move)
      await ctx.db
        .update(s.lineupSlots)
        .set({ personId: keep.id })
        .where(and(eq(s.lineupSlots.lineupId, x.lineupId), eq(s.lineupSlots.slotKey, x.slotKey)));
    await bump(
      ctx,
      s.lineups,
      [...l.move, ...l.clear].map((x) => x.lineupId),
    );

    // Money: shares move as they are; two shares of one charge become one line with both amounts (ADR 0003).
    const mo = changes.money;
    for (const c of mo.combine) {
      await ctx.db
        .update(s.chargeShares)
        .set({ amountCents: c.amountCents, ...(c.paid ? {} : { claimedAt: c.claimedAt }) })
        .where(and(eq(s.chargeShares.chargeId, c.chargeId), eq(s.chargeShares.personId, keep.id)));
      await ctx.db
        .delete(s.chargeShares)
        .where(and(eq(s.chargeShares.chargeId, c.chargeId), eq(s.chargeShares.personId, dup.id)));
    }
    if (mo.moveShares.length)
      await ctx.db
        .update(s.chargeShares)
        .set({ personId: keep.id })
        .where(and(eq(s.chargeShares.personId, dup.id), inArray(s.chargeShares.chargeId, mo.moveShares)));
    if (mo.collects.length)
      await ctx.db
        .update(s.charges)
        .set({ collectorPersonId: keep.id })
        .where(and(eq(s.charges.crewId, ctx.crewId), eq(s.charges.collectorPersonId, dup.id)));
    await bump(ctx, s.charges, [...mo.moveShares, ...mo.combine.map((c) => c.chargeId), ...mo.collects]);

    // Devices, queued notifications, who did what, and invites that named the duplicate.
    await ctx.db
      .update(s.pushSubscriptions)
      .set({ personId: keep.id })
      .where(and(eq(s.pushSubscriptions.crewId, ctx.crewId), eq(s.pushSubscriptions.personId, dup.id)));
    await ctx.db
      .update(s.pushDeliveries)
      .set({ personId: keep.id })
      .where(and(eq(s.pushDeliveries.crewId, ctx.crewId), eq(s.pushDeliveries.personId, dup.id)));
    await ctx.db
      .update(s.activity)
      .set({ actorPersonId: keep.id })
      .where(and(eq(s.activity.crewId, ctx.crewId), eq(s.activity.actorPersonId, dup.id)));
    await ctx.db
      .update(s.crewPlayerInvites)
      .set({ personId: links.userId ? null : keep.id })
      .where(and(eq(s.crewPlayerInvites.crewId, ctx.crewId), eq(s.crewPlayerInvites.personId, dup.id)));

    // The kept person: their details with blanks filled, the account, link and feed, active if either was.
    const [merged] = await ctx.db
      .update(s.people)
      .set({
        ...details.patch,
        userId: links.userId,
        playerToken: links.playerToken,
        calendarToken: links.calendarToken,
        archivedAt: links.archived ? keep.archivedAt : null,
      })
      .where(and(eq(s.people.id, keep.id), eq(s.people.crewId, ctx.crewId)))
      .returning();
    if (!merged) throw new Error("update returned no row");
    await ctx.db.delete(s.people).where(and(eq(s.people.id, dup.id), eq(s.people.crewId, ctx.crewId)));

    const moved = [
      plural(r.move.length + r.replace.length + r.drop.length, "RSVP"),
      l.move.length || l.clear.length ? plural(l.move.length, "lineup spot") : null,
      mo.moveShares.length || mo.combine.length
        ? plural(mo.moveShares.length + mo.combine.length, "charge share")
        : null,
    ].filter(Boolean);
    return {
      result: { person: personView(merged, ctx), removed: { id: dup.id, name: dup.name } } satisfies MergeResult,
      summary: `Merged ${D} into ${keep.name} (${moved.join(", ")})`,
    };
  },
});
