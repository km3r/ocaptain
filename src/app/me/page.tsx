import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { PushToggle } from "@/app/_ui/PushToggle";
import { PUSH_KIND_LABELS, pushConfig } from "@/core/push";
import {
  myCalendarAction,
  myClaimAction,
  myPushAction,
  myRsvpAction,
  signOutAction,
  unlinkMeAction,
} from "@/app/actions";
import { CalendarSubscribe } from "@/app/_ui/CalendarSubscribe";
import { PlayerGames } from "@/app/_ui/PlayerGames";
import { btn, Skeleton } from "@/app/_ui/ui";
import { labelCrews, listMemberships } from "@/core/account";
import { getPlayerView } from "@/core/commands";
import { db } from "@/db/client";
import { read } from "@/lib/run";
import { myPlayers, requirePlayer, requireUser } from "@/lib/session";

export const metadata: Metadata = { title: "My games", robots: { index: false, follow: false } };

/**
 * My games (ADR 0011): a player link's view, for each crew this account
 * plays in. Same player actor and rules as the link.
 */
export default function MyGames() {
  return (
    <main className="mx-auto flex w-full max-w-md flex-1 flex-col gap-3.5 px-4 pt-5 pb-8">
      <Suspense fallback={<Skeleton rows={3} />}>
        <MyGamesContent />
      </Suspense>
    </main>
  );
}

async function MyGamesContent() {
  await connection(); // Personal and time-dependent.
  const user = await requireUser();
  const [players, memberships] = await Promise.all([myPlayers(user.id), listMemberships(db(), user.id)]);
  const labels = await labelCrews(
    db(),
    user.id,
    players.map((p) => ({ crewId: p.crewId, name: p.crewName })),
  );
  const first = user.name.split(/\s+/)[0] || user.name;
  return (
    <>
      <header className="flex items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h1 className="font-display text-[30px] leading-tight font-bold tracking-tight">Hey {first}</h1>
          <p className="text-sm text-ink-2">Your games for the next two weeks.</p>
        </div>
        {memberships.length > 0 && (
          <Link href="/" className={`${btn.secondary} shrink-0 whitespace-nowrap`}>
            Captain view
          </Link>
        )}
      </header>

      {players.length ? (
        players.map((p) => (
          <CrewGames
            key={p.personId}
            personId={p.personId}
            crewLabel={labels.get(p.crewId) ?? p.crewName}
            several={players.length > 1}
          />
        ))
      ) : (
        <section className="flex flex-col gap-2 rounded-2xl border border-line bg-surface p-4 text-sm text-ink-2">
          <p>You’re not on a crew’s list yet.</p>
          <p>
            Open the player link your organizer sent you and choose <strong>Keep this on an account</strong>. Or{" "}
            <Link href="/welcome" className="font-semibold text-accent underline underline-offset-4">
              start a crew
            </Link>
            .
          </p>
        </section>
      )}

      <form action={signOutAction} className="self-center">
        <button className={btn.quiet}>Sign out</button>
      </form>
    </>
  );
}

async function CrewGames({
  personId,
  crewLabel,
  several,
}: {
  personId: string;
  /** The crew's name, plus whose it is when two of this account's crews share it. */
  crewLabel: string;
  several: boolean;
}) {
  const { ctx, player } = await requirePlayer(personId);
  const v = await read(ctx, getPlayerView, { days: 14 });
  const push = pushConfig();
  return (
    <section aria-label={crewLabel} className="flex flex-col gap-3.5">
      {several && <h2 className="font-display mt-2 text-xl font-semibold">{crewLabel}</h2>}
      {!several && <span className="-mb-2 text-[13px] font-semibold text-ink-2">{crewLabel}</span>}
      <PlayerGames
        v={v}
        rsvp={{ action: myRsvpAction, hidden: { personId } }}
        claim={{ action: myClaimAction, hidden: { personId } }}
        icsHref={(id) => `/me/${personId}/e/${id}/game.ics`}
      />
      <CalendarSubscribe feed={v.calendarFeed ?? null} action={myCalendarAction} hidden={{ personId }} />
      {push && v.pushKinds.length > 0 && (
        <PushToggle
          vapidPublicKey={push.publicKey}
          kinds={v.pushKinds.map((k) => PUSH_KIND_LABELS[k])}
          action={myPushAction}
          hidden={{ personId }}
        />
      )}
      <details className="text-sm text-ink-2">
        <summary className="flex min-h-11 cursor-pointer items-center">Not {player.name}?</summary>
        <form action={unlinkMeAction} className="flex flex-col gap-2 pb-2">
          <input type="hidden" name="personId" value={personId} />
          <p>
            Take your account off {player.name} in {v.crewName}. A player link, if you have one, keeps working.
          </p>
          <button className={btn.warn}>Take my account off</button>
        </form>
      </details>
    </section>
  );
}
