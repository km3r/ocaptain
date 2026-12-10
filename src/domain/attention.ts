/**
 * "Needs attention": the shared feed behind Home's attention card and the
 * agent tool `get_attention` (DESIGN §11.5). Pure: callers pass snapshots.
 */
import { coverageFor, type Coverage } from "./coverage";
import { POSITION_LABELS, type FormatDef } from "./formats";
import { formatCents, summarizeShares, type ShareState } from "./money";
import type { Attendee } from "./types";

export const ATTENTION_KINDS = [
  "short_positions",
  "rsvp_deadline",
  "no_lineup",
  "unpaid",
  "charge_not_finalized",
  // Reminder drafts (ideation review M5): ocaptain decides when one is due and drafts it; people send it.
  "game_soon",
  "maybes_pending",
  "waitlist_spot",
  "payment_claimed",
  "recap_ready",
] as const;
export type AttentionKind = (typeof ATTENTION_KINDS)[number];
export type Severity = "high" | "medium" | "low";

/**
 * Reminders an organizer can dismiss for the crew (ADR 0021): low-severity nudges to post something. Problems
 * (short, unpaid, no lineup) and chases that can turn urgent (maybes, a spot opening) stay until they're fixed.
 */
export const DISMISSABLE_KINDS = ["game_soon", "recap_ready"] as const satisfies readonly AttentionKind[];
export type DismissableKind = (typeof DISMISSABLE_KINDS)[number];
export const isDismissable = (k: AttentionKind): k is DismissableKind =>
  (DISMISSABLE_KINDS as readonly AttentionKind[]).includes(k);

/** A reminder someone dismissed. It holds while the event still starts when it did; moving the game brings it back. */
export interface Dismissal {
  kind: DismissableKind;
  eventId: string;
  eventStartsAt: Date;
}

export interface EventSnapshot {
  id: string;
  title: string;
  startsAt: Date;
  endsAt?: Date | null;
  rsvpDeadline?: Date | null;
  status: "scheduled" | "cancelled";
  format: FormatDef;
  /** The single-middle house rule: coverage then also tries a single middle (DESIGN §5.1). */
  allowTypewriter?: boolean;
  attendees: readonly Attendee[];
  lineupCount: number;
  /**
   * There's somewhere to send a reminder: a chat link, or a shared RSVP link it's on. Reminder kinds
   * (game_soon, maybes_pending) only show then.
   */
  remindable?: boolean;
  capacity?: number | null;
  /** Waitlisted people, first in line first. */
  waitlist?: readonly string[];
  /** A shared photo album is linked (for the recap). */
  hasAlbum?: boolean;
  charges: readonly {
    id: string;
    label: string;
    status: "draft" | "final";
    shares: readonly ShareState[];
  }[];
}

/** A finalized season charge (on a series, not an event), e.g. a league fee. */
export interface SeriesChargeSnapshot {
  id: string;
  seriesId: string;
  seriesName: string;
  label: string;
  finalizedAt: Date | null;
  shares: readonly ShareState[];
}

export interface AttentionItem {
  kind: AttentionKind;
  severity: Severity;
  /** The event it's about; null for a season charge (then seriesId is set). */
  eventId: string | null;
  seriesId?: string;
  chargeId?: string;
  /** One sentence a person (or a morning brief) can read as-is. */
  title: string;
  detail: string;
  /** MCP tool names that resolve this item. */
  suggestedTools: string[];
  /** A reminder that dismiss_attention_item can put away for the crew (DISMISSABLE_KINDS). */
  dismissable: boolean;
}

/** Where a captain acts on an item: lineups, the charge's money page, the event's update or recap, or the record. */
export function attentionPath(a: Pick<AttentionItem, "kind" | "eventId" | "seriesId">): string {
  const base = a.eventId ? `/events/${a.eventId}` : `/series/${a.seriesId ?? ""}`;
  if (a.kind === "no_lineup" && a.eventId) return `${base}/lineups`;
  if (a.kind === "unpaid" || a.kind === "charge_not_finalized" || a.kind === "payment_claimed") return `${base}/money`;
  if (a.kind === "game_soon" || a.kind === "maybes_pending") return `${base}#update`;
  if (a.kind === "recap_ready") return `${base}#recap`;
  return base;
}

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const SEVERITY_ORDER: Record<Severity, number> = { high: 0, medium: 1, low: 2 };

