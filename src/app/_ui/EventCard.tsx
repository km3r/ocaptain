import Link from "next/link";
import type { EventSummary } from "@/core/commands";
import { ShareButton } from "./CopyText";
import { btn, CoverageChips, KindBadge } from "./ui";

export function whereLine(e: Pick<EventSummary, "venue" | "court" | "opponent">) {
  return [e.venue?.name, e.court].filter(Boolean).join(" · ");
}

export function countLabel(e: EventSummary) {
  const parts = [`in`];
  if (e.coverage && e.coverage.onCourt > 0) parts.push(`need ${e.coverage.onCourt}`);
  if (e.capacity) parts.push(`cap ${e.capacity}`);
  if (e.counts.maybe) parts.push(`${e.counts.maybe} maybe`);
  if (e.counts.invited) parts.push(`${e.counts.invited} not answered`);
  return parts.join(" · ");
}

const DEFAULT_LENGTH_MS = 2 * 3600_000;

/** Over: past its end (or two hours after the start when it has none). */
export const hasEnded = (e: Pick<EventSummary, "startsAt" | "endsAt">, now: number) =>
  (e.endsAt ? Date.parse(e.endsAt) : Date.parse(e.startsAt) + DEFAULT_LENGTH_MS) < now;

/** `now` marks events that already ended today ("Ended") on lists that start at today. */
/** `share`: a ready-made chat update (draft_chat_update) for a one-tap Share (ideation review Q2). */
export function EventCard({
  e,
  now,
  share,
}: {
  e: EventSummary;
  now?: number;
  share?: { text: string; url: string | null } | null;
}) {
  const ended = now !== undefined && e.status !== "cancelled" && hasEnded(e, now);
  return (
    <article className="overflow-hidden rounded-2xl border border-line bg-surface">
      <Link href={`/events/${e.id}`} className="flex flex-col gap-2.5 px-4 pt-3.5 pb-3 hover:bg-ground/50">
        <div className="flex items-center justify-between gap-2">
          <KindBadge kind={e.kind} />
          <span className="text-[13px] font-semibold text-ink-2">{e.when}</span>
        </div>
        <div className="flex flex-col gap-0.5">
          <h3 className="font-display text-lg leading-tight font-semibold">
            {e.title}
            {e.status === "cancelled" && (
              <>
                {" "}
                <span className="ml-1 text-sm font-bold text-warn-ink">Cancelled</span>
              </>
            )}
            {ended && (
              <>
                {" "}
                <span className="ml-1 text-sm font-bold text-muted">Ended</span>
              </>
            )}
          </h3>
          {whereLine(e) && <p className="text-sm text-muted">{whereLine(e)}</p>}
        </div>
        <div className="flex items-center gap-2.5">
          <span className="font-display text-[22px] font-bold">{e.counts.in}</span>
          <span className="text-[13px] leading-tight text-ink-2">{countLabel(e)}</span>
        </div>
        {e.coverage &&
          (e.coverage.inCount === 0 && e.counts.invited > 0 ? (
            <p className="text-[13px] text-ink-2">No one&apos;s in yet. Coverage shows once people answer.</p>
          ) : (
            <CoverageChips coverage={e.coverage} />
          ))}
      </Link>
      {(e.chat || share || e.unpaidCount > 0 || e.lineupCount > 0) && (
        <div className="flex min-h-11 items-center justify-between gap-2 border-t border-line px-4 py-1">
          <span className="text-[13px] text-ink-2">
            {[
              e.unpaidCount > 0 && `${e.unpaidCount} unpaid`,
              e.lineupCount > 0 && `${e.lineupCount} lineup${e.lineupCount === 1 ? "" : "s"}`,
            ]
              .filter(Boolean)
              .join(" · ")}
          </span>
          <span className="flex items-center gap-1">
            {share && (
              <ShareButton text={share.text} url={share.url} label={`Share ${e.title}`} className={btn.quiet} />
            )}
            {e.chat && (
              <a href={e.chat.url} target="_blank" rel="noreferrer" className={btn.quiet}>
                {e.chat.label}
              </a>
            )}
          </span>
        </div>
      )}
    </article>
  );
}
