import type { Metadata } from "next";
import { Suspense } from "react";
import { createEventAction } from "@/app/actions";
import { CrewScope } from "@/app/_ui/CrewScope";
import { EventFields } from "@/app/_ui/EventFields";
import { ActionForm, SubmitButton } from "@/app/_ui/forms";
import { Field, inputClass, kindLabel, PageHeader, selectClass, Skeleton } from "@/app/_ui/ui";
import { listSeries, listVenues } from "@/core/commands";
import { FORMAT_IDS, FORMATS } from "@/domain/formats";
import { SERIES_KINDS } from "@/db/schema";
import { read } from "@/lib/run";
import { requireCrew } from "@/lib/session";

export const metadata: Metadata = { title: "New event" };

export default function NewEvent({ searchParams }: PageProps<"/events/new">) {
  return (
    <>
      <PageHeader title="New event" back={{ href: "/events", label: "Events" }} />
      <Suspense fallback={<Skeleton rows={2} />}>
        <NewEventForm searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function NewEventForm({ searchParams }: Pick<PageProps<"/events/new">, "searchParams">) {
  const session = await requireCrew();
  const { ctx, crew } = session;
  const preselect = (await searchParams).series;
  const [series, venues] = await Promise.all([read(ctx, listSeries, {}), read(ctx, listVenues, {})]);
  return (
    <CrewScope session={session} tag="below">
      <ActionForm action={createEventAction} className="px-5">
        <Field label="Series" hint="Events in a series inherit its format, venue, chat link and roster.">
          <select name="seriesId" defaultValue={typeof preselect === "string" ? preselect : ""} className={selectClass}>
            <option value="">None (one-off)</option>
            {series.map((x) => (
              <option key={x.id} value={x.id}>
                {x.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Title" hint="Defaults to the series name.">
          <input name="title" placeholder="Saturday pickup" className={inputClass} />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Kind">
            <select name="kind" defaultValue="" className={selectClass}>
              <option value="">From series</option>
              {SERIES_KINDS.map((k) => (
                <option key={k} value={k}>
                  {kindLabel(k)}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Format">
            <select name="format" defaultValue="" className={selectClass}>
              <option value="">From series</option>
              {FORMAT_IDS.map((f) => (
                <option key={f} value={f}>
                  {FORMATS[f].label}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <EventFields venues={venues} timeZone={crew.timezone} />
        <SubmitButton pendingLabel="Creating…">Create event</SubmitButton>
      </ActionForm>
    </CrewScope>
  );
}