export interface AttentionOptions {
  horizonDays?: number;
  names?: (personId: string) => string;
  /** Finalized season charges, checked for unpaid shares. */
  seriesCharges?: readonly SeriesChargeSnapshot[];
  /** For amounts in claims ("Jordan says they paid $12"). */
  currency?: string;
  /** Reminders the crew dismissed; left out while their event's start hasn't moved. */
  dismissed?: readonly Dismissal[];
}

/** "a", "a and b", "a, b and c" (or "or"). */
const joinList = (xs: readonly string[], last = "and") =>
  xs.length < 2 ? (xs[0] ?? "") : `${xs.slice(0, -1).join(", ")} ${last} ${xs.at(-1)}`;

/** "7 are in", "1 is in", "Nobody is in". */
const inWords = (n: number) => (n === 0 ? "Nobody is in" : `${n} ${n === 1 ? "is" : "are"} in`);

const plural = (n: number, one: string, many = `${one}s`) =>
  n === 1 ? `${/^[aeiou]/i.test(one) ? "an" : "a"} ${one}` : `${n} ${many}`;

/**
 * Plain words for what a game is short of (complexity review 5.1). Coverage counts first-choice positions,
 * so "7 in for 6 spots" can still be short a middle: the detail says why ("only Sam plays middle first")
 * and who could cover, instead of a count that reads like a contradiction.
 */
export function shortWords(
  cov: Coverage,
  attendees: readonly Attendee[],
): { title: string; why: string; detail: string } {
  const name = new Map(attendees.map((a) => [a.id, a.name]));
  const ins = attendees.filter((a) => a.status === "in");
  const needs: string[] = [];
  const whys: string[] = [];
  for (const p of cov.positions) {
    if (!p.short) continue;
    const label = POSITION_LABELS[p.position].toLowerCase();
    needs.push(plural(p.need - p.have, label));
    const first = ins.filter((a) => a.positions[0] === p.position).map((a) => a.name);
    const flex = p.flex.map((id) => name.get(id) ?? id);
    whys.push(
      (first.length
        ? `only ${joinList(first)} ${first.length === 1 ? "plays" : "play"} ${label} first`
        : `nobody plays ${label} first`) + (flex.length ? ` (${joinList(flex, "or")} can cover)` : ""),
    );
  }
  const headShort = cov.onCourt > 0 && cov.inCount < cov.onCourt;
  if (cov.anySlots?.short) needs.push(plural(cov.anySlots.need - cov.anySlots.have, "player"));
  else if (!needs.length && headShort) needs.push(plural(cov.onCourt - cov.inCount, "player"));

  const why = whys.join("; ");
  const count = headShort
    ? `${cov.inCount ? "Only " : ""}${inWords(cov.inCount)}${cov.inCount ? "" : " yet"}, and it takes ${cov.onCourt} on court`
    : inWords(cov.inCount);
  const detail = !why
    ? `${count}.`
    : headShort
      ? `${count}. ${why[0]?.toUpperCase()}${why.slice(1)}.`
      : `${count}, but ${why}.`;
  return { title: joinList(needs) || "players", why, detail };
}

/** Unpaid season fees turn urgent after this long. */
const SEASON_FEE_GRACE_DAYS = 14;

