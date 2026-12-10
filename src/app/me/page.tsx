import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense, type ReactNode } from "react";
import { PushProvider, PushToggle } from "@/app/_ui/PushToggle";
import { pushPitch } from "@/app/_ui/voice";
import { PUSH_KIND_LABELS, pushConfig } from "@/core/push";
import {
  myAccountCalendarAction,
  myAccountPushAction,
  myClaimAction,
  myRsvpAction,
  signOutAction,
  unlinkMeAction,
} from "@/app/actions";
import { CalendarSubscribe } from "@/app/_ui/CalendarSubscribe";
import { EventCard, FurtherOut, MoneyLine } from "@/app/_ui/PlayerGames";
import { DEFAULT_HORIZON, horizonFrom, horizonWords } from "@/domain/horizon";
import { btn, cx, Skeleton } from "@/app/_ui/ui";
import { labelCrews, listMemberships } from "@/core/account";
import { accountCalendarFeed, getProfile, listMyInvites } from "@/core/community";
import { getPlayerView, type PlayerEvent } from "@/core/commands";
import { findClashes } from "@/domain/clash";
import { db } from "@/db/client";
import { read } from "@/lib/run";
import { myPlayers, requirePlayer, requireUser } from "@/lib/session";
import { InviteCard } from "./InviteCard";

export const metadata: Metadata = { title: "My games", robots: { index: false, follow: false } };

/**
 * My games (ADR 0011, ADR 0017 Part B): one timeline of every crew this account plays in, each game as
 * that crew's player link shows it (same player actor and rules), with a note where two overlap. Invites
 * from captains on top; one calendar feed and one notification switch for all crews.
 */
