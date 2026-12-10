import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { crewColorAttr, LinkHero } from "@/app/_ui/look";
import { FurtherOut, PlayerGames } from "@/app/_ui/PlayerGames";
import { horizonFrom, horizonWords } from "@/domain/horizon";
import { Skeleton } from "@/app/_ui/ui";
import { execute, getPlayerView } from "@/core/commands";
import { DEAD_LINK, playerSession } from "@/lib/player";
import { clientIp, overLimit } from "@/lib/rate-limit";
import { manifestFor } from "@/lib/app-home";
import { publicOrigin } from "@/lib/link-preview";
import { read } from "@/lib/run";
import { CalendarSubscribe } from "@/app/_ui/CalendarSubscribe";
import { PushProvider, PushToggle } from "@/app/_ui/PushToggle";
import { pushPitch } from "@/app/_ui/voice";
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
    // Installing from here gives the one ocaptain app, starting at this link while there's no account
    // (src/lib/app-home.ts).
    manifest: manifestFor(`/p/${token}`),
  };
}

/** Player view (DESIGN §7, mockup "Player link"): my games, RSVP where allowed, what I owe. No login. */
export default function PlayerPage({ params, searchParams }: PageProps<"/p/[token]">) {
  return (
    <main className="flex flex-1 flex-col">
      <Suspense fallback={<Skeleton rows={3} />}>
        <PlayerContent params={params} searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

async function PlayerContent({ params, searchParams }: Pick<PageProps<"/p/[token]">, "params" | "searchParams">) {
  const { token } = await params;
  const days = horizonFrom((await searchParams).days);
  await connection(); // Personal and time-dependent: always render at request time.
  const limited = await overLimit(["playerIp", await clientIp()]);
  if (limited) return <Notice title="Slow down a little">{limited}</Notice>;
  const session = await playerSession(token);
  if (!session) return <Notice title="Link not working">{DEAD_LINK}</Notice>;
  const v = await read(session.ctx, getPlayerView, { days });
  const push = pushConfig();
  const content = (
    <div {...crewColorAttr(v.look.color)} className="flex flex-1 flex-col">
      <LinkHero look={v.look} crewName={v.crewName} title={`Hey ${v.person.greeting}`}>
        <p className="text-sm text-ink-2">
          Your games for {horizonWords(days)}. This link is just for you: bookmark it, and keep it to yourself.
        </p>
      </LinkHero>
      <div className="mx-auto flex w-full max-w-md flex-col gap-3.5 px-4 pt-4 pb-8">
        <PlayerGames
          v={v}
          rsvp={{ action: playerRsvpAction, hidden: { token } }}
          claim={{ action: playerClaimAction, hidden: { token } }}
          icsHref={(id) => `/p/${token}/e/${id}/game.ics`}
        />
        <FurtherOut days={days} href={(d) => `/p/${token}?days=${d}`} />

        <CalendarSubscribe feed={v.calendarFeed ?? null} action={playerCalendarAction} hidden={{ token }} />

        <PushToggle />

        <div className="flex flex-col items-center">
          <a
            href={`/p/${token}/account`}
            className="inline-flex min-h-11 items-center text-sm text-ink-2 underline underline-offset-4"
          >
            {v.person.hasAccount ? "On your account · open My games" : "Keep this on an account (optional)"}
          </a>
        </div>
      </div>
    </div>
  );
  // Notifications: the settings card, and an offer under a game right after an In or Maybe (ADR 0016).
  return push && v.pushKinds.length > 0 ? (
    <PushProvider
      vapidPublicKey={push.publicKey}
      kinds={v.pushKinds.map((k) => PUSH_KIND_LABELS[k])}
      pitch={pushPitch(v.pushKinds)}
      action={playerPushAction}
      hidden={{ token }}
    >
      {content}
    </PushProvider>
  ) : (
    content
  );
}

function Notice({ title, children }: { title: string; children: string }) {
  return (
    <section className="mx-auto flex max-w-md flex-col gap-2 px-4 py-10 text-center">
      <h1 className="font-display text-2xl font-bold">{title}</h1>
      <p className="text-ink-2">{children}</p>
    </section>
  );
}
