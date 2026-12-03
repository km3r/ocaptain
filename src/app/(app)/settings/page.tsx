import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { changePasswordAction, createVenueAction, signOutAction, updateCrewAction } from "@/app/actions";
import { ActivityLine } from "@/app/_ui/ActivityLine";
import { ActionForm, SubmitButton } from "@/app/_ui/forms";
import { timeAgo } from "@/app/_ui/time";
import {
  btn,
  Card,
  Chevron,
  Empty,
  Field,
  inputClass,
  PageHeader,
  SectionTitle,
  selectClass,
  Skeleton,
} from "@/app/_ui/ui";
import { getCrew, listActivity, listVenues } from "@/core/commands";
import { MIN_PASSWORD_LENGTH } from "@/lib/auth-config";
import { read } from "@/lib/run";
import { requireCrew } from "@/lib/session";

export const metadata: Metadata = { title: "Settings" };

export default function Settings() {
  return (
    <>
      <PageHeader title="Settings" />
      <Suspense fallback={<Skeleton rows={3} />}>
        <SettingsContent />
      </Suspense>
    </>
  );
}

async function SettingsContent() {
  const { ctx, user, crew } = await requireCrew();
  const [venues, activity, info] = await Promise.all([
    read(ctx, listVenues, {}),
    read(ctx, listActivity, { limit: 40 }),
    read(ctx, getCrew, {}),
  ]);
  return (
    <div className="flex flex-col gap-4 px-4">
      <Card aria-labelledby="crew" className="flex flex-col gap-3 text-sm">
        <SectionTitle id="crew" aside={`you're the ${crew.role}`}>
          Crew
        </SectionTitle>
        <ActionForm action={updateCrewAction}>
          <Field label="Name">
            <input name="name" required defaultValue={info.name} className={inputClass} />
          </Field>
          <Field
            label="Who answers RSVPs by default"
            hint="Series and events can override this. Organizers can always set anyone's RSVP."
          >
            <select name="rsvpMode" defaultValue={info.rsvpMode} className={selectClass}>
              <option value="organizer">Organizers record RSVPs</option>
              <option value="players">Players answer on their links</option>
            </select>
          </Field>
          <SubmitButton className={btn.secondary}>Save crew settings</SubmitButton>
        </ActionForm>
        <p className="text-ink-2">
          Times in {info.timezone.replaceAll("_", " ")} · {info.currency} · {info.playerLinks} of {info.people} people
          have a player link (manage on each{" "}
          <Link href="/people" className="underline underline-offset-4">
            person
          </Link>
          ).
        </p>
        <p className="text-ink-2">
          Organizers: {info.organizers.map((o) => `${o.name}${o.role === "owner" ? " (owner)" : ""}`).join(", ")}
        </p>
        <p className="border-t border-line pt-3 text-ink-2">
          Signed in as {user.name} ({user.email})
        </p>
        <form action={signOutAction}>
          <button className={btn.secondary}>Sign out</button>
        </form>
      </Card>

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
        <SectionTitle id="activity" aside="People and agents">
          Activity
        </SectionTitle>
        {activity.entries.length ? (
          <ul className="flex flex-col divide-y divide-line">
            {activity.entries.map((a) => (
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
        <ul className="flex flex-col gap-1 text-sm">
          {venues.map((v) => (
            <li key={v.id}>
              <span className="font-semibold">{v.name}</span>
              {v.address && <span className="text-muted"> · {v.address}</span>}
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
          <SubmitButton className={btn.secondary}>Add venue</SubmitButton>
        </ActionForm>
      </Card>
    </div>
  );
}