export function computeAttention(
  now: Date,
  events: readonly EventSnapshot[],
  { horizonDays = 10, names = (id) => id, seriesCharges = [], currency = "USD", dismissed = [] }: AttentionOptions = {},
): AttentionItem[] {
  const t = now.getTime();
  const items: { item: Omit<AttentionItem, "dismissable">; sortAt: number }[] = [];

  /** "Jordan says they paid $12": check, then mark paid (M7). */
  const claims = (
    charge: { id: string; label: string; shares: readonly ShareState[] },
    where: { eventId: string | null; seriesId?: string; title: string },
    sortAt: number,
  ) => {
    for (const sh of charge.shares) {
      if (sh.paidAt || !sh.claimedAt) continue;
      items.push({
        item: {
          kind: "payment_claimed",
          severity: "medium",
          eventId: where.eventId,
          ...(where.seriesId ? { seriesId: where.seriesId } : {}),
          chargeId: charge.id,
          title: `${names(sh.personId)} says they paid ${formatCents(sh.amountCents, currency)}`,
          detail: `${where.title} ${charge.label.toLowerCase()}: check, then mark it paid.`,
          suggestedTools: ["get_charge", "mark_paid"],
        },
        sortAt,
      });
    }
  };

  for (const ch of seriesCharges) {
    claims(ch, { eventId: null, seriesId: ch.seriesId, title: ch.seriesName }, ch.finalizedAt?.getTime() ?? t);
    const sum = summarizeShares(ch.shares);
    if (!sum.unpaid.length) continue;
    const since = ch.finalizedAt?.getTime() ?? t;
    items.push({
      item: {
        kind: "unpaid",
        severity: t - since > SEASON_FEE_GRACE_DAYS * DAY ? "high" : "medium",
        eventId: null,
        seriesId: ch.seriesId,
        chargeId: ch.id,
        title: `${ch.seriesName} ${ch.label.toLowerCase()}: ${sum.unpaid.length} still to pay`,
        detail: `${joinList(sum.unpaid.map(names))} ${sum.unpaid.length === 1 ? "owes" : "owe"}.`,
        suggestedTools: ["get_charge", "draft_who_owes", "mark_paid"],
      },
      sortAt: since,
    });
  }

  for (const ev of events) {
    // A cancelled event needs no players or lineup, but money already locked in is still owed.
    const cancelled = ev.status === "cancelled";
    const start = ev.startsAt.getTime();
    const end = ev.endsAt?.getTime() ?? start + 2 * HOUR;
    const upcoming = !cancelled && start >= t && start - t <= horizonDays * DAY;
    const within = (ms: number) => start >= t && start - t <= ms;
    const sev = (urgent: boolean): Severity => (urgent ? "high" : "medium");

    if (upcoming && ev.format.onCourt > 0) {
      const rule = { allowTypewriter: ev.allowTypewriter ?? false };
      const cov = coverageFor(ev.format, ev.attendees, rule).coverage;
      // Further out than 3 days, only flag a definite shortage: still short even
      // if everyone who hasn't answered says yes. "Nobody's answered yet" isn't short.
      const soon = within(3 * DAY);
      const allCome = ev.attendees.map((a) => (a.status === "invited" ? { ...a, status: "in" as const } : a));
      const ifAllCome = coverageFor(ev.format, allCome, rule).coverage;
      if (cov.short && (soon || ifAllCome.short)) {
        const short = soon ? shortWords(cov, ev.attendees) : shortWords(ifAllCome, allCome);
        items.push({
          item: {
            kind: "short_positions",
            severity: sev(within(2 * DAY)),
            eventId: ev.id,
            title: `${ev.title}: short ${short.title}`,
            detail: soon
              ? short.detail
              : `${inWords(cov.inCount)} so far. Even if everyone who hasn't answered comes, ${short.why || `it's short ${short.title}`}.`,
            suggestedTools: ["get_event", "set_rsvps", "suggest_lineup", "draft_chat_update"],
          },
          sortAt: start,
        });
      }
    }

    let deadlineItem = false;
    if (upcoming && ev.rsvpDeadline) {
      const dl = ev.rsvpDeadline.getTime();
      const unanswered = ev.attendees.filter((a) => a.status === "invited").length;
      if (dl >= t && dl - t <= 2 * DAY && unanswered > 0) {
        deadlineItem = true;
        items.push({
          item: {
            kind: "rsvp_deadline",
            severity: sev(dl - t <= DAY),
            eventId: ev.id,
            title: `${ev.title}: RSVPs close soon`,
            detail: `${unanswered} ${unanswered === 1 ? "person hasn't" : "people haven't"} answered yet.`,
            suggestedTools: ["draft_chat_update", "set_rsvps"],
          },
          sortAt: dl,
        });
      }
    }

    // Reminder drafts (M5). Chasing maybes and the silent first; a plain "see you tomorrow" otherwise.
    const pending = ev.attendees.filter((a) => a.status === "maybe" || a.status === "invited");
    const closes = Math.min(
      start,
      ev.rsvpDeadline && ev.rsvpDeadline.getTime() >= t ? ev.rsvpDeadline.getTime() : start,
    );
    if (upcoming && ev.remindable && pending.length && closes - t <= 2 * DAY && !deadlineItem) {
      const byName = (x: string, y: string) => x.localeCompare(y);
      const maybes = pending
        .filter((a) => a.status === "maybe")
        .map((a) => a.name)
        .sort(byName);
      const silent = pending
        .filter((a) => a.status === "invited")
        .map((a) => a.name)
        .sort(byName);
      items.push({
        item: {
          kind: "maybes_pending",
          severity: sev(closes - t <= DAY),
          eventId: ev.id,
          title: `${ev.title}: ${pending.length} ${pending.length === 1 ? "hasn't" : "haven't"} said yes or no`,
          detail: [
            maybes.length ? `Maybe: ${maybes.join(", ")}.` : null,
            silent.length ? `No answer: ${silent.join(", ")}.` : null,
          ]
            .filter(Boolean)
            .join(" "),
          suggestedTools: ["draft_chat_update", "set_rsvps"],
        },
        sortAt: closes,
      });
    } else if (upcoming && ev.remindable && within(DAY)) {
      const inCount = ev.attendees.filter((a) => a.status === "in").length;
      items.push({
        item: {
          kind: "game_soon",
          severity: "low",
          eventId: ev.id,
          title: `${ev.title} is coming up: send a reminder?`,
          detail: `${inWords(inCount)}. Copy a reminder for the chat.`,
          suggestedTools: ["draft_chat_update"],
        },
        sortAt: start,
      });
    }

    const inNow = ev.attendees.filter((a) => a.status === "in").length;
    const next = ev.waitlist?.[0];
    if (upcoming && ev.capacity && inNow < ev.capacity && next) {
      const open = ev.capacity - inNow;
      items.push({
        item: {
          kind: "waitlist_spot",
          severity: sev(within(2 * DAY)),
          eventId: ev.id,
          title: `${ev.title}: ${open === 1 ? "a spot" : `${open} spots`} opened`,
          detail: `${names(next)} is next on the waitlist. Move them in and tell them.`,
          suggestedTools: ["set_rsvps", "draft_chat_update"],
        },
        sortAt: start,
      });
    }

    for (const ch of ev.charges) if (ch.status === "final") claims(ch, { eventId: ev.id, title: ev.title }, start);

    // After the game, once its costs are final: the recap (M9).
    const recapWindow = !cancelled && end < t && t - end <= 2 * DAY;
    if (recapWindow && ev.charges.every((c) => c.status === "final") && (ev.charges.length > 0 || ev.hasAlbum)) {
      items.push({
        item: {
          kind: "recap_ready",
          severity: "low",
          eventId: ev.id,
          title: `${ev.title} is done: post a recap?`,
          detail: "Who played, what each owes and how to pay, and what's next.",
          suggestedTools: ["draft_recap"],
        },
        sortAt: end,
      });
    }

    const positional = ev.format.slots.some((s) => s.position !== null);
    if (!cancelled && positional && within(3 * DAY) && ev.lineupCount === 0) {
      items.push({
        item: {
          kind: "no_lineup",
          severity: sev(within(2 * DAY)),
          eventId: ev.id,
          title: `${ev.title} has no lineup yet`,
          detail: "Suggest one from who's in.",
          suggestedTools: ["suggest_lineup", "upsert_lineup"],
        },
        sortAt: start,
      });
    }

    for (const ch of ev.charges) {
      if (ch.status === "final") {
        const sum = summarizeShares(ch.shares);
        const relevant = start <= t + 7 * DAY;
        if (sum.unpaid.length && relevant) {
          items.push({
            item: {
              kind: "unpaid",
              severity: end < t ? "high" : "medium",
              eventId: ev.id,
              chargeId: ch.id,
              title: `${ev.title} ${ch.label.toLowerCase()}: ${sum.unpaid.length} still to pay`,
              detail: `${joinList(sum.unpaid.map(names))} ${sum.unpaid.length === 1 ? "owes" : "owe"}.`,
              suggestedTools: ["get_charge", "draft_who_owes", "mark_paid"],
            },
            sortAt: start,
          });
        }
      } else if (!cancelled && end < t) {
        items.push({
          item: {
            kind: "charge_not_finalized",
            severity: "medium",
            eventId: ev.id,
            chargeId: ch.id,
            title: `${ev.title}: ${ch.label.toLowerCase()} is still an estimate`,
            detail: "The game is over. Lock the amounts so everyone knows what they owe.",
            suggestedTools: ["finalize_charge"],
          },
          sortAt: end,
        });
      }
    }
  }

  const startOf = new Map(events.map((ev) => [ev.id, ev.startsAt.getTime()]));
  const gone = new Set(
    dismissed.filter((d) => startOf.get(d.eventId) === d.eventStartsAt.getTime()).map((d) => `${d.kind}:${d.eventId}`),
  );
  return items
    .filter(({ item }) => !gone.has(`${item.kind}:${item.eventId}`))
    .sort((a, b) => SEVERITY_ORDER[a.item.severity] - SEVERITY_ORDER[b.item.severity] || a.sortAt - b.sortAt)
    .map(({ item }) => ({ ...item, dismissable: isDismissable(item.kind) && item.eventId !== null }));
}
