import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { deleteLineupAction, makePrimaryLineupAction, newLineupAction, saveLineupTemplateAction } from "@/app/actions";
import { CrewScope } from "@/app/_ui/CrewScope";
import { ActionForm, SubmitButton } from "@/app/_ui/forms";
import { TemplatePicker } from "@/app/_ui/TemplatePicker";
import { btn, PageHeader, Skeleton } from "@/app/_ui/ui";
import { getEvent, getLineup, getSeries } from "@/core/commands";
import { read } from "@/lib/run";
import { requireCrewAt } from "@/lib/session";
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
  const session = await requireCrewAt({ event: id });
  const { ctx } = session;
  const [e, l] = await Promise.all([read(ctx, getEvent, { eventId: id }), read(ctx, getLineup, { lineupId })]);
  if (l.eventId !== e.id) notFound();
  const series = e.series ? await read(ctx, getSeries, { seriesId: e.series.id }) : null;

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
    <CrewScope session={session}>
      <PageHeader
        back={{ href: `/events/${e.id}`, label: e.title }}
        title="Lineups"
        actions={
          <form action={newLineupAction}>
            <input type="hidden" name="eventId" value={e.id} />
            <button className={btn.secondary} aria-label="Another plan, suggested from who's in">
              + Another plan
            </button>
          </form>
        }
      />
      <LineupBuilder
        key={`${l.id}:${l.version}`}
        crewId={session.crew.crewId}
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
            ★ Using this plan
          </p>
        ) : (
          <form action={makePrimaryLineupAction}>
            <input type="hidden" name="lineupId" value={l.id} />
            <button className={`${btn.primary} min-h-12 w-full`}>Use this plan</button>
          </form>
        )}
        {series && (
          <details className="rounded-2xl border border-line bg-surface px-4 py-1">
            <summary className="flex min-h-12 cursor-pointer items-center font-semibold">
              Starting lineups for {series.name}
            </summary>
            <div className="flex flex-col gap-4 pb-4">
              <ActionForm action={saveLineupTemplateAction}>
                <input type="hidden" name="lineupId" value={l.id} />
                <p className="text-sm text-ink-2">
                  Start any {series.name} week from “{l.name}”, as it was last saved.
                </p>
                <SubmitButton className={btn.secondary} pendingLabel="Saving…">
                  Save as a starting lineup for the season
                </SubmitButton>
                <p className="text-xs text-muted">Saving under the same name again replaces it.</p>
              </ActionForm>
              <TemplatePicker eventId={e.id} seriesName={series.name} templates={series.lineupTemplates} />
            </div>
          </details>
        )}
        <form action={deleteLineupAction} className="self-center">
          <input type="hidden" name="eventId" value={e.id} />
          <input type="hidden" name="lineupId" value={l.id} />
          <button className={btn.quiet}>Delete this plan</button>
        </form>
        <p className="text-center text-xs text-muted">
          You can undo a delete in{" "}
          <Link href="/activity" className="inline-flex min-h-11 items-center underline underline-offset-4">
            Activity
          </Link>
          .
        </p>
      </div>
    </CrewScope>
  );
}
