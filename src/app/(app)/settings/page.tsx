import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import {
  changePasswordAction,
  createVenueAction,
  myAccountPushAction,
  signOutAction,
  revokePlayerInviteAction,
  updateCaptainPushAction,
  updateCrewAction,
  updatePlayedWithAction,
  updatePushKindsAction,
  updateVenueAction,
} from "@/app/actions";
import { CrewScope } from "@/app/_ui/CrewScope";
import { TabHeader } from "@/app/_ui/TabHeader";
import { ActivityLine } from "@/app/_ui/ActivityLine";
import { CrewColorField, EmojiField } from "@/app/_ui/LookFields";
import { TimezoneField } from "@/app/_ui/TimezoneField";
import { ActionForm, CancelButton, SubmitButton } from "@/app/_ui/forms";
import { timeAgo } from "@/app/_ui/time";
import { btn, Card, Chevron, Empty, Field, inputClass, SectionTitle, selectClass, Skeleton } from "@/app/_ui/ui";
import { PushProvider, PushToggle } from "@/app/_ui/PushToggle";
import { RsvpLinkCard } from "@/app/_ui/RsvpLinkCard";
import { getCrew, getRsvpLink, listActivity, listVenues } from "@/core/commands";
import {
  CAPTAIN_PUSH_KIND_LABELS,
  CAPTAIN_PUSH_KINDS,
  captainPushKinds,
  PUSH_KIND_LABELS,
  PUSH_KINDS,
} from "@/core/push";
import { db } from "@/db/client";
import { captainPushOffer } from "@/lib/push";
import { MIN_PASSWORD_LENGTH } from "@/lib/auth-config";
import { read } from "@/lib/run";
import { requireCrew } from "@/lib/session";
import { Captains } from "./Captains";

export const metadata: Metadata = { title: "Settings" };

export default function Settings() {
  return (
    <>
      <TabHeader title="Settings" />
      <Suspense fallback={<Skeleton rows={3} heading={false} />}>
        <SettingsContent />
      </Suspense>
    </>
  );
}

