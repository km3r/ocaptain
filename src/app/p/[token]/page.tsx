import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { PlayerGames } from "@/app/_ui/PlayerGames";
import { Skeleton } from "@/app/_ui/ui";
import { execute, getPlayerView } from "@/core/commands";
import { DEAD_LINK, playerSession } from "@/lib/player";
import { clientIp, overLimit } from "@/lib/rate-limit";
import { publicOrigin } from "@/lib/link-preview";
import { read } from "@/lib/run";
import { CalendarSubscribe } from "@/app/_ui/CalendarSubscribe";
import { PushToggle } from "@/app/_ui/PushToggle";
import { PUSH_KIND_LABELS, pushConfig } from "@/core/push";
import { playerCalendarAction, playerClaimAction, playerPushAction, playerRsvpAction } from "../actions";

/** The token is the credential: no indexing, no Referer (also set as headers in next.config). */
export async function generateMetadata({ params }: PageProps<"/p/[token]">): Promise<Metadata> {
  const { token } = await params;
  await connection();
  // Generic on purpose (ideation review Q1): a preview of someone's personal link travels further than they think.
  const session = await playerSession(token);
  const v = session ? await execute(session.ctx, getPlayerView, { days: 1 }) : null;
  const title = v?.ok && v.status === "done" ? `Your games with ${v.result.crewName}` : "Your games";
  const origin = publicOrigin();
  return {
    title: { absolute: title },
    description: "Your games, your RSVPs and what you owe. This link is just for you.",
    openGraph: { title, description: "Your games and RSVPs. This link is just for you.", siteName: "ocaptain" },
    ...(origin ? { metadataBase: origin } : {}),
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
  const push = pushConfig();
  return (
    <>
      <header className="flex flex-col gap-1">
        <span className="text-[13px] font-semibold text-ink-2">{v.crewName}</span>
        <h1 className="font-display text-[30px] leading-tight font-bold tracking-tight">Hey {v.person.greeting}</h1>
        <p className="text-sm text-ink-2">
          Your games for the next two weeks. Bookmark this link. It’s just for you, so don’t share it.
        </p>
      </header>

      <PlayerGames
        v={v}
        rsvp={{ action: playerRsvpAction, hidden: { token } }}
        claim={{ action: playerClaimAction, hidden: { token } }}
        icsHref={(id) => `/p/${token}/e/${id}/game.ics`}
      />

      <CalendarSubscribe feed={v.calendarFeed ?? null} action={playerCalendarAction} hidden={{ token }} />

      {push && v.pushKinds.length > 0 && (
        <PushToggle
          vapidPublicKey={push.publicKey}
          kinds={v.pushKinds.map((k) => PUSH_KIND_LABELS[k])}
          action={playerPushAction}
          hidden={{ token }}
        />
      )}

      <div className="flex flex-col items-center">
        <a
          href={`/p/${token}/account`}
          className="inline-flex min-h-11 items-center text-sm text-ink-2 underline underline-offset-4"
        >
          {v.person.hasAccount ? "On your account · open My games" : "Keep this on an account (optional)"}
        </a>
      </div>
    </>
  );
}
