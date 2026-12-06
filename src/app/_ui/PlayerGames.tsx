/**
 * A player's games and what they owe (DESIGN §7, mockup "Player link"). The
 * same view on a player link and on /me (ADR 0011): only who's answering differs.
 */
import { cx, KindBadge } from "@/app/_ui/ui";
import type { PlayerEvent, PlayerMoneyLine, PlayerView } from "@/core/commands";
import { googleCalendarFor } from "@/lib/calendar";
import { CopyHandle } from "./CopyText";
import { ClaimButton } from "./ClaimButton";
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
          Nothing on the calendar for you in the next two weeks.
        </p>
      )}
    </>
  );
}

function MoneyLine({ l, claim }: { l: PlayerMoneyLine; claim: RsvpBinding }) {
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

const STATUS_TEXT: Record<string, string> = {
  in: "In",
  maybe: "Maybe",
  out: "Out",
  waitlist: "on the waitlist",
  invited: "not answered yet",
};

/** One event card. Without `rsvp` (a shared link before anyone picks a name) it says how to answer instead. */
export function EventCard({ e, rsvp, icsHref }: { e: PlayerEvent; rsvp: RsvpBinding | null; icsHref: IcsHref }) {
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

      {!e.cancelled && (e.needs.length > 0 || e.spotsLeft !== null) && (
        <p className="text-[13px] font-semibold text-warn-ink">
          {[
            e.needs.length ? `Need: ${e.needs.join(", ")}` : null,
            e.spotsLeft === null
              ? null
              : e.spotsLeft === 0
                ? "Full, waitlist open"
                : `${e.spotsLeft} spot${e.spotsLeft === 1 ? "" : "s"} left`,
          ]
            .filter(Boolean)
            .join(" · ")}
        </p>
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

      {!e.cancelled && <AddToCalendar e={e} icsHref={icsHref} />}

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
