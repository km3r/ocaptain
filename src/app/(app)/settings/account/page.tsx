import type { Metadata } from "next";
import { changePasswordAction, myAccountPushAction, signOutAction, updateCaptainPushAction } from "@/app/actions";
import { CrewScope } from "@/app/_ui/CrewScope";
import { HowItWorks } from "@/app/_ui/HowItWorks";
import { PushProvider, PushToggle } from "@/app/_ui/PushToggle";
import { ActionForm, SubmitButton } from "@/app/_ui/forms";
import { btn, Card, Field, inputClass, SectionTitle } from "@/app/_ui/ui";
import { getCrew } from "@/core/commands";
import {
  CAPTAIN_PUSH_KIND_DETAILS,
  CAPTAIN_PUSH_KIND_LABELS,
  CAPTAIN_PUSH_KINDS,
  captainPushKinds,
  PUSH_KINDS,
} from "@/core/push";
import { db } from "@/db/client";
import { MIN_PASSWORD_LENGTH } from "@/lib/auth-config";
import { captainPushOffer } from "@/lib/push";
import { read } from "@/lib/run";
import { requireCrew } from "@/lib/session";
import { KindChoice, SettingsSubPage } from "../parts";

export const metadata: Metadata = { title: "Your account" };

export default function AccountSettings() {
  return (
    <SettingsSubPage title="Your account">
      <AccountContent />
    </SettingsSubPage>
  );
}

/** The signed-in captain's own things: their notifications for this crew (ADR 0016), password, sign out. */
async function AccountContent() {
  const session = await requireCrew();
  const { ctx, user, crew } = session;
  const [info, myKinds] = await Promise.all([read(ctx, getCrew, {}), captainPushKinds(db(), user.id, crew.crewId)]);
  const offer = await captainPushOffer(
    user.id,
    crew.crewId,
    PUSH_KINDS.filter((k) => info.push.kinds[k]),
  );
  return (
    <CrewScope session={session} tag="below">
      <div className="flex flex-col gap-4 px-4">
        <Card aria-labelledby="to-you" className="flex flex-col gap-3 text-sm">
          <SectionTitle id="to-you">Notifications to you</SectionTitle>
          <p className="text-ink-2">From {crew.name}, on your own devices once you turn them on.</p>
          <ActionForm action={updateCaptainPushAction}>
            {CAPTAIN_PUSH_KINDS.map((k) => (
              <KindChoice
                key={k}
                name="captainKinds"
                value={k}
                label={CAPTAIN_PUSH_KIND_LABELS[k]}
                detail={CAPTAIN_PUSH_KIND_DETAILS[k]}
                defaultChecked={myKinds.includes(k)}
              />
            ))}
            <SubmitButton className={btn.secondary}>Save</SubmitButton>
          </ActionForm>
          <HowItWorks>
            <p>Each one comes once. Your co-captains choose their own.</p>
          </HowItWorks>
        </Card>
        {offer && (
          <PushProvider
            vapidPublicKey={offer.vapidPublicKey}
            kinds={offer.kinds}
            pitch={offer.pitch}
            action={myAccountPushAction}
            hidden={{}}
            who="You get"
          >
            <PushToggle />
          </PushProvider>
        )}

        <details className="rounded-2xl border border-line bg-surface px-4 py-1">
          <summary className="flex min-h-12 cursor-pointer items-center font-semibold">Change password</summary>
          <ActionForm action={changePasswordAction} resetOnOk className="pb-4">
            <Field label="Current password">
              <input
                name="currentPassword"
                type="password"
                autoComplete="current-password"
                required
                className={inputClass}
              />
            </Field>
            <Field
              label="New password"
              hint={`At least ${MIN_PASSWORD_LENGTH} characters. Signs out your other devices.`}
            >
              <input
                name="newPassword"
                type="password"
                autoComplete="new-password"
                minLength={MIN_PASSWORD_LENGTH}
                required
                className={inputClass}
              />
            </Field>
            <SubmitButton className={btn.secondary}>Change password</SubmitButton>
          </ActionForm>
        </details>

        <Card className="flex flex-col gap-3 text-sm">
          <p className="text-ink-2">
            Signed in as {user.name} ({user.email})
          </p>
          <form action={signOutAction}>
            <button className={btn.secondary}>Sign out</button>
          </form>
        </Card>
      </div>
    </CrewScope>
  );
}
