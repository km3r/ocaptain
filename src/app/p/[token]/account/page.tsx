import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { claimPlayerLinkAction, signOutAction } from "@/app/actions";
import { ActionForm, SubmitButton } from "@/app/_ui/forms";
import { btn, Skeleton } from "@/app/_ui/ui";
import { DEAD_LINK, playerSession } from "@/lib/player";
import { clientIp, overLimit } from "@/lib/rate-limit";
import { getSessionUser } from "@/lib/session";

export const metadata: Metadata = {
  title: "Keep your games on an account",
  referrer: "no-referrer",
  robots: { index: false, follow: false },
};

/** Optional (ADR 0011): put this player link on an account, so /me shows these games on any device. */
export default function ClaimPage({ params }: PageProps<"/p/[token]/account">) {
  return (
    <main className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center gap-6 px-5 py-10">
      <Suspense fallback={<Skeleton rows={2} />}>
        <ClaimContent params={params} />
      </Suspense>
    </main>
  );
}

async function ClaimContent({ params }: Pick<PageProps<"/p/[token]/account">, "params">) {
  const { token } = await params;
  await connection();
  const limited = await overLimit(["playerIp", await clientIp()]);
  if (limited) return <p className="text-ink-2">{limited}</p>;
  const [session, user] = await Promise.all([playerSession(token), getSessionUser()]);
  if (!session)
    return (
      <section className="flex flex-col gap-2">
        <h1 className="font-display text-2xl font-bold">Link not working</h1>
        <p className="text-ink-2">{DEAD_LINK}</p>
      </section>
    );
  const p = session.person;
  const here = `/p/${token}/account`;
  const back = (
    <Link
      href={`/p/${token}`}
      className="inline-flex min-h-11 items-center text-sm font-semibold text-accent underline underline-offset-4"
    >
      Back to your games
    </Link>
  );
  if (user && p.userId === user.id)
    return (
      <section className="flex flex-col gap-3">
        <h1 className="font-display text-[30px] leading-tight font-bold">You’re all set</h1>
        <p className="text-ink-2">These games are on your account. Sign in anywhere to see them.</p>
        <Link href="/me" className={btn.primary}>
          Open My games
        </Link>
        {back}
      </section>
    );
  return (
    <section className="flex flex-col gap-4">
      <div className="flex flex-col gap-2">
        <h1 className="font-display text-[30px] leading-tight font-bold">Keep your games on an account</h1>
        <p className="text-ink-2">
          Optional. Sign in on any device to see your games and answer, without hunting for this link. This link keeps
          working either way. Your organizer sees only that you have an account, not your email.
        </p>
      </div>
      {p.userId ? (
        <p className="rounded-xl bg-warn-tint px-3 py-2 text-sm text-warn-ink">
          {p.name} is already on another account. Ask your organizer to unlink it if that’s wrong.
        </p>
      ) : user ? (
        <>
          <ActionForm action={claimPlayerLinkAction}>
            <input type="hidden" name="token" value={token} />
            <p className="text-sm text-ink-2">
              Signed in as <strong className="text-ink">{user.name}</strong> ({user.email})
            </p>
            <SubmitButton pendingLabel="Saving…">Save to my account</SubmitButton>
          </ActionForm>
          <form action={signOutAction}>
            <input type="hidden" name="next" value={here} />
            <button className={btn.quiet}>Use a different account</button>
          </form>
        </>
      ) : (
        <div className="flex flex-col gap-2">
          <Link href={`/sign-up?next=${encodeURIComponent(here)}`} className={btn.primary}>
            Create an account
          </Link>
          <Link href={`/sign-in?next=${encodeURIComponent(here)}`} className={btn.secondary}>
            I have an account
          </Link>
        </div>
      )}
      {back}
    </section>
  );
}