export default function MyGames({ searchParams }: PageProps<"/me">) {
  return (
    <main className="mx-auto flex w-full max-w-md flex-1 flex-col gap-3.5 px-4 pt-5 pb-8">
      <Suspense fallback={<Skeleton rows={3} />}>
        <MyGamesContent searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

interface Game {
  e: PlayerEvent;
  personId: string;
  crewId: string;
  crew: string;
}

/** "7:00 pm" from "Thu 12/10 · 7:00 pm" (the one display format, in the game's crew time zone). */
const timeOf = (when: string) => when.split(" · ").pop() ?? when;

async function MyGamesContent({ searchParams }: { searchParams: PageProps<"/me">["searchParams"] }) {
  await connection(); // Personal and time-dependent.
  const user = await requireUser();
  const sp = await searchParams;
  const only = typeof sp.crew === "string" ? sp.crew : null;
  const days = horizonFrom(sp.days);
  const [players, memberships, invites, profile, feedUrl] = await Promise.all([
    myPlayers(user.id),
    listMemberships(db(), user.id),
    listMyInvites(db(), user.id),
    getProfile(db(), user.id),
    accountCalendarFeed(db(), user.id).catch(() => null),
  ]);
  const labels = await labelCrews(
    db(),
    user.id,
    players.map((p) => ({ crewId: p.crewId, name: p.crewName })),
  );
  const views = await Promise.all(
    players.map(async (p) => {
      const { ctx } = await requirePlayer(p.personId);
      return { p, v: await read(ctx, getPlayerView, { days }) };
    }),
  );
  const several = players.length > 1;
  const crewOf = (crewId: string, fallback: string) => labels.get(crewId) ?? fallback;

  const games: Game[] = views
    .flatMap(({ p, v }) =>
      v.events.map((e) => ({ e, personId: p.personId, crewId: p.crewId, crew: crewOf(p.crewId, p.crewName) })),
    )
    .sort((a, z) => a.e.startsAt.localeCompare(z.e.startsAt));
  const clashes = findClashes(
    games.map((g) => ({
      key: g.e.id,
      start: new Date(g.e.startsAt),
      end: g.e.endsAt ? new Date(g.e.endsAt) : null,
      going: g.e.myStatus === "in" || g.e.myStatus === "maybe" || g.e.myStatus === "waitlist",
      cancelled: g.e.cancelled,
    })),
  );
  const byId = new Map(games.map((g) => [g.e.id, g]));
  const alsoThen = (id: string) =>
    (clashes.get(id) ?? []).flatMap((other) => {
      const o = byId.get(other);
      return o ? [`Also ${timeOf(o.e.when)}: ${several ? `${o.crew} · ` : ""}${o.e.title}`] : [];
    });
  const shown = only ? games.filter((g) => g.crewId === only) : games;
  const money = views
    .filter(({ p }) => !only || p.crewId === only)
    .flatMap(({ p, v }) => v.money.lines.map((l) => ({ l, personId: p.personId, crew: crewOf(p.crewId, p.crewName) })));
  const pushKinds = [...new Set(views.flatMap(({ v }) => v.pushKinds))];
  const push = pushConfig();
  const first = profile.displayName.split(/\s+/)[0] || profile.displayName;

  const content = (
    <>
      <header className="flex items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h1 className="font-display text-[30px] leading-tight font-bold tracking-tight">Hey {first}</h1>
          <p className="text-sm text-ink-2">Your games for {horizonWords(days)}.</p>
        </div>
        <div className="flex shrink-0 flex-col items-end gap-2">
          <Link href="/me/profile" className={`${btn.secondary} whitespace-nowrap`}>
            Profile
          </Link>
          {memberships.length > 0 && (
            <Link href="/" className={`${btn.quiet} whitespace-nowrap`}>
              Captain view
            </Link>
          )}
        </div>
      </header>

      {players.length === 1 && players[0] && (
        <span className="-mt-1.5 text-[13px] font-semibold text-ink-2">
          {crewOf(players[0].crewId, players[0].crewName)}
        </span>
      )}

      {invites.map((i) => (
        <InviteCard key={i.id} invite={i} />
      ))}

      {several && (
        <nav aria-label="Crews" className="flex flex-wrap gap-1.5">
          <CrewChip href={days === DEFAULT_HORIZON ? "/me" : `/me?days=${days}`} on={!only}>
            All crews
          </CrewChip>
          {players.map((p) => (
            <CrewChip
              key={p.crewId}
              href={`/me?crew=${p.crewId}${days === DEFAULT_HORIZON ? "" : `&days=${days}`}`}
              on={only === p.crewId}
            >
              {crewOf(p.crewId, p.crewName)}
            </CrewChip>
          ))}
        </nav>
      )}

      {money.map(({ l, personId, crew }) => (
        <MoneyLine
          key={l.chargeId}
          l={l}
          claim={{ action: myClaimAction, hidden: { personId } }}
          crew={several ? crew : undefined}
        />
      ))}

      {players.length === 0 ? (
        <section className="flex flex-col gap-2 rounded-2xl border border-line bg-surface p-4 text-sm text-ink-2">
          <p>You’re not on a crew’s list yet.</p>
          <p>
            Open your crew’s link (the one in the group chat), pick your name and tap{" "}
            <strong>This is me: keep it on my account</strong>. Or{" "}
            <Link href="/welcome" className="font-semibold text-accent underline underline-offset-4">
              start a crew
            </Link>
            .
          </p>
        </section>
      ) : shown.length ? (
        shown.map((g) => (
          <EventCard
            key={g.e.id}
            e={g.e}
            rsvp={{ action: myRsvpAction, hidden: { personId: g.personId } }}
            icsHref={(id) => `/me/${g.personId}/e/${id}/game.ics`}
            crew={several ? g.crew : undefined}
            alsoThen={alsoThen(g.e.id)}
          />
        ))
      ) : (
        <p className="rounded-2xl border border-line bg-surface p-4 text-sm text-ink-2">
          Nothing on the calendar for you in {horizonWords(days)}.
        </p>
      )}

      {players.length > 0 && (
        <FurtherOut days={days} href={(d) => (only ? `/me?crew=${only}&days=${d}` : `/me?days=${d}`)} />
      )}

      {players.length > 0 && (
        <>
          <CalendarSubscribe feed={feedFrom(feedUrl)} action={myAccountCalendarAction} hidden={{}} />
          <PushToggle />
        </>
      )}

      <p className="text-[13px] text-ink-2">
        {profile.findable === "played_with"
          ? "Captains you’ve played with can see your name and positions and invite you to their crews. "
          : "Nobody outside your crews can find you. "}
        <Link href="/me/profile" className="font-semibold text-accent underline underline-offset-4">
          Change that in your profile
        </Link>
        .
      </p>

      {players.length > 0 && (
        <details className="text-sm text-ink-2">
          <summary className="flex min-h-11 cursor-pointer items-center">Your crews</summary>
          <div className="flex flex-col gap-3 pb-2">
            {players.map((p) => (
              <form key={p.personId} action={unlinkMeAction} className="flex flex-col gap-1.5">
                <input type="hidden" name="personId" value={p.personId} />
                <p>
                  <strong className="text-ink">{crewOf(p.crewId, p.crewName)}</strong>: you’re {p.name}. Not you? Take
                  your account off. A player link, if you have one, keeps working.
                </p>
                <button className={btn.warn}>Take my account off {p.name}</button>
              </form>
            ))}
          </div>
        </details>
      )}

      <form action={signOutAction} className="self-center">
        <button className={btn.quiet}>Sign out</button>
      </form>
    </>
  );
  // One switch for every crew (ADR 0016 addendum), and the offer under a game right after an In or Maybe.
  return push && pushKinds.length > 0 ? (
    <PushProvider
      vapidPublicKey={push.publicKey}
      kinds={pushKinds.map((k) => PUSH_KIND_LABELS[k])}
      pitch={pushPitch(pushKinds)}
      action={myAccountPushAction}
      hidden={{}}
      who={several ? "Your crews send" : "Your crew sends"}
    >
      {content}
    </PushProvider>
  ) : (
    content
  );
}

function feedFrom(url: string | null) {
  return url ? { url, webcal: url.replace(/^https?:/, "webcal:") } : null;
}

function CrewChip({ href, on, children }: { href: string; on: boolean; children: ReactNode }) {
  return (
    <Link
      href={href}
      aria-current={on ? "page" : undefined}
      className={cx(
        "inline-flex min-h-11 items-center rounded-full px-3.5 text-[13px] font-semibold",
        on ? "bg-ink text-white" : "border border-line-strong bg-surface text-ink",
      )}
    >
      {children}
    </Link>
  );
}
