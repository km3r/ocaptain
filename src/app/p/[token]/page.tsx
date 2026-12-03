import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { cx, KindBadge, Skeleton } from "@/app/_ui/ui";
import { getPlayerView, type PlayerEvent, type PlayerMoneyLine } from "@/core/commands";
import { DEAD_LINK, playerSession } from "@/lib/player";
import { clientIp, overLimit } from "@/lib/rate-limit";
import { read } from "@/lib/run";
import { PlayerRsvp } from "./PlayerRsvp";

/** The token is the credential: no indexing, no Referer (also set as headers in next.config). */
export async function generateMetadata({ params }: PageProps<"/p/[token]">): Promise<Metadata> {
  const { token } = await params;
  return {
    title: "Your games",
    referrer: "no-referrer",
    robots: { index: false, follow: false },
    // Installing from here opens this link (src/app/p/[token]/manifest.webmanifest).
    manifest: `/p/${encodeURIComponent(token)}/manifest.webmanifest`,
    appleWebApp: { capable: true, title: "My games" },
  };
}

/** Player view (DESIGN §7, mockup "Player link"): my games, RSVP where allowed, what I owe. No login. */
export default function PlayerPage({ params }: PageProps<"/p/[token]">) {
  return (
    <main className="mx-auto flex w-full max-w-md flex-1 flex-col gap-3.5 px-4 pt-5 pb-8">
      <Suspense fallback={<Skeleton rows={3} />}>
        <PlayerContent params={params} />
      </Suspense>
    </main>
  );
}

async function PlayerContent({ params }: Pick<PageProps<"/p/[token]">, "params">) {
  const { token } = await params;
  await connection(); // Personal and time-dependent: always render at request time.
  const limited = await overLimit(["playerIp", await clientIp()]);
  if (limited)
    return (
      <section className="flex flex-col gap-2 py-10 text-center">
        <h1 className="font-display text-2xl font-bold">Slow down a little</h1>
        <p className="text-ink-2">{limited}</p>
      </section>
    );
  const session = await playerSession(token);
  if (!session)
    return (
      <section className="flex flex-col gap-2 py-10 text-center">
        <h1 className="font-display text-2xl font-bold">Link not working</h1>
        <p className="text-ink-2">{DEAD_LINK}</p>
      </section>
    );
  const v = await read(session.ctx, getPlayerView, { days: 14 });
  return (
    <>
      <header className="flex flex-col gap-1">
        <span className="text-[13px] font-semibold text-ink-2">{v.crewName}</span>
        <h1 className="font-display text-[30px] leading-tight font-bold tracking-tight">Hey {v.person.greeting}</h1>
        <p className="text-sm text-ink-2">
          Your games for the next two weeks. Bookmark this link. It’s just for you, so don’t share it.
        </p>
      </header>

      {v.money.lines.map((l) => (
        <MoneyLine key={l.chargeId} l={l} />
      ))}

      {v.events.length ? (
        v.events.map((e) => <EventCard key={e.id} e={e} token={token} />)
      ) : (
        <p className="rounded-2xl border border-line bg-surface p-4 text-sm text-ink-2">
          Nothing on the calendar for you in the next two weeks.
        </p>
      )}

      <a
        href={`/p/${token}/calendar.ics`}
        className="inline-flex min-h-11 items-center self-center text-sm font-semibold text-accent underline-offset-4 hover:underline"
      >
        Add all to my calendar
      </a>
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

function EventCard({ e, token }: { e: PlayerEvent; token: string }) {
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
          <PlayerRsvp token={token} eventId={e.id} title={e.title} status={e.myStatus} note={e.myNote} />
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
