import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { newLineupAction } from "@/app/actions";
import { CrewScope } from "@/app/_ui/CrewScope";
import { TemplatePicker } from "@/app/_ui/TemplatePicker";
import { btn, Card, PageHeader, Skeleton } from "@/app/_ui/ui";
import { getEvent, getSeries } from "@/core/commands";
import { read } from "@/lib/run";
import { requireCrewAt } from "@/lib/session";

export const metadata: Metadata = { title: "Lineups" };

/** Opens the primary option (or the first); with none yet, offers to start one. */
export default function Lineups({ params }: PageProps<"/events/[id]/lineups">) {
  return (
    <Suspense fallback={<Skeleton rows={2} />}>
      <LineupsContent params={params} />
    </Suspense>
  );
}

async function LineupsContent({ params }: Pick<PageProps<"/events/[id]/lineups">, "params">) {
  const { id } = await params;
  const session = await requireCrewAt({ event: id }, `/events/${id}/lineups`);
  const { ctx } = session;
  const e = await read(ctx, getEvent, { eventId: id });
  const open = e.lineups.find((l) => l.isPrimary) ?? e.lineups[0];
  if (open) redirect(`/events/${e.id}/lineups/${open.id}`);
  const positional = e.coverage !== null && e.format !== "open";
  const series = e.series && positional ? await read(ctx, getSeries, { seriesId: e.series.id }) : null;

  return (
    <CrewScope session={session}>
      <PageHeader back={{ href: `/events/${e.id}`, label: e.title }} title="Lineups" />
      <div className="px-4">
        <Card className="flex flex-col gap-3">
          {positional ? (
            <>
              <p className="text-ink-2">
                No lineups yet. Start from a suggestion built from who&apos;s in and their positions, or from an empty
                court.
              </p>
              <form action={newLineupAction} className="flex flex-wrap gap-2">
                <input type="hidden" name="eventId" value={e.id} />
                <button className={btn.primary}>Suggest a lineup</button>
                <button name="start" value="empty" className={btn.secondary}>
                  Start empty
                </button>
              </form>
              {series && <TemplatePicker eventId={e.id} seriesName={series.name} templates={series.lineupTemplates} />}
            </>
          ) : (
            <p className="text-ink-2">This is a headcount-only event: there are no positions to line up.</p>
          )}
        </Card>
      </div>
    </CrewScope>
  );
}
