/**
 * "Needs attention": the shared feed behind Home's attention card and the
 * agent tool `get_attention` (DESIGN §11.5). Pure: callers pass snapshots.
 */
import { computeCoverage } from "./coverage";
import { describeNeeds } from "./chatUpdate";
import type { FormatDef, LineupSystem } from "./formats";
import { summarizeShares, type ShareState } from "./money";
import type { Attendee } from "./types";

export const ATTENTION_KINDS = [
  "short_positions",
  "rsvp_deadline",
  "no_lineup",
  "unpaid",
  "charge_not_finalized",
] as const;
export type AttentionKind = (typeof ATTENTION_KINDS)[number];
export type Severity = "high" | "medium" | "low";

export interface EventSnapshot {
  id: string;
  title: string;
  startsAt: Date;
  endsAt?: Date | null;
  rsvpDeadline?: Date | null;
  status: "scheduled" | "cancelled";
  format: FormatDef;
  /** System of the primary lineup, if any. */
  system?: LineupSystem;
  attendees: readonly Attendee[];
  lineupCount: number;
  charges: readonly {
    id: string;
    label: string;
    status: "draft" | "final";
    shares: readonly ShareState[];
  }[];
}

export interface AttentionItem {
  kind: AttentionKind;
  severity: Severity;
  eventId: string;
  chargeId?: string;
  /** One sentence a person (or a morning brief) can read as-is. */
  title: string;
  detail: string;
  /** MCP tool names that resolve this item. */
  suggestedTools: string[];
}

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const SEVERITY_ORDER: Record<Severity, number> = { high: 0, medium: 1, low: 2 };

export interface AttentionOptions {
  horizonDays?: number;
  names?: (personId: string) => string;
}

export function computeAttention(
  now: Date,
  events: readonly EventSnapshot[],
  { horizonDays = 10, names = (id) => id }: AttentionOptions = {},
): AttentionItem[] {
  const t = now.getTime();
  const items: { item: AttentionItem; sortAt: number }[] = [];

  for (const ev of events) {
    if (ev.status === "cancelled") continue;
    const start = ev.startsAt.getTime();
    const end = ev.endsAt?.getTime() ?? start + 2 * HOUR;
    const upcoming = start >= t && start - t <= horizonDays * DAY;
    const within = (ms: number) => start >= t && start - t <= ms;
    const sev = (urgent: boolean): Severity => (urgent ? "high" : "medium");

    if (upcoming && ev.format.onCourt > 0) {
      const cov = computeCoverage(ev.format, ev.attendees, ev.system);
      // Further out than 3 days, only flag a definite shortage: still short even
      // if everyone who hasn't answered says yes. "Nobody's answered yet" isn't short.
      const soon = within(3 * DAY);
      const ifAllCome = computeCoverage(
        ev.format,
        ev.attendees.map((a) => (a.status === "invited" ? { ...a, status: "in" as const } : a)),
        ev.system,
      );
      if (cov.short && (soon || ifAllCome.short)) {
        const needs = describeNeeds(soon ? cov : ifAllCome);
        items.push({
          item: {
            kind: "short_positions",
            severity: sev(within(2 * DAY)),
            eventId: ev.id,
            title: `${ev.title} is short: ${needs.join(", ") || "not enough players"}`,
            detail: `${cov.inCount} in of ${cov.onCourt} on court.${
              soon ? "" : " Short even if everyone who hasn't answered comes."
            }`,
            suggestedTools: ["get_event", "set_rsvps", "suggest_lineup", "draft_chat_update"],
          },
          sortAt: start,
        });
      }
    }

    if (upcoming && ev.rsvpDeadline) {
      const dl = ev.rsvpDeadline.getTime();
      const unanswered = ev.attendees.filter((a) => a.status === "invited").length;
      if (dl >= t && dl - t <= 2 * DAY && unanswered > 0) {
        items.push({
          item: {
            kind: "rsvp_deadline",
            severity: sev(dl - t <= DAY),
            eventId: ev.id,
            title: `${ev.title}: RSVPs close soon`,
            detail: `${unanswered} ${unanswered === 1 ? "hasn't" : "haven't"} answered.`,
            suggestedTools: ["draft_chat_update", "set_rsvps"],
          },
          sortAt: dl,
        });
      }
    }

    const positional = ev.format.slots.some((s) => s.position !== null);
    if (positional && within(3 * DAY) && ev.lineupCount === 0) {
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
              title: `${ev.title} ${ch.label.toLowerCase()}: ${sum.unpaid.length} unpaid`,
              detail: `${sum.unpaid.map(names).join(", ")} still ${sum.unpaid.length === 1 ? "owes" : "owe"}.`,
              suggestedTools: ["get_money_summary", "draft_chat_update", "mark_paid"],
            },
            sortAt: start,
          });
        }
      } else if (end < t) {
        items.push({
          item: {
            kind: "charge_not_finalized",
            severity: "medium",
            eventId: ev.id,
            chargeId: ch.id,
            title: `${ev.title}: ${ch.label.toLowerCase()} isn't finalized`,
            detail: "The event is over. Finalize to lock what everyone owes.",
            suggestedTools: ["finalize_charge"],
          },
          sortAt: end,
        });
      }
    }
  }

  return items
    .sort((a, b) => SEVERITY_ORDER[a.item.severity] - SEVERITY_ORDER[b.item.severity] || a.sortAt - b.sortAt)
    .map(({ item }) => item);
}
