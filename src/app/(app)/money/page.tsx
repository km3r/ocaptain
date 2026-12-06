import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { CrewScope } from "@/app/_ui/CrewScope";
import { TabHeader } from "@/app/_ui/TabHeader";
import { Card, Chevron, Chip, Empty, SectionTitle, Skeleton } from "@/app/_ui/ui";
import { getMoneySummary, type ChargeView } from "@/core/commands";
import { read } from "@/lib/run";
import { requireCrew } from "@/lib/session";

export const metadata: Metadata = { title: "Money" };

/** Outstanding balances across everything (DESIGN §6). */
export default function Money() {
  return (
    <>
      <TabHeader title="Money" />
      <Suspense fallback={<Skeleton rows={3} heading={false} />}>
        <Content />
      </Suspense>
    </>
  );
}

const hrefOf = (c: Pick<ChargeView, "owner">) =>
  c.owner.kind === "event" ? `/events/${c.owner.id}/money` : `/series/${c.owner.id}/money`;

function ChargeRow({ c, aside }: { c: ChargeView; aside: React.ReactNode }) {
  return (
    <li>
      <Link href={hrefOf(c)} className="-mx-2 flex min-h-14 items-center gap-3 rounded-xl px-2 py-1.5 hover:bg-ground">
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate font-semibold">
            {c.owner.title} · {c.label}
          </span>
          <span className="truncate text-[13px] text-muted">
            {[c.owner.when, c.collector ? `collector ${c.collector.name}` : null].filter(Boolean).join(" · ")}
          </span>
        </span>
        {aside}
        <Chevron />
      </Link>
    </li>
  );
}

async function Content() {
  const session = await requireCrew();
  const { ctx } = session;
  const m = await read(ctx, getMoneySummary, {});
  const chargeById = new Map([...m.open, ...m.settled, ...m.drafts].map((c) => [c.id, c]));

  return (
    <CrewScope session={session} tag={false}>
      <div className="flex flex-col gap-4 px-4">
        <section aria-labelledby="owed" className="flex flex-col gap-1 rounded-2xl bg-ink p-4 text-white">
          <h2 id="owed" className="text-[13px] font-bold tracking-wide text-[#c9ccd3] uppercase">
            Outstanding
          </h2>
          <p className="flex items-baseline gap-2">
            <span className="font-display text-[40px] leading-none font-bold">{m.outstanding}</span>
            <span className="text-[15px] text-[#c9ccd3]">
              {m.byPerson.length
                ? `owed by ${m.byPerson.length} ${m.byPerson.length === 1 ? "person" : "people"}`
                : m.drafts.length
                  ? `${m.drafts.length} ${m.drafts.length === 1 ? "draft" : "drafts"} to finalize`
                  : "all settled"}
            </span>
          </p>
          <p className="text-[13px] text-[#c9ccd3]">
            Only finalized shares count. ocaptain records payments; it never moves money.
          </p>
        </section>

        <Card aria-labelledby="who" className="flex flex-col gap-1">
          <SectionTitle id="who">Who owes</SectionTitle>
          {m.byPerson.length ? (
            <ul className="flex flex-col divide-y divide-line">
              {m.byPerson.map((p) => (
                <li key={p.personId} className="flex flex-col gap-1 py-2">
                  <span className="flex items-baseline justify-between gap-2">
                    <Link href={`/people/${p.personId}`} className="font-semibold hover:text-accent">
                      {p.name}
                    </Link>
                    <span className="font-semibold text-warn-ink">{p.owes}</span>
                  </span>
                  <span className="flex flex-wrap gap-x-3 gap-y-1 text-[13px]">
                    {p.charges.map((ch) => {
                      const c = chargeById.get(ch.chargeId);
                      return c ? (
                        <Link
                          key={ch.chargeId}
                          href={hrefOf(c)}
                          className="text-ink-2 underline-offset-4 hover:underline"
                        >
                          {ch.title} {ch.amount}
                        </Link>
                      ) : (
                        <span key={ch.chargeId} className="text-ink-2">
                          {ch.title} {ch.amount}
                        </span>
                      );
                    })}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <Empty>Nobody owes anything right now.</Empty>
          )}
        </Card>

        {m.drafts.length > 0 && (
          <Card aria-labelledby="drafts" className="flex flex-col gap-1">
            <SectionTitle id="drafts" aside="Finalize to lock what people owe">
              Drafts
            </SectionTitle>
            <ul>
              {m.drafts.map((c) => (
                <ChargeRow
                  key={c.id}
                  c={c}
                  aside={
                    <span className="text-sm text-ink-2">
                      {c.estimate?.each
                        ? `Est. ${c.estimate.each} each`
                        : c.estimate
                          ? `Est. ${c.estimate.total}`
                          : c.total}
                    </span>
                  }
                />
              ))}
            </ul>
          </Card>
        )}

        <Card aria-labelledby="open" className="flex flex-col gap-1">
          <SectionTitle id="open">Open charges</SectionTitle>
          {m.open.length ? (
            <ul>
              {m.open.map((c) => (
                <ChargeRow
                  key={c.id}
                  c={c}
                  aside={
                    <Chip ok={false}>
                      {c.outstanding} left · {c.paidCount}/{c.shareCount}
                    </Chip>
                  }
                />
              ))}
            </ul>
          ) : (
            <Empty>No open charges.</Empty>
          )}
        </Card>

        {m.settled.length > 0 && (
          <Card aria-labelledby="settled" className="flex flex-col gap-1">
            <SectionTitle id="settled">Settled</SectionTitle>
            <ul>
              {m.settled.map((c) => (
                <ChargeRow key={c.id} c={c} aside={<Chip ok>All paid · {c.total}</Chip>} />
              ))}
            </ul>
          </Card>
        )}
      </div>
    </CrewScope>
  );
}
