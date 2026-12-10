import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { ActionForm, SubmitButton } from "@/app/_ui/forms";
import { crewColorAttr, LinkHero } from "@/app/_ui/look";
import { EventCard, EventWhere } from "@/app/_ui/PlayerGames";
import { PushProvider, PushToggle } from "@/app/_ui/PushToggle";
import { pushPitch } from "@/app/_ui/voice";
import { btn, Field, inputClass, Skeleton } from "@/app/_ui/ui";
import { execute, getRsvpLinkView } from "@/core/commands";
import { PUSH_KIND_LABELS, pushConfig } from "@/core/push";
import { crewRsvpLinkPath, playerLinkSecret, rsvpLinkPath } from "@/core/player-links";
import { db } from "@/db/client";
import { manifestFor } from "@/lib/app-home";
import { DEAD_LINK_PREVIEW, linkPreview, publicOrigin } from "@/lib/link-preview";
import { clientIp, overLimit } from "@/lib/rate-limit";
import { DEAD_RSVP_LINK, linkSession, picked } from "@/lib/rsvp-link";
import { read } from "@/lib/run";
import { sharedLinkAccount, sharedLinkOpensAs } from "@/core/account";
import { getSessionUser } from "@/lib/session";
import {
  answerAllAction,
  joinAction,
  linkClaimAction,
  linkPushAction,
  linkRsvpAction,
  pickNameAction,
} from "./actions";
import { NameButtons } from "./NameButtons";

/*
 * A shared RSVP link's page, at /r/<token> (links pasted before ADR 0018) and /r/<slug>/<token> (the readable
 * form). The slug is cosmetic: only the token is read, so a slug left stale by a rename still works.
 */

/**
 * The token is the credential: no indexing, no Referer (also set as headers in next.config). The title and
 * description are what a chat shows when the link is pasted (ideation review Q1): counts only, never names.
 * The card image is opengraph-image.tsx next to each route (linkImage.tsx).
 */
export async function linkMetadata(token: string): Promise<Metadata> {
  await connection();
  const session = await linkSession(token);
  const r = session ? await execute(session.ctx, getRsvpLinkView, {}) : null;
  const p = r?.ok && r.status === "done" ? linkPreview(r.result) : DEAD_LINK_PREVIEW;
  // Installed from here, the one ocaptain app starts at the crew's link (all of someone's games), else this one.
  const home = session
    ? ((await crewRsvpLinkPath(db(), playerLinkSecret(), session.target.crewId)) ?? rsvpLinkPath(token))
    : undefined;
  const origin = publicOrigin();
  return {
    title: { absolute: p.title },
    description: p.description,
    referrer: "no-referrer",
    robots: { index: false, follow: false },
    ...(origin ? { metadataBase: origin } : {}),
    openGraph: { title: p.title, description: p.description, siteName: "ocaptain", type: "website" },
    twitter: { card: "summary_large_image", title: p.title, description: p.description },
    manifest: manifestFor(home),
  };
}

/**
 * Shared RSVP link (ADR 0013): one event, a whole series or the crew, for the group
 * chat. Pick your name (or add it), then answer. No login.
 */
