/**
 * A player's games and what they owe (DESIGN §7, mockup "Player link"). The
 * same view on a player link and on /me (ADR 0011): only who's answering differs.
 */
import Link from "next/link";
import { cx, KindBadge } from "@/app/_ui/ui";
import { furtherThan, horizonWords, type Horizon } from "@/domain/horizon";
import type { PlayerEvent, PlayerMoneyLine, PlayerView } from "@/core/commands";
import { googleCalendarFor } from "@/lib/calendar";
import { CopyHandle } from "./CopyText";
import { ClaimButton } from "./ClaimButton";
import { EmojiTile } from "./look";
import { PlayerRsvp, type RsvpBinding } from "./PlayerRsvp";

/** Where one game's .ics lives for this viewer (a player link, a shared link, /me). */
export type IcsHref = (eventId: string) => string;

export function PlayerGames({
  v,
  rsvp,
  claim,
  icsHref,
}: {
  v: PlayerView;
  rsvp: RsvpBinding;
  /** "I sent it" (claim_paid): the action and who's asking, like `rsvp`. */
  claim: RsvpBinding;
  icsHref: IcsHref;
}) {
  return (
    <>
      {v.money.lines.map((l) => (
        <MoneyLine key={l.chargeId} l={l} claim={claim} />
      ))}
      {v.events.length ? (
        v.events.map((e) => <EventCard key={e.id} e={e} rsvp={rsvp} icsHref={icsHref} />)
      ) : (
        <p className="rounded-2xl border border-line bg-surface p-4 text-sm text-ink-2">
          Nothing on the calendar for you in {horizonWords(v.days)}.
        </p>
      )}
    </>
  );
}

/** "Showing the next 30 days · Show the next 3 months" (review 2026-12-10 #5). `href` gets the next step's days. */
export function FurtherOut({ days, href }: { days: Horizon; href: (days: Horizon) => string }) {
  const next = furtherThan(days);
  return (
    <p className="flex flex-wrap items-center justify-center gap-x-1.5 text-center text-[13px] text-ink-2">
      <span>Showing {horizonWords(days)}.</span>
      {next && (
        <Link
          href={href(next)}
          className="inline-flex min-h-11 items-center font-semibold text-accent underline underline-offset-4"
        >
          Show {horizonWords(next)}
        </Link>
      )}
    </p>
  );
}

