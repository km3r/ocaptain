import { EmojiField } from "@/app/_ui/LookFields";
import type { Metadata } from "next";
import { Suspense } from "react";
import { createSeriesAction } from "@/app/actions";
import { CrewScope } from "@/app/_ui/CrewScope";
import { SkipDates } from "./SkipDates";
import { ActionForm, CancelButton, SubmitButton } from "@/app/_ui/forms";
import { Card, Field, inputClass, kindLabel, PageHeader, SectionTitle, selectClass, Skeleton } from "@/app/_ui/ui";
import { listPeople, listVenues } from "@/core/commands";
import { FORMAT_IDS, FORMATS } from "@/domain/formats";
import { SERIES_KINDS } from "@/db/schema";
import { read } from "@/lib/run";
import { requireCrew } from "@/lib/session";

export const metadata: Metadata = { title: "New series" };

export default function NewSeries() {
  return (
    <>
      <PageHeader title="New series" back={{ href: "/events", label: "Events" }} />
      <Suspense fallback={<Skeleton rows={3} />}>
        <NewSeriesForm />
      </Suspense>
    </>
  );
}

async function NewSeriesForm() {
  const session = await requireCrew();
  const { ctx, crew } = session;
  const [people, venues] = await Promise.all([read(ctx, listPeople, {}), read(ctx, listVenues, {})]);
  return (
    <CrewScope session={session} tag="below">
      <ActionForm action={createSeriesAction} draft={`series:new:${crew.crewId}`} className="gap-4 px-4">
        <Card className="flex flex-col gap-3">
          <Field label="Name">
            <input name="name" required placeholder="Coed 6s Winter" className={inputClass} />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Kind">
              <select name="kind" defaultValue="league" className={selectClass}>
                {SERIES_KINDS.map((k) => (
                  <option key={k} value={k}>
                    {kindLabel(k)}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Format">
              <select name="format" defaultValue="6s_5-1" className={selectClass}>
                {FORMAT_IDS.map((f) => (
                  <option key={f} value={f}>
                    {FORMATS[f].label}
                  </option>
                ))}
              </select>
            </Field>
          </div>
          <Field label="Default venue">
            <select name="venue" defaultValue="" className={selectClass}>
              <option value="">None</option>
              {venues.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name}
                </option>
              ))}
            </select>
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Chat link">
              <input name="chatUrl" type="url" placeholder="https://" className={inputClass} />
            </Field>
            <Field label="Chat name">
              <input name="chatLabel" placeholder="GroupMe" className={inputClass} />
            </Field>
          </div>
          <EmojiField
            name="coverEmoji"
            label="Cover"
            hint="Every event in the series shows it, unless one sets its own. Empty = the crew emoji."
            defaultValue={null}
            placeholder="🏐"
          />
          <Field label="Who answers RSVPs" hint="Events can override this.">
            <select name="rsvpMode" defaultValue="" className={selectClass}>
              <option value="">Same as the crew</option>
              <option value="organizer">Organizers record RSVPs</option>
              <option value="players">Players answer (own link or shared link)</option>
            </select>
          </Field>
          <label className="flex min-h-11 items-center gap-2 text-sm">
            <input type="checkbox" name="allowTypewriter" className="h-5 w-5 accent-accent" />
            Allow single-middle (typewriter) lineups · 6s 5-1 / 6-2 only
          </label>
        </Card>

        <Card className="flex flex-col gap-3">
          <SectionTitle aside="Optional">Weekly schedule</SectionTitle>
          <div className="grid grid-cols-2 gap-3">
            <Field label="First date">
              <input name="firstDate" type="date" className={inputClass} />
            </Field>
            <Field label="Time">
              <input name="time" type="time" defaultValue="19:00" className={inputClass} />
            </Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Weeks">
              <input name="weeks" type="number" min={1} max={52} defaultValue={8} className={inputClass} />
            </Field>
            <Field label="Length (min)">
              <input
                name="durationMinutes"
                type="number"
                min={15}
                step={15}
                defaultValue={120}
                className={inputClass}
              />
            </Field>
          </div>
          <SkipDates />
        </Card>

        <Card className="flex flex-col gap-2">
          <SectionTitle aside="Regulars show as invited">Roster</SectionTitle>
          {people.length ? (
            <ul className="flex flex-col">
              {people.map((p) => (
                <li key={p.id} className="flex min-h-11 items-center gap-2 text-sm">
                  <span className="flex-1 font-semibold">{p.name}</span>
                  <fieldset className="flex overflow-hidden rounded-xl border border-line-strong">
                    <legend className="sr-only">{p.name}</legend>
                    {(
                      [
                        ["", "—"],
                        ["regular", "Regular"],
                        ["sub", "Sub"],
                      ] as const
                    ).map(([value, label]) => (
                      <label
                        key={value}
                        className="flex min-h-11 cursor-pointer items-center px-2.5 text-[13px] font-semibold has-checked:bg-ink has-checked:text-white has-focus-visible:outline-2"
                      >
                        <input
                          type="radio"
                          name={`role:${p.id}`}
                          value={value}
                          defaultChecked={value === ""}
                          aria-label={value ? `${p.name}: ${label}` : `${p.name}: not on the roster`}
                          className="sr-only"
                        />
                        {label}
                      </label>
                    ))}
                  </fieldset>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted">Add people first, or set the roster later.</p>
          )}
        </Card>
        <div className="flex gap-2 *:flex-1">
          <CancelButton href="/events" />
          <SubmitButton pendingLabel="Creating…">Create series</SubmitButton>
        </div>
      </ActionForm>
    </CrewScope>
  );
}
