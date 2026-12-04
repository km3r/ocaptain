import type { Metadata } from "next";
import { Suspense } from "react";
import { CrewScope } from "@/app/_ui/CrewScope";
import { AddChargeForm, ChargeCard, CollectedCard } from "@/app/_ui/money";
import { KindBadge, PageHeader, Skeleton } from "@/app/_ui/ui";
import { draftWhoOwes, getEvent, listCharges, listPeople } from "@/core/commands";
import { formatCents } from "@/domain/money";
import { read } from "@/lib/run";
import { requireCrewAt } from "@/lib/session";

export const metadata: Metadata = { title: "Money" };

export default function EventMoney({ params }: PageProps<"/events/[id]/money">) {
  return (
    <Suspense fallback={<Skeleton rows={3} />}>
      <Content params={params} />
    </Suspense>
  );
}

async function Content({ params }: Pick<PageProps<"/events/[id]/money">, "params">) {
  const { id } = await params;
  const session = await requireCrewAt({ event: id }, `/events/${id}/money`);
  const { ctx, crew } = session;
  const [e, charges, people] = await Promise.all([
    read(ctx, getEvent, { eventId: id }),
    read(ctx, listCharges, { eventId: id }),
    read(ctx, listPeople, {}),
  ]);
  const owes = await Promise.all(
    charges.map((c) =>
      c.status === "final" && c.outstandingCents > 0 ? read(ctx, draftWhoOwes, { chargeId: c.id }) : null,
    ),
  );
  const money = (n: number) => formatCents(n, crew.currency);
  const lastCollector = charges.findLast((c) => c.collector)?.collector?.id;

  return (
    <CrewScope session={session}>
      <PageHeader
        back={{ href: `/events/${e.id}`, label: e.title }}
        eyebrow={
          <span className="flex items-center gap-2">
            <KindBadge kind={e.kind} /> {e.when}
          </span>
        }
        title="Money"
      />
      <div className="flex flex-col gap-4 px-4">
        <CollectedCard charges={charges} currencyTotal={money} />
        {charges.map((c, i) => (
          <ChargeCard key={c.id} c={c} timeZone={crew.timezone} whoOwes={owes[i]} people={people} />
        ))}
        {!charges.length && (
          <p className="px-1 text-sm text-ink-2">
            No charges yet. Add the court rental or entry fee, split it over who&apos;s in, then tick people off as they
            pay.
          </p>
        )}
        <AddChargeForm
          owner={{ eventId: e.id }}
          people={people}
          canUseRoster={e.series !== null}
          defaultCollector={lastCollector}
        />
      </div>
    </CrewScope>
  );
}
