import { eq } from "drizzle-orm";
import type { Metadata } from "next";
import { headers } from "next/headers";
import { Suspense } from "react";
import { consentAction } from "@/app/agent-actions";
import { ActionForm, SubmitButton } from "@/app/_ui/forms";
import { btn } from "@/app/_ui/ui";
import { listMemberships } from "@/core/account";
import { DEFAULT_AGENT_SCOPES, SCOPES } from "@/core/commands";
import { db } from "@/db/client";
import * as s from "@/db/schema";
import { auth } from "@/lib/auth";
import { SCOPE_LABELS } from "@/lib/auth-config";
import { requireUser } from "@/lib/session";
import { one, toQuery } from "./query";

export const metadata: Metadata = { title: "Connect an agent" };

/** OAuth consent (src/lib/auth.ts): which agent, which crew, and what it may do. */
export default function Consent({ searchParams }: PageProps<"/connect">) {
  return (
    <Suspense fallback={<p className="text-ink-2">Loading…</p>}>
      <ConsentForm searchParams={searchParams} />
    </Suspense>
  );
}

function hostOf(uri: string | undefined) {
  try {
    return uri ? new URL(uri).host || uri : null;
  } catch {
    return uri ?? null;
  }
}

async function ConsentForm({ searchParams }: Pick<PageProps<"/connect">, "searchParams">) {
  const [user, sp] = await Promise.all([requireUser(), searchParams]);
  const session = await auth.api.getSession({ headers: await headers() });
  const clientId = one(sp.client_id) ?? "";
  const [client] = await db().select().from(s.oauthClient).where(eq(s.oauthClient.clientId, clientId));
  const crewId = session?.session.agentCrewId ?? "";
  // The membership's label (ADR 0012), so two crews with one name can be told apart.
  const crew = crewId ? (await listMemberships(db(), user.id)).find((m) => m.crewId === crewId) : undefined;
  const requested = (one(sp.scope) ?? "").split(" ").filter(Boolean);
  const offered = SCOPES.filter((sc) => requested.includes(sc));
  const name = client?.name?.trim() || "An agent";
  const returnsTo = hostOf(one(sp.redirect_uri));

  if (!client || !crew)
    return (
      <>
        <h1 className="font-display text-[34px] leading-tight font-bold">Connect an agent</h1>
        <p role="alert" className="rounded-xl bg-warn-tint px-3 py-2 text-sm text-warn-ink">
          This link is incomplete or has expired. Start connecting again from your agent.
        </p>
      </>
    );

  return (
    <>
      <h1 className="font-display text-[34px] leading-tight font-bold">Connect {name}?</h1>
      <p className="text-ink-2">
        {name} will act for you in <strong className="text-ink">{crew.label}</strong>. Everything it changes shows in
        Activity with Undo, and you can disconnect it any time in Settings → Advanced → Agents.
        {returnsTo && <span className="mt-1 block text-[13px] text-muted">Returns to {returnsTo}</span>}
      </p>
      <ActionForm action={consentAction}>
        <input type="hidden" name="oauth_query" value={toQuery(sp)} />
        {/* The crew this screen names; the grant goes to the one the session holds, so they must match. */}
        <input type="hidden" name="crewId" value={crew.crewId} />
        <input type="hidden" name="requested" value={requested.join(" ")} />
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1.5 text-sm font-semibold text-ink-2">It can</legend>
          {offered.map((sc) => (
            <label
              key={sc}
              className="flex min-h-12 cursor-pointer items-start gap-3 rounded-xl border border-line-strong bg-surface px-3 py-2 has-checked:border-accent has-checked:bg-accent-tint"
            >
              <input
                type="checkbox"
                name="scopes"
                value={sc}
                defaultChecked={sc === "read" || DEFAULT_AGENT_SCOPES.includes(sc)}
                disabled={sc === "read"}
                className="mt-1 accent-accent"
              />
              <span className="flex flex-col">
                <span className="font-semibold">
                  {SCOPE_LABELS[sc].label}
                  {sc === "read" && <span className="font-normal text-muted"> (always)</span>}
                </span>
                <span className="text-[13px] text-ink-2">{SCOPE_LABELS[sc].detail}</span>
              </span>
            </label>
          ))}
        </fieldset>
        <p className="text-[13px] text-muted">
          ocaptain never sends messages or moves money. Your agent drafts updates and asks you before sending them.
        </p>
        <div className="flex gap-2">
          <SubmitButton name="decision" value="allow" pendingLabel="Connecting…">
            Allow
          </SubmitButton>
          <button type="submit" name="decision" value="deny" className={btn.secondary}>
            Deny
          </button>
        </div>
      </ActionForm>
    </>
  );
}
