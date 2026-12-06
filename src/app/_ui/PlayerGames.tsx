/**
 * A player's games and what they owe (DESIGN §7, mockup "Player link"). The
 * same view on a player link and on /me (ADR 0011): only who's answering differs.
 */
import { cx, KindBadge } from "@/app/_ui/ui";
import type { PlayerEvent, PlayerMoneyLine, PlayerView } from "@/core/commands";
import { CopyHandle } from "./CopyText";
import { EmojiTile } from "./look";
import { PlayerRsvp, type RsvpBinding } from "./PlayerRsvp";

export function PlayerGames({ v, rsvp }: { v: PlayerView; rsvp: RsvpBinding }) {
  return (
    <>
      {v.money.lines.map((l) => (
        <MoneyLine key={l.chargeId} l={l} />
      ))}
      {v.events.length ? (
        v.events.map((e) => <EventCard key={e.id} e={e} rsvp={rsvp} />)
      ) : (
        <p className="rounded-2xl border border-line bg-surface p-4 text-sm text-ink-2">
          Nothing on the calendar for you in the next two weeks.
        </p>
      )}
    </>
  );
}

function MoneyLine({ l }: { l: PlayerMoneyLine }) {
  return (
    <section
      aria-label={l.kind === "owed" ? "You owe" : "Estimated cost"}
      className="flex items-center gap-3 rounded-2xl border border-warn-line bg-warn-tint px-4 py-3.5"
    >
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <h2 className="text-[13px] font-bold tracking-wide text-warn-ink uppercase">
          {l.kind === "owed" ? `You owe ${l.amount}` : l.amount}
        </h2>
        <span className="text-sm font-semibold text-warn-deep">{l.title}</span>
        <span className="text-sm text-warn-deep">{l.note}</span>
      </div>
      {l.collector?.paymentHandle && <CopyHandle handle={l.collector.paymentHandle} />}
    </section>
  );
}

const STATUS_TEXT: Record<string, string> = {
  in: "In",
  maybe: "Maybe",
  out: "Out",
  waitlist: "on the waitlist",
  invited: "not answered yet",
};

/**
 * One event card. Without `rsvp` (a shared link before anyone picks a name) it
 * says how to answer instead. `bare` leaves out the title block, for a page
 * whose header already shows this one event.
 */
export function EventCard({ e, rsvp, bare = false }: { e: PlayerEvent; rsvp: RsvpBinding | null; bare?: boolean }) {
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

      {e.canRsvp ? (
        <>
          {rsvp ? (
            <PlayerRsvp rsvp={rsvp} eventId={e.id} title={e.title} status={e.myStatus} note={e.myNote} />
          ) : (
            <p className="rounded-xl bg-accent-tint px-3 py-2.5 text-[13px] font-semibold text-accent-ink">
              Pick your name above to answer.
            </p>
          )}
          {e.rsvpCloses && <p className="text-xs text-muted">RSVPs close {e.rsvpCloses}</p>}
        </>
      ) : (
        <p className="rounded-xl bg-ground px-3 py-2.5 text-[13px] leading-snug text-ink-2">
          {e.rsvpMode === "organizer" && !e.cancelled && e.myStatus ? (
            <>
              The organizer tracks RSVPs for this one and has you as{" "}
              <strong className="text-ink">{STATUS_TEXT[e.myStatus] ?? e.myStatus}</strong>. Say so in the chat if that
              changes.
            </>
          ) : (
            e.blocked
          )}
        </p>
      )}

      {e.capacity && !e.cancelled ? (
        <Spots taken={e.counts.in} capacity={e.capacity} waitlist={e.counts.waitlist} />
      ) : null}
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
