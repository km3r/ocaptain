import type { Metadata } from "next";
import { Suspense } from "react";
import { updateEventAction } from "@/app/actions";
import { CrewScope } from "@/app/_ui/CrewScope";
import { CancelEvent } from "@/app/_ui/CancelEvent";
import { EventFields } from "@/app/_ui/EventFields";
import { EditEventFields } from "@/app/_ui/EventFormatFields";
import { ActionForm, CancelButton, SubmitButton } from "@/app/_ui/forms";
import { Card, PageHeader, SectionTitle, Skeleton } from "@/app/_ui/ui";
import { getEvent, listVenues } from "@/core/commands";
import { read } from "@/lib/run";
import { requireCrewAt } from "@/lib/session";

export const metadata: Metadata = { title: "Edit event" };

export default function EditEvent({ params }: PageProps<"/events/[id]/edit">) {
  return (
    <Suspense fallback={<Skeleton rows={2} />}>
      <EditEventContent params={params} />
    </Suspense>
  );
}

async function EditEventContent({ params }: Pick<PageProps<"/events/[id]/edit">, "params">) {
  const { id } = await params;
  const session = await requireCrewAt({ event: id });
  const { ctx, crew } = session;
  const [e, venues] = await Promise.all([read(ctx, getEvent, { eventId: id }), read(ctx, listVenues, {})]);
  return (
    <CrewScope session={session}>
      <PageHeader title={`Edit ${e.title}`} back={{ href: `/events/${e.id}`, label: e.title }} />
      <div className="flex flex-col gap-6 px-5">
        <ActionForm action={updateEventAction} draft={`event:${e.id}`}>
          <input type="hidden" name="eventId" value={e.id} />
          <input type="hidden" name="version" value={e.version} />
          <EditEventFields
            title={e.title}
            format={e.format}
            allowTypewriter={e.houseRules.allowTypewriterOverride ?? false}
            inSeries={e.series !== null}
            lineupCount={e.lineupCount}
            date={e.localDate}
            time={e.localTime}
            venues={venues.map((v) => ({ id: v.id, name: v.name }))}
            venue={e.venue?.id ?? ""}
          />
          <EventFields e={e} timeZone={crew.timezone} />
          <div className="flex gap-2 *:flex-1">
            <CancelButton href={`/events/${e.id}`}>Discard changes</CancelButton>
            <SubmitButton>Save changes</SubmitButton>
          </div>
        </ActionForm>
        {e.status === "scheduled" && (
          <Card className="flex flex-col gap-3 border-warn/40">
            <SectionTitle>Cancel this event</SectionTitle>
            <p className="text-sm text-ink-2">Keeps the RSVPs and history. You can undo it from the activity log.</p>
            <CancelEvent eventId={e.id} />
          </Card>
        )}
      </div>
    </CrewScope>
  );
}
