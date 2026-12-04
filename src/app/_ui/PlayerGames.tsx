/**
 * A player's games and what they owe (DESIGN §7, mockup "Player link"). The
 * same view on a player link and on /me (ADR 0011): only who's answering differs.
 */
import { cx, KindBadge } from "@/app/_ui/ui";
import type { PlayerEvent, PlayerMoneyLine, PlayerView } from "@/core/commands";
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
      className="flex items-center gap-3 rounded-2xl border border-[#fbd5b5] bg-[#fff4ea] px-4 py-3.5"
    >
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <h2 className="text-[13px] font-bold tracking-wide text-[#9a3412] uppercase">
          {l.kind === "owed" ? `You owe ${l.amount}` : l.amount}
        </h2>
        <span className="text-sm font-semibold text-[#7c2d12]">{l.title}</span>
        <span className="text-sm text-[#7c2d12]">{l.note}</span>
      </div>
      {l.collector?.paymentHandle && (
        <span className="inline-flex min-h-11 shrink-0 items-center rounded-xl bg-ink px-3.5 text-sm font-bold text-white">
          {l.collector.paymentHandle}
        </span>
      )}
    </section>
  );
}

const STATUS_TEXT: Record<string, string> = {
  in: "IN",
  maybe: "MAYBE",
  out: "OUT",
  waitlist: "ON THE WAITLIST",
  invited: "NOT ANSWERED YET",
};

/** One event card. Without `rsvp` (a shared link before anyone picks a name) it says how to answer instead. */
export function EventCard({ e, rsvp }: { e: PlayerEvent; rsvp: RsvpBinding | null }) {
  const counts = [
    `${e.counts.in}${e.capacity ? ` of ${e.capacity} spots` : " in"}`,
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
      <div className="flex items-center justify-between gap-2">
        <KindBadge kind={e.kind} />
        <span className="text-[13px] font-semibold text-ink-2">{e.when}</span>
      </div>
      <div>
        <h3 className="font-display text-lg font-bold">
          {e.cancelled && <span className="text-warn-ink">Cancelled: </span>}
          {e.title}
        </h3>
        {(e.where || e.opponent) && (
          <p className="text-sm text-muted">
            {[e.opponent && !e.title.includes(e.opponent) ? `vs ${e.opponent}` : null, e.where]
              .filter(Boolean)
              .join(" · ")}
            {e.mapUrl && (
              <>
                {" · "}
                <a href={e.mapUrl} target="_blank" rel="noreferrer" className="underline underline-offset-4">
                  Map
                </a>
              </>
            )}
          </p>
        )}
      </div>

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

      {e.whoIsIn.length > 0 && (
        <p className="text-[13px] text-ink-2">
          <span className="font-semibold">In:</span> {e.whoIsIn.join(", ")}
        </p>
      )}
      <div className="flex items-center justify-between gap-2 text-[13px] text-ink-2">
        <span className="min-w-0">{counts.join(" · ")}</span>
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
