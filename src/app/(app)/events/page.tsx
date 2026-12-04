import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { CrewScope } from "@/app/_ui/CrewScope";
import { EventCard } from "@/app/_ui/EventCard";
import { btn, Card, Chevron, cx, Empty, kindLabel, PageHeader, SectionTitle, Skeleton } from "@/app/_ui/ui";
import { listEvents, listSeries } from "@/core/commands";
import { parseIsoDate, toIsoDate } from "@/domain/recurrence";
import { localDate } from "@/domain/time";
import { read } from "@/lib/run";
import { requireCrew } from "@/lib/session";

export const metadata: Metadata = { title: "Events" };
const DAY = 86_400_000;

export default function Events({ searchParams }: PageProps<"/events">) {
  return (
    <Suspense fallback={<Skeleton />}>
      <EventsContent searchParams={searchParams} />
    </Suspense>
  );
}

async function EventsContent({ searchParams }: Pick<PageProps<"/events">, "searchParams">) {
  const session = await requireCrew();
  const { ctx, crew } = session;
  const past = (await searchParams).when === "past";
  const today = localDate(new Date(), crew.timezone);
  const range = past
    ? { from: toIsoDate(parseIsoDate(today) - 90 * DAY), to: toIsoDate(parseIsoDate(today) - DAY) }
    : { from: today, to: toIsoDate(parseIsoDate(today) + 120 * DAY) };
  const [events, allSeries] = await Promise.all([
    read(ctx, listEvents, { ...range, includeCancelled: true, limit: 200 }),
    read(ctx, listSeries, { includeArchived: true }),
  ]);
  const series = allSeries.filter((x) => !x.archived);
  const archived = allSeries.filter((x) => x.archived);
  const ordered = past ? [...events].reverse() : events;

  return (
    <CrewScope session={session}>
      <PageHeader
        title="Events"
        actions={
          <Link href="/events/new" className={btn.primary}>
            New event
          </Link>
        }
      />
      <div className="flex flex-col gap-5 px-4">
        <Card className="flex flex-col gap-1 p-2">
          <div className="flex items-center justify-between px-2 pt-1">
            <SectionTitle>Series</SectionTitle>
            <Link href="/series/new" className={btn.quiet}>
              New series
            </Link>
          </div>
          {series.length ? (
            <ul>
              {series.map((x) => (
                <li key={x.id}>
                  <Link
                    href={`/series/${x.id}`}
                    className="flex min-h-11 items-center gap-2 rounded-xl px-2 py-1.5 text-sm hover:bg-ground"
                  >
                    <span className="flex-1">
                      <span className="font-semibold">{x.name}</span>{" "}
                      <span className="text-muted">
                        · {kindLabel(x.kind)} · {x.regulars} regular{x.regulars === 1 ? "" : "s"}
                        {x.subs ? `, ${x.subs} sub${x.subs === 1 ? "" : "s"}` : ""}
                      </span>
                    </span>
                    <span className="text-muted">
                      <Chevron />
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <p className="px-2 pb-2 text-sm text-muted">
              {archived.length
                ? "No active series."
                : "No series yet. A series groups a league season or a weekly open gym."}
            </p>
          )}
          {archived.length > 0 && (
            <details className="px-2 text-sm">
              <summary className="min-h-11 cursor-pointer py-2 font-semibold text-ink-2">
                Archived ({archived.length})
              </summary>
              <ul className="flex flex-col">
                {archived.map((x) => (
                  <li key={x.id}>
                    <Link
                      href={`/series/${x.id}`}
                      className="flex min-h-11 items-center underline-offset-4 hover:underline"
                    >
                      {x.name}
                    </Link>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </Card>

        <nav aria-label="Upcoming or past" className="flex gap-1.5">
          {[
            { href: "/events", label: "Upcoming", on: !past },
            { href: "/events?when=past", label: "Past", on: past },
          ].map((t) => (
            <Link
              key={t.href}
              href={t.href}
              aria-current={t.on ? "true" : undefined}
              className={cx(
                "inline-flex h-11 items-center rounded-full border px-4 text-[13px] font-semibold",
                t.on ? "border-ink bg-ink text-white" : "border-line-strong bg-surface",
              )}
            >
              {t.label}
            </Link>
          ))}
        </nav>
        <div className="flex flex-col gap-3">
          {ordered.length ? (
            ordered.map((e) => <EventCard key={e.id} e={e} />)
          ) : (
            <Empty>No {past ? "past" : "upcoming"} events.</Empty>
          )}
        </div>
      </div>
    </CrewScope>
  );
}
