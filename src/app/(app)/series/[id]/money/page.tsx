import type { Metadata } from "next";
import { Suspense } from "react";
import { CrewScope } from "@/app/_ui/CrewScope";
import { AddChargeForm, ChargeCard, CollectedCard } from "@/app/_ui/money";
import { KindBadge, PageHeader, Skeleton } from "@/app/_ui/ui";
import { draftWhoOwes, getSeries, listCharges, listPeople } from "@/core/commands";
import { formatCents } from "@/domain/money";
import { read } from "@/lib/run";
import { myPlayers, requireCrewAt } from "@/lib/session";

export const metadata: Metadata = { title: "Series money" };

/** Season fees and other series-wide charges, split over the roster. */
export default function SeriesMoney({ params }: PageProps<"/series/[id]/money">) {
  return (
    <Suspense fallback={<Skeleton rows={3} />}>
      <Content params={params} />
    </Suspense>
  );
}

async function Content({ params }: Pick<PageProps<"/series/[id]/money">, "params">) {
  const { id } = await params;
  const session = await requireCrewAt({ series: id });
  const { ctx, crew } = session;
  const [ser, charges, people, mine] = await Promise.all([
    read(ctx, getSeries, { seriesId: id }),
    read(ctx, listCharges, { seriesId: id }),
    read(ctx, listPeople, {}),
    myPlayers(session.user.id),
  ]);
  // Who collects defaults to the captain when they're on the list (review 2.7).
  const me = mine.find((p) => p.crewId === crew.crewId)?.personId;
  const owes = await Promise.all(
    charges.map((c) =>
      c.status === "final" && c.outstandingCents > 0 ? read(ctx, draftWhoOwes, { chargeId: c.id }) : null,
    ),
  );
  return (
    <CrewScope session={session}>
      <PageHeader
        back={{ href: `/series/${ser.id}`, label: ser.name }}
        eyebrow={<KindBadge kind={ser.kind} />}
        title="Series money"
      />
      <div className="flex flex-col gap-4 px-4">
        <CollectedCard charges={charges} currencyTotal={(n) => formatCents(n, crew.currency)} />
        {charges.map((c, i) => (
          <ChargeCard key={c.id} c={c} timeZone={crew.timezone} whoOwes={owes[i]} people={people} />
        ))}
        {!charges.length && (
          <p className="px-1 text-sm text-ink-2">
            No series charges yet. A season fee split over the roster goes here; per-night costs go on each event.
          </p>
        )}
        <AddChargeForm
          owner={{ seriesId: ser.id }}
          people={people}
          defaultCollector={people.some((p) => p.id === me) ? me : undefined}
        />
      </div>
    </CrewScope>
  );
}
