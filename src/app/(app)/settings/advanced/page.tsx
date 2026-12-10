import type { Metadata } from "next";
import Link from "next/link";
import { revokePlayerInviteAction, updatePlayedWithAction } from "@/app/actions";
import { CrewScope } from "@/app/_ui/CrewScope";
import { HowItWorks } from "@/app/_ui/HowItWorks";
import { ActionForm, SubmitButton } from "@/app/_ui/forms";
import { btn, Card, Chevron, SectionTitle } from "@/app/_ui/ui";
import { getCrew } from "@/core/commands";
import { read } from "@/lib/run";
import { requireCrew } from "@/lib/session";
import { SettingsSubPage } from "../parts";

export const metadata: Metadata = { title: "Advanced" };

export default function AdvancedSettings() {
  return (
    <SettingsSubPage title="Advanced">
      <AdvancedContent />
    </SettingsSubPage>
  );
}

/** What most captains never need: agents (ADR 0005), played-with suggestions and invites (ADR 0017). */
async function AdvancedContent() {
  const session = await requireCrew();
  const { ctx, crew } = session;
  const info = await read(ctx, getCrew, {});
  return (
    <CrewScope session={session} tag="below">
      <div className="flex flex-col gap-4 px-4">
        <Link
          href="/settings/agents"
          className="flex min-h-14 items-center justify-between gap-3 rounded-2xl border border-line bg-surface px-4 py-3 hover:border-ink"
        >
          <span className="flex flex-col">
            <span className="font-semibold">Agents</span>
            <span className="text-sm text-ink-2">Let Claude or another agent help run {crew.name}</span>
          </span>
          <Chevron />
        </Link>

        <Card aria-labelledby="played-with" className="flex flex-col gap-3 text-sm">
          <SectionTitle id="played-with">People you’ve played with</SectionTitle>
          <p className="text-ink-2">Whether games here count when ocaptain suggests players to other captains.</p>
          <ActionForm action={updatePlayedWithAction}>
            <label className="flex min-h-11 items-start gap-2">
              <input
                type="checkbox"
                name="playedWithSuggestions"
                defaultChecked={info.playedWithSuggestions}
                className="mt-0.5 h-5 w-5 shrink-0 accent-accent"
              />
              Let our games count for played-with suggestions
            </label>
            <SubmitButton className={btn.secondary}>Save</SubmitButton>
          </ActionForm>
          <HowItWorks>
            <p>
              Players with an account who played a game here can show up as suggestions for each other’s captains in
              their other crews, if they let themselves be found.
            </p>
            <p>Turn this off for a private crew: its games stop counting at once.</p>
          </HowItWorks>
        </Card>

        <Card aria-labelledby="invites" className="flex flex-col gap-2 text-sm">
          <SectionTitle id="invites" aside={info.playerInvites.length ? undefined : "none"}>
            Invites waiting
          </SectionTitle>
          {info.playerInvites.length > 0 ? (
            <ul className="flex flex-col">
              {info.playerInvites.map((i) => (
                <li key={i.inviteId} className="flex min-h-11 items-center justify-between gap-2">
                  <span>
                    {i.name}
                    {i.asName && i.asName !== i.name ? <span className="text-ink-2"> (as {i.asName})</span> : null}
                    {i.event ? <span className="text-ink-2"> · {i.event.title}</span> : null}
                  </span>
                  <form action={revokePlayerInviteAction}>
                    <input type="hidden" name="inviteId" value={i.inviteId} />
                    <button className={btn.quiet}>Take back</button>
                  </form>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-ink-2">People you invite from suggestions show here until they answer.</p>
          )}
        </Card>
      </div>
    </CrewScope>
  );
}
