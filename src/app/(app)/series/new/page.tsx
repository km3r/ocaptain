import type { Metadata } from "next";
import { Suspense } from "react";
import { createSeriesAction } from "@/app/actions";
import { CrewScope } from "@/app/_ui/CrewScope";
import { ActionForm, SubmitButton } from "@/app/_ui/forms";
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
  const { ctx } = session;
  const [people, venues] = await Promise.all([read(ctx, listPeople, {}), read(ctx, listVenues, {})]);
  return (
    <CrewScope session={session} tag="below">
      <ActionForm action={createSeriesAction} className="gap-4 px-4">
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
        </Card>

        <Card className="flex flex-col gap-3">
          <SectionTitle>House rules</SectionTitle>
          <label className="flex min-h-11 items-center gap-2 text-sm">
            <input type="checkbox" name="allowTypewriter" className="h-5 w-5 accent-accent" />
            Allow single-middle (typewriter) lineups · 6s 5-1 / 6-2 only
          </label>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Coed: category" hint="e.g. F. Used for counts only.">
              <input name="coedCategory" maxLength={20} className={inputClass} />
            </Field>
            <Field label="Min on court">
              <input name="coedMinOnCourt" type="number" min={1} max={6} className={inputClass} />
            </Field>
          </div>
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
          <Field label="Skip dates" hint="YYYY-MM-DD, separated by spaces or commas. Skips push the season out a week.">
            <input name="skipDates" placeholder="2026-12-24" className={inputClass} />
          </Field>
        </Card>

        <Card className="flex flex-col gap-2">
          <SectionTitle aside="Regulars show as invited">Roster</SectionTitle>
          {people.length ? (
            <ul className="flex flex-col">
              {people.map((p) => (
                <li key={p.id} className="flex min-h-11 items-center gap-3 text-sm">
                  <span className="flex-1 font-semibold">{p.name}</span>
                  <label className="flex min-h-11 items-center gap-1.5">
                    <input
                      type="checkbox"
                      name="regulars"
                      value={p.id}
                      aria-label={`${p.name}: regular`}
                      className="h-5 w-5 accent-accent"
                    />{" "}
                    Regular
                  </label>
                  <label className="flex min-h-11 items-center gap-1.5">
                    <input
                      type="checkbox"
                      name="subs"
                      value={p.id}
                      aria-label={`${p.name}: sub`}
                      className="h-5 w-5 accent-accent"
                    />{" "}
                    Sub
                  </label>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted">Add people first, or set the roster later.</p>
          )}
        </Card>
        <SubmitButton pendingLabel="Creating…">Create series</SubmitButton>
      </ActionForm>
    </CrewScope>
  );
}