export function SharedRsvpPage({ token }: { token: Promise<string> }) {
  return (
    <main className="flex flex-1 flex-col">
      <Suspense fallback={<Skeleton rows={3} />}>
        <SharedRsvpContent token={token} />
      </Suspense>
    </main>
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

async function SharedRsvpContent({ token: tokenP }: { token: Promise<string> }) {
  const token = await tokenP;
  await connection(); // Time-dependent and per-device: always render at request time.
  const limited = await overLimit(["linkIp", await clientIp()]);
  if (limited) return <Notice title="Slow down a little">{limited}</Notice>;
  const session = await linkSession(token);
  if (!session) return <Notice title="Link not working">{DEAD_RSVP_LINK}</Notice>;
  const crewId = session.target.crewId;
  // Who's answering: the name picked on this device, else the signed-in account's own person here (ADR 0025).
  const user = await getSessionUser();
  const personId = await sharedLinkOpensAs(db(), user?.id ?? null, crewId, await picked(crewId));
  const v = await read(session.ctx, getRsvpLinkView, personId ? { person: personId } : {});
  const account = v.me ? await sharedLinkAccount(db(), user?.id ?? null, crewId, v.me.id) : null;
  const series = v.link.kind === "series";
  const crewLink = v.link.kind === "crew";
  // An event link's header shows the event itself; its card then only needs the answer and who's in.
  const only = v.link.kind === "event" ? v.events[0] : undefined;

  const rsvp = v.me ? { action: linkRsvpAction, hidden: { token, personId: v.me.id } } : null;
  const push = pushConfig();

  const content = (
    <div {...crewColorAttr(v.look.color)} className="flex flex-1 flex-col">
      <LinkHero
        look={v.look}
        crewName={v.crewName}
        cover={crewLink ? v.look.emoji : (v.events[0]?.cover ?? v.look.emoji)}
        title={crewLink ? "Our games" : v.link.title}
      >
        {only && (
          <div className="flex flex-col">
            <p className="text-[15px] font-semibold">{only.when}</p>
            <EventWhere e={only} className="text-ink-2" />
          </div>
        )}
        <p className="text-sm text-ink-2">
          {series ? "Every upcoming game in this series. " : crewLink ? "What’s on in the next 30 days. " : ""}
          {!v.open
            ? "Here’s who’s in."
            : v.me
              ? `Hi ${v.me.greeting}. Tap In, Maybe or Can’t.`
              : "Pick your name, or add it, then tap In, Maybe or Can’t."}
        </p>
      </LinkHero>
      <div className="mx-auto flex w-full max-w-md flex-col gap-3.5 px-4 pt-4 pb-8">
        {!v.open ? (
          // An event link's card already says why; a series link sums up its events here.
          v.events.length > 0 &&
          !only && (
            <p className="rounded-2xl border border-line bg-surface px-4 py-3 text-sm text-ink-2">
              {closedReason(v.events)}
            </p>
          )
        ) : v.me ? (
          <section
            aria-label="Who’s answering"
            className="flex flex-col rounded-2xl border border-line bg-surface px-4 py-1.5 text-sm"
          >
            <p className="flex min-h-11 items-center">
              <span>
                Answering as <strong>{v.me.name}</strong>
                {account === "yours" && <span className="text-ink-2"> · on your account</span>}
              </span>
            </p>
            {account === "claim" && (
              <ActionForm action={linkClaimAction} className="border-t border-line py-2">
                <input type="hidden" name="token" value={token} />
                <input type="hidden" name="personId" value={v.me.id} />
                <p className="text-ink-2">
                  Signed in as {user?.name}. Keep {v.me.greeting}’s games on your account, to see them at My games on
                  any device.
                </p>
                <SubmitButton className={btn.secondary} pendingLabel="Saving…">
                  This is me: keep it on my account
                </SubmitButton>
              </ActionForm>
            )}
            {account === "sign_in" && (
              <p className="flex min-h-11 items-center border-t border-line">
                <a
                  href={`/sign-in?next=${encodeURIComponent(`/r/${token}`)}`}
                  className="text-ink-2 underline underline-offset-4"
                >
                  Keep your games on an account (optional)
                </a>
              </p>
            )}
            <details className="border-t border-line">
              <summary className="flex min-h-11 cursor-pointer items-center font-semibold text-accent">
                Not {v.me.greeting}? Switch or add your name
              </summary>
              <div className="pb-3">
                <NameChooser token={token} people={v.people} />
              </div>
            </details>
          </section>
        ) : (
          <section
            aria-labelledby="who"
            className="flex flex-col gap-3 rounded-2xl border border-line bg-surface px-4 py-3.5"
          >
            <h2 id="who" className="font-display text-lg font-bold">
              Who are you?
            </h2>
            <NameChooser token={token} people={v.people} />
          </section>
        )}

        {v.me && series && v.events.filter((e) => e.canRsvp).length > 1 && (
          <ActionForm action={answerAllAction} className="rounded-2xl border border-line bg-surface px-4 py-3">
            <input type="hidden" name="token" value={token} />
            <input type="hidden" name="personId" value={v.me.id} />
            <p className="text-sm text-ink-2">Same answer for every game below?</p>
            <div className="flex gap-2">
              <SubmitButton name="status" value="in" className={btn.primary}>
                In for all
              </SubmitButton>
              <SubmitButton name="status" value="out" className={btn.secondary}>
                Can’t make any
              </SubmitButton>
            </div>
          </ActionForm>
        )}

        {v.events.length ? (
          v.events.map((e) => (
            <EventCard
              key={e.id}
              e={e}
              rsvp={rsvp}
              bare={e === only}
              icsHref={(id) => `/r/${token}/e/${id}/game.ics`}
            />
          ))
        ) : (
          <p className="rounded-2xl border border-line bg-surface p-4 text-sm text-ink-2">
            No upcoming games here yet. Check back later.
          </p>
        )}

        {v.me && <PushToggle />}

        {v.open && (
          <p className="text-center text-xs text-muted">
            Anyone with this link can answer. Your organizer sees who answered and can change it.
          </p>
        )}
      </div>
    </div>
  );
  // Once a name is picked: notifications for that name on this device, offered under a game after an In or
  // Maybe, and kept with whoever is picked here (ADR 0016 addendum 2026-12-07).
  return push && v.me && v.pushKinds.length > 0 ? (
    <PushProvider
      key={v.me.id}
      vapidPublicKey={push.publicKey}
      kinds={v.pushKinds.map((k) => PUSH_KIND_LABELS[k])}
      pitch={pushPitch(v.pushKinds)}
      action={linkPushAction}
      hidden={{ token, personId: v.me.id }}
      who={`For ${v.me.greeting}, your crew sends`}
      resync
    >
      {content}
    </PushProvider>
  ) : (
    content
  );
}

/** The names to pick from, and a box to add yours (shown, not tucked away: it's how newcomers get in). */
function NameChooser({ token, people }: { token: string; people: { id: string; name: string; recent: boolean }[] }) {
  return (
    <div className="flex flex-col gap-3">
      {people.length > 0 && (
        <ActionForm action={pickNameAction}>
          <input type="hidden" name="token" value={token} />
          <NameButtons people={people} />
        </ActionForm>
      )}
      <ActionForm action={joinAction} resetOnOk className="border-t border-line pt-3">
        <input type="hidden" name="token" value={token} />
        <Field
          label={people.length ? "Not on the list? Add your name" : "Your name"}
          hint="First name and last initial, so the organizer knows who you are."
        >
          <input name="name" required minLength={2} maxLength={60} autoComplete="name" className={inputClass} />
        </Field>
        <SubmitButton className={btn.secondary}>Add me</SubmitButton>
      </ActionForm>
    </div>
  );
}

/** Why nobody can answer here: the events' own reason when they agree, else a general one. */
function closedReason(events: readonly { blocked: string | null }[]): string {
  const reasons = [...new Set(events.map((e) => e.blocked).filter((b): b is string => !!b))];
  const [only] = reasons;
  const why =
    reasons.length === 1 && only
      ? `Nobody can answer here right now. ${only}`
      : "Nobody can answer here right now: these games have started, or RSVPs have closed.";
  return why.includes("chat") ? why : `${why} Say so in the chat if your plans change.`;
}