async function SettingsContent() {
  const session = await requireCrew();
  const { ctx, user, crew } = session;
  const [venues, activity, info, crewLink, myKinds] = await Promise.all([
    read(ctx, listVenues, {}),
    read(ctx, listActivity, { limit: 5 }),
    read(ctx, getCrew, {}),
    read(ctx, getRsvpLink, { crew: true }),
    captainPushKinds(db(), user.id, crew.crewId),
  ]);
  const offer = await captainPushOffer(
    user.id,
    crew.crewId,
    PUSH_KINDS.filter((k) => info.push.kinds[k]),
  );
  return (
    <CrewScope session={session} tag={false}>
      <div className="flex flex-col gap-4 px-4">
        <Card aria-labelledby="crew" className="flex flex-col gap-3 text-sm">
          <SectionTitle id="crew">Crew</SectionTitle>
          <ActionForm action={updateCrewAction} draft={`crew:${crew.crewId}`}>
            <Field label="Name">
              <input name="name" required defaultValue={info.name} className={inputClass} />
            </Field>
            <EmojiField
              name="emoji"
              label="Crew emoji"
              hint="One emoji. It shows next to the crew name, on links and in link previews. Empty = 🏐."
              defaultValue={info.emoji}
              placeholder="🏐"
            />
            <CrewColorField defaultValue={info.color} />
            <Field
              label="Who answers RSVPs by default"
              hint="Series and events can override this. Organizers can always set anyone's RSVP."
            >
              <select name="rsvpMode" defaultValue={info.rsvpMode} className={selectClass}>
                <option value="organizer">Organizers record RSVPs</option>
                <option value="players">Players answer (own link or shared link)</option>
              </select>
            </Field>
            <TimezoneField
              defaultValue={info.timezone}
              hint="Changing it keeps each event at the same moment, so local times shift. Check upcoming events after."
            />
            <div className="flex gap-2 *:flex-1">
              <CancelButton />
              <SubmitButton className={btn.secondary}>Save crew settings</SubmitButton>
            </div>
          </ActionForm>
          <p className="text-ink-2">
            {info.currency} · {info.playerLinks} of {info.people} people have a player link, {info.accounts} an account
            (manage on each{" "}
            <Link href="/people" className="underline underline-offset-4">
              person
            </Link>
            ).
          </p>
          <p className="border-t border-line pt-3 text-ink-2">
            Signed in as {user.name} ({user.email})
          </p>
          <form action={signOutAction}>
            <button className={btn.secondary}>Sign out</button>
          </form>
        </Card>

        <RsvpLinkCard info={crewLink} />

        <Card aria-labelledby="push" className="flex flex-col gap-3 text-sm">
          <SectionTitle id="push" aside={`${info.push.people} turned on`}>
            Notifications to players
          </SectionTitle>
          <p className="text-ink-2">
            Players can turn on notifications on their own phone, from their player link or My games. Choose what your
            crew sends; nothing else is ever sent.
          </p>
          {!info.push.configured && (
            <p className="rounded-xl bg-warn-tint px-3 py-2 text-warn-ink">
              Not set up on this server yet (VAPID keys, see DEPLOY.md), so players can’t turn them on.
            </p>
          )}
          <ActionForm action={updatePushKindsAction}>
            {PUSH_KINDS.map((k) => (
              <label key={k} className="flex min-h-11 items-start gap-2">
                <input
                  type="checkbox"
                  name="pushKinds"
                  value={k}
                  defaultChecked={info.push.kinds[k]}
                  className="mt-0.5 h-5 w-5 shrink-0 accent-accent"
                />
                {PUSH_KIND_LABELS[k]}
              </label>
            ))}
            <SubmitButton className={btn.secondary}>Save notifications</SubmitButton>
          </ActionForm>
        </Card>

        <Card aria-labelledby="to-you" className="flex flex-col gap-3 text-sm">
          <SectionTitle id="to-you">Notifications to you</SectionTitle>
          <p className="text-ink-2">
            As a captain of {crew.name}, on your own devices once you turn them on below. Each goes once. Your
            co-captains choose their own.
          </p>
          <ActionForm action={updateCaptainPushAction}>
            {CAPTAIN_PUSH_KINDS.map((k) => (
              <label key={k} className="flex min-h-11 items-start gap-2">
                <input
                  type="checkbox"
                  name="captainKinds"
                  value={k}
                  defaultChecked={myKinds.includes(k)}
                  className="mt-0.5 h-5 w-5 shrink-0 accent-accent"
                />
                {CAPTAIN_PUSH_KIND_LABELS[k]}
              </label>
            ))}
            <SubmitButton className={btn.secondary}>Save</SubmitButton>
          </ActionForm>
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

        <Card aria-labelledby="played-with" className="flex flex-col gap-3 text-sm">
          <SectionTitle id="played-with">People you’ve played with</SectionTitle>
          <p className="text-ink-2">
            Players with an account who played a game here can show up as suggestions for each other’s captains in their
            other crews, if they let themselves be found. Turn this off for a private crew: its games stop counting at
            once.
          </p>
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
          {info.playerInvites.length > 0 && (
            <div className="flex flex-col border-t border-line pt-2">
              <span className="font-semibold">Invites waiting</span>
              <ul className="flex flex-col">
                {info.playerInvites.map((i) => (
                  <li key={i.inviteId} className="flex min-h-11 items-center justify-between gap-2">
                    <span>
                      {i.name}
                      {i.event ? <span className="text-ink-2"> · {i.event.title}</span> : null}
                    </span>
                    <form action={revokePlayerInviteAction}>
                      <input type="hidden" name="inviteId" value={i.inviteId} />
                      <button className={btn.quiet}>Take back</button>
                    </form>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </Card>

        <Captains info={info} />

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

        <Card aria-labelledby="activity" className="flex flex-col gap-2">
          <SectionTitle
            id="activity"
            aside={
              <Link href="/activity" className="underline underline-offset-4">
                See all
              </Link>
            }
          >
            Recent activity
          </SectionTitle>
          {activity.entries.length ? (
            <ul className="flex flex-col divide-y divide-line">
              {activity.entries.slice(0, 5).map((a) => (
                <li key={a.id} className="py-1.5">
                  <ActivityLine a={a} ago={timeAgo(a.at, activity.asOf)} />
                </li>
              ))}
            </ul>
          ) : (
            <Empty>Nothing yet. Changes made here or by an agent show up with Undo.</Empty>
          )}
        </Card>

        <Card aria-labelledby="venues" className="flex flex-col gap-3">
          <SectionTitle id="venues">Venues</SectionTitle>
          {venues.length === 0 && <Empty>No venues yet. Add the gyms and beaches you play at.</Empty>}
          <ul className="flex flex-col divide-y divide-line text-sm">
            {venues.map((v) => (
              <li key={v.id} className="flex flex-col py-2">
                <span className="font-semibold">{v.name}</span>
                {v.address && <span className="text-muted">{v.address}</span>}
                {v.notes && <span className="text-ink-2">{v.notes}</span>}
                <details>
                  <summary
                    aria-label={`Edit ${v.name}`}
                    className="flex min-h-11 cursor-pointer items-center text-[13px] font-semibold text-ink-2"
                  >
                    Edit
                  </summary>
                  <ActionForm action={updateVenueAction} draft={`venue:${v.id}`} className="pb-1">
                    <input type="hidden" name="venueId" value={v.id} />
                    <input type="hidden" name="version" value={v.version} />
                    <Field label="Name">
                      <input name="name" required maxLength={80} defaultValue={v.name} className={inputClass} />
                    </Field>
                    <Field label="Address">
                      <input name="address" maxLength={200} defaultValue={v.address ?? ""} className={inputClass} />
                    </Field>
                    <Field label="Map link">
                      <input
                        name="mapUrl"
                        type="url"
                        placeholder="https://"
                        defaultValue={v.mapUrl ?? ""}
                        className={inputClass}
                      />
                    </Field>
                    <Field label="Court notes">
                      <textarea
                        name="notes"
                        rows={2}
                        maxLength={1000}
                        defaultValue={v.notes ?? ""}
                        className={`${inputClass} py-2`}
                      />
                    </Field>
                    <div className="flex gap-2 *:flex-1">
                      <CancelButton />
                      <SubmitButton className={btn.secondary}>Save {v.name}</SubmitButton>
                    </div>
                  </ActionForm>
                </details>
              </li>
            ))}
          </ul>
          <ActionForm action={createVenueAction} resetOnOk className="border-t border-line pt-3">
            <Field label="New venue">
              <input name="name" required placeholder="Northside Gym" className={inputClass} />
            </Field>
            <Field label="Address">
              <input name="address" className={inputClass} />
            </Field>
            <Field label="Map link">
              <input name="mapUrl" type="url" placeholder="https://" className={inputClass} />
            </Field>
            <Field label="Court notes">
              <textarea
                name="notes"
                rows={2}
                maxLength={1000}
                placeholder="Court 3 is the bad one. Park on the street."
                className={`${inputClass} py-2`}
              />
            </Field>
            <SubmitButton className={btn.secondary}>Add venue</SubmitButton>
          </ActionForm>
        </Card>
      </div>
    </CrewScope>
  );
}