/** What they owe or will owe. `crew` names the crew on a timeline of several (/me). */
export function MoneyLine({ l, claim, crew }: { l: PlayerMoneyLine; claim: RsvpBinding; crew?: string }) {
  return (
    <section
      aria-label={l.kind === "owed" ? "You owe" : "Estimated cost"}
      className="flex items-center gap-3 rounded-2xl border border-warn-line bg-warn-tint px-4 py-3.5"
    >
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        {crew && <span className="text-[13px] font-semibold text-warn-deep">{crew}</span>}
        <h2 className="text-[13px] font-bold tracking-wide text-warn-ink uppercase">
          {l.kind === "owed" ? `You owe ${l.amount}` : l.amount}
        </h2>
        <span className="text-sm font-semibold text-warn-deep">{l.title}</span>
        <span className="text-sm text-warn-deep">
          {l.claimedAt ? `You said you sent it. ${l.collector?.name ?? "Your organizer"} will mark it paid.` : l.note}
        </span>
        {l.kind === "owed" && <ClaimButton claim={claim} chargeId={l.chargeId} claimed={!!l.claimedAt} />}
      </div>
      <div className="flex shrink-0 flex-col items-stretch gap-1.5">
        {l.payUrl && (
          <a
            href={l.payUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex min-h-11 items-center justify-center rounded-xl bg-accent px-3.5 text-sm font-bold text-white"
          >
            Pay {l.amount} on Venmo
          </a>
        )}
        {l.collector?.paymentHandle && <CopyHandle handle={l.collector.paymentHandle} />}
      </div>
    </section>
  );
}

/**
 * One event card. Without `rsvp` (a shared link before anyone picks a name) it
 * says how to answer instead. `bare` leaves out the title block, for a page
 * whose header already shows this one event.
 */
export function EventCard({
  e,
  rsvp,
  icsHref,
  bare = false,
  crew,
  alsoThen = [],
}: {
  e: PlayerEvent;
  rsvp: RsvpBinding | null;
  icsHref: IcsHref;
  bare?: boolean;
  /** Which crew it's in, on a timeline of several (/me). */
  crew?: string;
  /** Other games they're going to at the same time (ADR 0017, Part B): information, never a warning. */
  alsoThen?: string[];
}) {
  const counts = [
    e.capacity ? null : `${e.counts.in} in`,
    e.counts.maybe ? `${e.counts.maybe} maybe` : null,
    e.counts.waitlist ? `${e.counts.waitlist} waitlist` : null,
    e.cost,
  ].filter(Boolean);
  return (
    <article
      className={cx(
        "flex flex-col gap-2.5 rounded-2xl border border-line bg-surface px-4 py-3.5",
        e.cancelled && "opacity-80",
      )}
    >
      {crew && <span className="-mb-1 text-[13px] font-semibold text-ink-2">{crew}</span>}
      {!bare && (
        <div className="flex gap-3">
          <EmojiTile emoji={e.cover} />
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <div className="flex items-center justify-between gap-2">
              <KindBadge kind={e.kind} />
              <span className="text-[13px] font-semibold text-ink-2">{e.when}</span>
            </div>
            <h3 className="font-display text-lg font-bold">
              {e.cancelled && <span className="text-warn-ink">Cancelled: </span>}
              {e.title}
            </h3>
            <EventWhere e={e} />
          </div>
        </div>
      )}
      {bare && e.cancelled && <p className="font-display text-lg font-bold text-warn-ink">Cancelled</p>}
      {alsoThen.map((line) => (
        <p key={line} className="text-[13px] text-ink-2">
          {line}
        </p>
      ))}

      {/* What the court still needs (Q6); how full it is shows in the spots meter below. */}
      {!e.cancelled && e.needs.length > 0 && (
        <p className="text-[13px] font-semibold text-warn-ink">Need: {e.needs.join(", ")}</p>
      )}

      {e.canRsvp ? (
        <>
          {rsvp ? (
            <PlayerRsvp
              rsvp={rsvp}
              eventId={e.id}
              title={e.title}
              status={e.myStatus}
              note={e.myNote}
              waitlistPlace={e.waitlistPlace}
            />
          ) : (
            <p className="rounded-xl bg-accent-tint px-3 py-2.5 text-[13px] font-semibold text-accent-ink">
              Pick your name above to answer.
            </p>
          )}
          {e.rsvpCloses && <p className="text-xs text-muted">RSVPs close {e.rsvpCloses}</p>}
        </>
      ) : (
        <p className="rounded-xl bg-ground px-3 py-2.5 text-[13px] leading-snug text-ink-2">{e.blocked}</p>
      )}

      {e.capacity && !e.cancelled ? (
        <Spots taken={e.counts.in} capacity={e.capacity} waitlist={e.counts.waitlist} />
      ) : null}
      {!e.cancelled && <AddToCalendar e={e} icsHref={icsHref} />}

      {e.whoIsIn.length > 0 && (
        <p className="text-[13px] text-ink-2">
          <span className="font-semibold">In:</span> {e.whoIsIn.join(", ")}
        </p>
      )}
      <div className="flex items-center justify-between gap-2 text-[13px] text-ink-2">
        <span className="min-w-0">{counts.join(" · ") || null}</span>
        {e.chat && (
          <a
            href={e.chat.url}
            target="_blank"
            rel="noreferrer"
            className="inline-flex min-h-11 shrink-0 items-center font-semibold text-accent"
          >
            {e.chat.label} chat
          </a>
        )}
      </div>
    </article>
  );
}

/**
 * One game into the phone's calendar (ideation review Q4): an .ics file (Apple, Outlook; it reminds an hour
 * before) or Google Calendar's own add form. Leads with "You're in" once someone has said they're coming.
 */
function AddToCalendar({ e, icsHref }: { e: PlayerEvent; icsHref: IcsHref }) {
  const coming = e.myStatus === "in" || e.myStatus === "maybe" || e.myStatus === "waitlist";
  const lead = e.myStatus === "in" ? "You’re in · " : e.myStatus === "maybe" ? "Maybe · " : "";
  return (
    <details className="text-[13px]" open={e.myStatus === "in"}>
      <summary
        className={cx(
          "flex min-h-11 cursor-pointer items-center font-semibold",
          coming ? "text-accent-ink" : "text-ink-2",
        )}
      >
        {lead}Add to calendar
      </summary>
      <div className="flex flex-wrap gap-2 pb-1">
        <a
          href={icsHref(e.id)}
          className="inline-flex min-h-11 items-center rounded-xl border border-line-strong px-3 font-semibold"
        >
          Apple / Outlook
        </a>
        <a
          href={googleCalendarFor(e)}
          target="_blank"
          rel="noreferrer"
          className="inline-flex min-h-11 items-center rounded-xl border border-line-strong px-3 font-semibold"
        >
          Google Calendar
        </a>
      </div>
    </details>
  );
}

/** Opponent, venue and map link, e.g. "vs Net Results · Rec Center · Map". */
export function EventWhere({ e, className }: { e: PlayerEvent; className?: string }) {
  if (!e.where && !e.opponent) return null;
  return (
    <p className={cx("text-sm text-muted", className)}>
      {[e.opponent && !e.title.includes(e.opponent) ? `vs ${e.opponent}` : null, e.where].filter(Boolean).join(" · ")}
      {e.mapUrl && (
        <>
          {" · "}
          <a href={e.mapUrl} target="_blank" rel="noreferrer" className="underline underline-offset-4">
            Map
          </a>
        </>
      )}
    </p>
  );
}

/**
 * How full an event is: the count in words, and a meter of filled and open
 * spots (blue = in, as everywhere). One segment per spot up to 16, else a bar.
 */
export function Spots({ taken, capacity, waitlist }: { taken: number; capacity: number; waitlist: number }) {
  const left = Math.max(capacity - taken, 0);
  const shown = Math.min(taken, capacity);
  return (
    <div className="flex flex-col gap-1.5">
      <p className="flex items-baseline gap-2 text-[13px] text-ink-2">
        <span className="font-display text-xl font-bold text-ink">
          {shown} of {capacity}
        </span>
        <span>
          {left ? `spots taken · ${left} left` : "spots taken · full"}
          {waitlist ? ` · ${waitlist} on the waitlist` : ""}
        </span>
      </p>
      <div aria-hidden="true" className="flex h-2 gap-1">
        {capacity <= 16 ? (
          Array.from({ length: capacity }, (_, i) => (
            <span
              key={i}
              className={cx("flex-1 rounded-full", i < shown ? "bg-accent" : "border border-dashed border-control")}
            />
          ))
        ) : (
          <span className="flex-1 overflow-hidden rounded-full border border-dashed border-control">
            <span className="block h-full rounded-full bg-accent" style={{ width: `${(shown / capacity) * 100}%` }} />
          </span>
        )}
      </div>
    </div>
  );
}
