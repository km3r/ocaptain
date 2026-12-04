import type { Metadata } from "next";
import { Suspense } from "react";
import { createEventAction } from "@/app/actions";
import { CrewScope } from "@/app/_ui/CrewScope";
import { EventFields } from "@/app/_ui/EventFields";
import { NewEventFormatFields } from "@/app/_ui/EventFormatFields";
import { ActionForm, CancelButton, SubmitButton } from "@/app/_ui/forms";
import { Field, inputClass, PageHeader, Skeleton } from "@/app/_ui/ui";
import { listSeries, listVenues } from "@/core/commands";
import { SERIES_KINDS } from "@/db/schema";
import { read } from "@/lib/run";
import { requireCrew, requireCrewAt } from "@/lib/session";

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
  const preselect = (await searchParams).series;
  // "Add event" on a series page: the series' crew, which may not be the current one.
  const session =
    typeof preselect === "string" && preselect ? await requireCrewAt({ series: preselect }) : await requireCrew();
  const { ctx, crew } = session;
  const [series, venues] = await Promise.all([read(ctx, listSeries, {}), read(ctx, listVenues, {})]);
  return (
    <CrewScope session={session} tag="below">
      <ActionForm action={createEventAction} draft={`event:new:${crew.crewId}`} className="px-5">
        <NewEventFormatFields
          series={series.map((x) => ({ id: x.id, name: x.name }))}
          kinds={SERIES_KINDS}
          preselect={typeof preselect === "string" ? preselect : ""}
        >
          <Field label="Title" hint="Defaults to the series name.">
            <input name="title" placeholder="Saturday pickup" className={inputClass} />
          </Field>
        </NewEventFormatFields>
        <EventFields venues={venues} timeZone={crew.timezone} />
        <div className="flex gap-2 *:flex-1">
          <CancelButton href="/events" />
          <SubmitButton pendingLabel="Creating…">Create event</SubmitButton>
        </div>
      </ActionForm>
    </CrewScope>
  );
}
