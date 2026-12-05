import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { createCrewAction, signOutAction } from "@/app/actions";
import { ActionForm, SubmitButton } from "@/app/_ui/forms";
import { TimezoneField } from "@/app/_ui/TimezoneField";
import { btn, Field, inputClass } from "@/app/_ui/ui";
import { myPlayers, requireUser } from "@/lib/session";

export const metadata: Metadata = { title: "Start a crew" };

export default function Welcome() {
  return (
    <main className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center gap-6 px-5 py-10">
      <Suspense fallback={<p className="text-ink-2">Loading…</p>}>
        <Greeting />
      </Suspense>
      <section
        aria-labelledby="joining"
        className="flex flex-col gap-1.5 rounded-2xl border border-line bg-surface p-4"
      >
        <h2 id="joining" className="font-semibold">
          Joining a crew?
        </h2>
        <p className="text-sm text-ink-2">
          You don’t start one. Ask your captain for your player link (to answer and see what you owe), or for a
          co-captain invite if you’ll help run it. Open that link while signed in and it lands here on your account.
        </p>
      </section>
      <h2 className="font-display text-xl font-bold">Or start your own</h2>
      <p className="-mt-4 text-ink-2">
        A crew is your pool of players across leagues, tournaments, pickup and open gym. You can invite co-captains
        later.
      </p>
      <ActionForm action={createCrewAction}>
        <Field label="Crew name">
          <input name="name" required placeholder="Thursday Crew" className={inputClass} />
        </Field>
        <TimezoneField />
        <label className="flex min-h-11 items-center gap-2 text-sm">
          <input type="checkbox" name="addMe" defaultChecked className="h-5 w-5 accent-accent" />I play too: add me to
          the people list
        </label>
        <SubmitButton pendingLabel="Starting…">Start crew</SubmitButton>
      </ActionForm>
      <form action={signOutAction}>
        <button className={btn.quiet}>Sign out</button>
      </form>
    </main>
  );
}

async function Greeting() {
  const user = await requireUser();
  const plays = await myPlayers(user.id);
  return (
    <>
      <h1 className="font-display text-[34px] leading-tight font-bold">Welcome, {user.name.split(" ")[0]}</h1>
      {plays.length > 0 && (
        <p className="rounded-xl bg-accent-tint px-3 py-2 text-sm text-accent-ink">
          You play in {plays.map((p) => p.crewName).join(", ")}.{" "}
          <Link href="/me" className="font-semibold underline underline-offset-4">
            See my games
          </Link>
        </p>
      )}
    </>
  );
}
