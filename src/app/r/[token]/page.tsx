import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { ActionForm, SubmitButton } from "@/app/_ui/forms";
import { EventCard } from "@/app/_ui/PlayerGames";
import { btn, Field, inputClass, Skeleton } from "@/app/_ui/ui";
import { getRsvpLinkView } from "@/core/commands";
import { clientIp, overLimit } from "@/lib/rate-limit";
import { DEAD_RSVP_LINK, linkSession, picked } from "@/lib/rsvp-link";
import { read } from "@/lib/run";
import { forgetNameAction, joinAction, linkRsvpAction, pickNameAction } from "../actions";

/** The token is the credential: no indexing, no Referer (also set as headers in next.config). */
export const metadata: Metadata = {
  title: "RSVP",
  referrer: "no-referrer",
  robots: { index: false, follow: false },
};

/**
 * Shared RSVP link (ADR 0013): one event or a whole series, for the group
 * chat. Pick your name (or add it), then answer. No login.
 */
export default function SharedRsvpPage({ params }: PageProps<"/r/[token]">) {
  return (
    <main className="mx-auto flex w-full max-w-md flex-1 flex-col gap-3.5 px-4 pt-5 pb-8">
      <Suspense fallback={<Skeleton rows={3} />}>
        <SharedRsvpContent params={params} />
      </Suspense>
    </main>
  );
}

function Notice({ title, children }: { title: string; children: string }) {
  return (
    <section className="flex flex-col gap-2 py-10 text-center">
      <h1 className="font-display text-2xl font-bold">{title}</h1>
      <p className="text-ink-2">{children}</p>
    </section>
  );
}

async function SharedRsvpContent({ params }: Pick<PageProps<"/r/[token]">, "params">) {
  const { token } = await params;
  await connection(); // Time-dependent and per-device: always render at request time.
  const limited = await overLimit(["linkIp", await clientIp()]);
  if (limited) return <Notice title="Slow down a little">{limited}</Notice>;
  const session = await linkSession(token);
  if (!session) return <Notice title="Link not working">{DEAD_RSVP_LINK}</Notice>;
  const personId = await picked();
  const v = await read(session.ctx, getRsvpLinkView, personId ? { person: personId } : {});
  const series = v.link.kind === "series";

  return (
    <>
      <header className="flex flex-col gap-1">
        <span className="text-[13px] font-semibold text-ink-2">{v.crewName}</span>
        <h1 className="font-display text-[30px] leading-tight font-bold tracking-tight">{v.link.title}</h1>
        <p className="text-sm text-ink-2">
          {series ? "Every upcoming game in this series. " : ""}
          {v.me ? `Hey ${v.me.greeting}, tap In, Maybe or Can’t.` : "Pick your name, then tap In, Maybe or Can’t."}
        </p>
      </header>

      {v.me ? (
        <form
          action={forgetNameAction}
          className="flex min-h-11 items-center justify-between gap-2 rounded-2xl border border-line bg-surface px-4 py-2 text-sm"
        >
          <input type="hidden" name="token" value={token} />
          <span>
            Answering as <strong>{v.me.name}</strong>
          </span>
          <button className={btn.quiet}>Not you?</button>
        </form>
      ) : (
        <PickName token={token} people={v.people} open={v.open} />
      )}

      {v.events.length ? (
        v.events.map((e) => (
          <EventCard
            key={e.id}
            e={e}
            rsvp={v.me ? { action: linkRsvpAction, hidden: { token, personId: v.me.id } } : null}
          />
        ))
      ) : (
        <p className="rounded-2xl border border-line bg-surface p-4 text-sm text-ink-2">
          No upcoming games here yet. Check back later.
        </p>
      )}

      <p className="text-center text-xs text-muted">
        Anyone with this link can answer. Your organizer sees who answered and can change it.
      </p>
    </>
  );
}

function PickName({ token, people, open }: { token: string; people: { id: string; name: string }[]; open: boolean }) {
  return (
    <section
      aria-labelledby="who"
      className="flex flex-col gap-3 rounded-2xl border border-line bg-surface px-4 py-3.5"
    >
      <h2 id="who" className="font-display text-lg font-bold">
        Who are you?
      </h2>
      {people.length > 0 && (
        <ActionForm action={pickNameAction}>
          <input type="hidden" name="token" value={token} />
          <div className="flex flex-wrap gap-2">
            {people.map((p) => (
              <SubmitButton
                key={p.id}
                name="personId"
                value={p.id}
                pendingLabel={p.name}
                className="min-h-11 rounded-xl border-2 border-line-strong bg-surface px-3.5 text-[15px] font-semibold hover:border-ink disabled:opacity-60"
              >
                {p.name}
              </SubmitButton>
            ))}
          </div>
        </ActionForm>
      )}
      {open && (
        <details className="border-t border-line pt-1" open={people.length === 0}>
          <summary className="flex min-h-11 cursor-pointer items-center text-sm font-semibold text-ink-2">
            Not on the list? Add your name
          </summary>
          <ActionForm action={joinAction} resetOnOk>
            <input type="hidden" name="token" value={token} />
            <Field label="Your name" hint="First name and last initial, so the organizer knows who you are.">
              <input name="name" required minLength={2} maxLength={60} autoComplete="name" className={inputClass} />
            </Field>
            <SubmitButton className={btn.secondary}>Add me</SubmitButton>
          </ActionForm>
        </details>
      )}
    </section>
  );
}
