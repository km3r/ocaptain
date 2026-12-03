import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { deleteLineupAction, makePrimaryLineupAction, newLineupAction } from "@/app/actions";
import { btn, PageHeader, Skeleton } from "@/app/_ui/ui";
import { getEvent, getLineup } from "@/core/commands";
import { read } from "@/lib/run";
import { requireCrew } from "@/lib/session";
import { LineupBuilder, type BuilderPerson } from "./LineupBuilder";

export const metadata: Metadata = { title: "Lineup" };

export default function LineupPage({ params }: PageProps<"/events/[id]/lineups/[lineupId]">) {
  return (
    <Suspense fallback={<Skeleton rows={4} />}>
      <Builder params={params} />
    </Suspense>
  );
}

async function Builder({ params }: Pick<PageProps<"/events/[id]/lineups/[lineupId]">, "params">) {
  const { id, lineupId } = await params;
  const { ctx } = await requireCrew();
  const [e, l] = await Promise.all([read(ctx, getEvent, { eventId: id }), read(ctx, getLineup, { lineupId })]);
  if (l.eventId !== e.id) notFound();

  const people: BuilderPerson[] = e.rsvps.map((r) => ({
    id: r.personId,
    name: r.name,
    positions: r.positions,
    status: r.status,
  }));
  // Someone placed in the lineup but not on the RSVP list still needs a name on the court.
  for (const s of l.slots)
    if (s.person && !people.some((p) => p.id === s.person?.id))
      people.push({ id: s.person.id, name: s.person.name, positions: [], status: null });

  return (
    <>
      <PageHeader
        back={{ href: `/events/${e.id}`, label: e.title }}
        title="Lineups"
        actions={
          <form action={newLineupAction}>
            <input type="hidden" name="eventId" value={e.id} />
            <button className={btn.secondary} aria-label="New lineup option, suggested from who's in">
              + New option
            </button>
          </form>
        }
      />
      <LineupBuilder
        key={`${l.id}:${l.version}`}
        eventId={e.id}
        eventTitle={e.title}
        format={l.format}
        lineup={l}
        options={e.lineups}
        people={people}
        seriesName={e.series?.name ?? null}
        hasCoedRule={e.houseRules.coed !== null}
      />
      <div className="mt-4 flex flex-col gap-2 px-4">
        {l.isPrimary ? (
          <p className="flex min-h-12 items-center justify-center rounded-2xl bg-ink/5 text-[15px] font-semibold">
            ★ Primary lineup
          </p>
        ) : (
          <form action={makePrimaryLineupAction}>
            <input type="hidden" name="lineupId" value={l.id} />
            <button className={`${btn.primary} min-h-12 w-full`}>Make this the primary lineup</button>
          </form>
        )}
        <form action={deleteLineupAction} className="self-center">
          <input type="hidden" name="eventId" value={e.id} />
          <input type="hidden" name="lineupId" value={l.id} />
          <button className={btn.quiet}>Delete this option</button>
        </form>
        <p className="text-center text-xs text-muted">Deleting can be undone from Settings → Activity.</p>
      </div>
    </>
  );
}
