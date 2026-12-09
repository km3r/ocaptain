import type { Metadata } from "next";
import { updatePushKindsAction } from "@/app/actions";
import { CrewScope } from "@/app/_ui/CrewScope";
import { HowItWorks } from "@/app/_ui/HowItWorks";
import { RsvpLinkCard } from "@/app/_ui/RsvpLinkCard";
import { ActionForm, SubmitButton } from "@/app/_ui/forms";
import { btn, Card, SectionTitle } from "@/app/_ui/ui";
import { getCrew, getRsvpLink } from "@/core/commands";
import { PUSH_KIND_DETAILS, PUSH_KIND_LABELS, PUSH_KINDS } from "@/core/push";
import { read } from "@/lib/run";
import { requireCrew } from "@/lib/session";
import { KindChoice, SettingsSubPage } from "../parts";

export const metadata: Metadata = { title: "Links and notifications" };

export default function LinksSettings() {
  return (
    <SettingsSubPage title="Links and notifications">
      <LinksContent />
    </SettingsSubPage>
  );
}

/** What reaches players: the crew's RSVP link for the chat (ADR 0014) and opt-in notifications (ADR 0016). */
async function LinksContent() {
  const session = await requireCrew();
  const { ctx } = session;
  const [info, crewLink] = await Promise.all([read(ctx, getCrew, {}), read(ctx, getRsvpLink, { crew: true })]);
  return (
    <CrewScope session={session} tag="below">
      <div className="flex flex-col gap-4 px-4">
        <RsvpLinkCard info={crewLink} />

        <Card aria-labelledby="push" className="flex flex-col gap-3 text-sm">
          <SectionTitle id="push" aside={`${info.push.people} turned on`}>
            Notifications to players
          </SectionTitle>
          <p className="text-ink-2">What your crew may send to players who turn notifications on.</p>
          {!info.push.configured && (
            <p className="rounded-xl bg-warn-tint px-3 py-2 text-warn-ink">
              Not set up on this server yet (VAPID keys, see DEPLOY.md), so players can’t turn them on.
            </p>
          )}
          <ActionForm action={updatePushKindsAction}>
            {PUSH_KINDS.map((k) => (
              <KindChoice
                key={k}
                name="pushKinds"
                value={k}
                label={PUSH_KIND_LABELS[k]}
                detail={PUSH_KIND_DETAILS[k]}
                defaultChecked={info.push.kinds[k]}
              />
            ))}
            <SubmitButton className={btn.secondary}>Save notifications</SubmitButton>
          </ActionForm>
          <HowItWorks>
            <p>
              Players turn notifications on on their own phone, from their private link, a shared link or My games. Only
              what you tick here is ever sent, and only to them.
            </p>
          </HowItWorks>
        </Card>
      </div>
    </CrewScope>
  );
}
