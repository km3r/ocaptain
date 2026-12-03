import type { Metadata } from "next";
import { Suspense } from "react";
import { createCrewAction, signOutAction } from "@/app/actions";
import { ActionForm, SubmitButton } from "@/app/_ui/forms";
import { TimezoneField } from "@/app/_ui/TimezoneField";
import { btn, Field, inputClass } from "@/app/_ui/ui";
import { requireUser } from "@/lib/session";

export const metadata: Metadata = { title: "Start a crew" };

export default function Welcome() {
  return (
    <main className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center gap-6 px-5 py-10">
      <Suspense fallback={<p className="text-ink-2">Loading…</p>}>
        <Greeting />
      </Suspense>
      <p className="text-ink-2">
        A crew is your pool of players across leagues, tournaments, pickup and open gym. You can invite other organizers
        later.
      </p>
      <ActionForm action={createCrewAction}>
        <Field label="Crew name">
          <input name="name" required placeholder="Thursday Crew" className={inputClass} />
        </Field>
        <TimezoneField />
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
  return <h1 className="font-display text-[34px] leading-tight font-bold">Welcome, {user.name.split(" ")[0]}</h1>;
}
