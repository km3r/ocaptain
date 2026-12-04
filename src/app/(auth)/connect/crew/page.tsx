import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { pickAgentCrewAction } from "@/app/agent-actions";
import { ActionForm, SubmitButton } from "@/app/_ui/forms";
import { btn } from "@/app/_ui/ui";
import { listMemberships } from "@/core/account";
import { db } from "@/db/client";
import { requireUser } from "@/lib/session";
import { toQuery } from "../query";

export const metadata: Metadata = { title: "Connect an agent" };

/** OAuth post-login step (src/lib/auth.ts): which crew the agent will act in. */
export default function PickCrew({ searchParams }: PageProps<"/connect/crew">) {
  return (
    <>
      <h1 className="font-display text-[34px] leading-tight font-bold">Which crew?</h1>
      <Suspense fallback={<p className="text-ink-2">Loading…</p>}>
        <Crews searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function Crews({ searchParams }: Pick<PageProps<"/connect/crew">, "searchParams">) {
  const [user, sp] = await Promise.all([requireUser(), searchParams]);
  const crews = await listMemberships(db(), user.id);
  if (!crews.length)
    return (
      <>
        <p className="text-ink-2">You need a crew before an agent can help run it. Start one, then connect again.</p>
        <Link href="/welcome" className={btn.primary}>
          Start a crew
        </Link>
      </>
    );
  return (
    <>
      <p className="text-ink-2">The agent will act in one crew. You can connect it to others separately.</p>
      <ActionForm action={pickAgentCrewAction}>
        <input type="hidden" name="oauth_query" value={toQuery(sp)} />
        <fieldset className="flex flex-col gap-2">
          <legend className="sr-only">Crew</legend>
          {crews.map((c, i) => (
            <label
              key={c.crewId}
              className="flex min-h-12 cursor-pointer items-center gap-3 rounded-xl border border-line-strong bg-surface px-3 has-checked:border-accent has-checked:bg-accent-tint"
            >
              <input type="radio" name="crewId" value={c.crewId} defaultChecked={i === 0} className="accent-accent" />
              <span className="flex flex-col">
                <span className="font-semibold">{c.label}</span>
                <span className="text-[13px] text-muted">{c.timezone.replaceAll("_", " ")}</span>
              </span>
            </label>
          ))}
        </fieldset>
        <SubmitButton pendingLabel="Continuing…">Continue</SubmitButton>
      </ActionForm>
    </>
  );
}
