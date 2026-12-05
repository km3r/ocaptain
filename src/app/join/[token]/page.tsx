import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { acceptInviteAction, signOutAction } from "@/app/actions";
import { ActionForm, SubmitButton } from "@/app/_ui/forms";
import { btn, Skeleton } from "@/app/_ui/ui";
import { inviteInfo, listMemberships } from "@/core/account";
import { db } from "@/db/client";
import { clientIp, overLimit } from "@/lib/rate-limit";
import { getSessionUser } from "@/lib/session";

/** The token is the credential: no indexing, no Referer (also set as headers in next.config). */
export const metadata: Metadata = {
  title: "Join as co-captain",
  referrer: "no-referrer",
  robots: { index: false, follow: false },
};

/** A co-captain invite (ADR 0011): sign in or up, then join. Opening it changes nothing; Join does. */
export default function JoinPage({ params }: PageProps<"/join/[token]">) {
  return (
    <main className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center gap-6 px-5 py-10">
      <p className="font-display text-2xl font-bold tracking-tight">ocaptain</p>
      <Suspense fallback={<Skeleton rows={2} />}>
        <JoinContent params={params} />
      </Suspense>
    </main>
  );
}

function Dead({ title, text }: { title: string; text: string }) {
  return (
    <section className="flex flex-col gap-2">
      <h1 className="font-display text-[30px] leading-tight font-bold">{title}</h1>
      <p className="text-ink-2">{text}</p>
      <Link
        href="/"
        className="inline-flex min-h-11 items-center text-sm font-semibold text-accent underline underline-offset-4"
      >
        Go to ocaptain
      </Link>
    </section>
  );
}

const DEAD = {
  used: "This invite was already used. Ask the captain for a new one.",
  expired: "This invite expired after 7 days. Ask the captain for a new one.",
  revoked: "This invite was turned off. Ask the captain for a new one.",
} as const;

async function JoinContent({ params }: Pick<PageProps<"/join/[token]">, "params">) {
  const { token } = await params;
  await connection();
  const limited = await overLimit(["joinIp", await clientIp()]);
  if (limited) return <Dead title="Slow down a little" text={limited} />;
  const [invite, user] = await Promise.all([inviteInfo(db(), token), getSessionUser()]);
  if (!invite) return <Dead title="Invite not found" text="Check the link, or ask the captain for a new one." />;
  if (user && (await listMemberships(db(), user.id)).some((m) => m.crewId === invite.crewId))
    return (
      <Dead
        title={`You already help run ${invite.crewName}`}
        text={
          invite.status === "open"
            ? "Nothing to do here. The invite is still unused, so pass it on to whoever it was meant for."
            : "Nothing to do here."
        }
      />
    );
  if (invite.status !== "open") return <Dead title="Invite not working" text={DEAD[invite.status]} />;
  const here = `/join/${token}`;
  return (
    <section className="flex flex-col gap-4">
      <div className="flex flex-col gap-2">
        <h1 className="font-display text-[30px] leading-tight font-bold">Join {invite.crewName} as co-captain</h1>
        <p className="text-ink-2">
          {invite.invitedBy ?? "A captain"} invited you to help run {invite.crewName}: events, RSVPs, lineups and money.
          Co-captains can do everything the captain can, apart from removing other co-captains.
        </p>
      </div>
      {user ? (
        <>
          <ActionForm action={acceptInviteAction}>
            <input type="hidden" name="token" value={token} />
            <SubmitButton pendingLabel="Joining…">Join as {user.name}</SubmitButton>
          </ActionForm>
          <form action={signOutAction}>
            <input type="hidden" name="next" value={here} />
            <button className={btn.quiet}>Not {user.name}? Sign out</button>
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
    </section>
  );
}
