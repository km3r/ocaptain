import Link from "next/link";
import { Suspense } from "react";
import { CrewScope } from "@/app/_ui/CrewScope";
import { CrewSwitcher } from "@/app/_ui/CrewSwitcher";
import { EventCard } from "@/app/_ui/EventCard";
import { btn, Card, Chevron, cx, Empty, kindLabel, SectionTitle, Skeleton } from "@/app/_ui/ui";
import { getAttention, listEvents, type EventSummary } from "@/core/commands";
import { localDate } from "@/domain/time";
import { parseIsoDate, toIsoDate } from "@/domain/recurrence";
import { read } from "@/lib/run";
import { requireCrew } from "@/lib/session";

const KINDS: EventSummary["kind"][] = ["league", "tournament", "pickup", "open_gym"];

export default function Home({ searchParams }: PageProps<"/">) {
  return (
    <Suspense fallback={<Skeleton />}>
      <HomeContent searchParams={searchParams} />
    </Suspense>
  );
}

async function HomeContent({ searchParams }: Pick<PageProps<"/">, "searchParams">) {
  const session = await requireCrew();
  const { ctx, crew, memberships } = session;
  const kindParam = (await searchParams).kind;
  const kind = KINDS.find((k) => k === kindParam);
  const today = localDate(new Date(), crew.timezone);
  const [attention, events] = await Promise.all([
    read(ctx, getAttention, {}),
    read(ctx, listEvents, { from: today, to: toIsoDate(parseIsoDate(today) + 10 * 86_400_000) }),
  ]);
  const shown = kind ? events.filter((e) => e.kind === kind) : events;

  return (
    <CrewScope session={session} tag={false}>
      <header className="flex flex-col gap-3.5 px-5 pt-5 pb-3">
        <div className="flex items-center justify-between gap-2">
          {memberships.length > 1 ? (
            // Keyed by crew: Next keeps this page mounted across navigations and the select would
            // keep the last choice, naming a crew other than the one shown (defaultValue only seeds it).
            <CrewSwitcher key={crew.crewId} current={crew.crewId} crews={memberships} />
          ) : (
            <span className="min-w-0 truncate text-sm font-semibold text-ink-2">{crew.name}</span>
          )}
          <Link href="/events/new" className={cx(btn.primary, "flex-none")}>
            <svg
              width="18"
              height="18"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.2"
              aria-hidden="true"
            >
              <path d="M12 5v14M5 12h14" />
            </svg>
            New
          </Link>
        </div>
        <h1 className="font-display text-[34px] leading-[1.05] font-bold tracking-tight">This week</h1>
      </header>

      <div className="flex flex-col gap-3 px-4">
        {attention.items.length > 0 && (
          // Starts closed so the week's events lead; the count in the summary says whether to open it.
          <Card aria-labelledby="attn" className="py-1">
            <details className="group">
              <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 [&::-webkit-details-marker]:hidden">
                <h2 id="attn" className="text-[13px] font-bold tracking-wide text-warn-ink uppercase">
                  Needs attention · {attention.items.length}
                </h2>
                <span aria-hidden="true" className="text-muted transition-transform group-open:rotate-90">
                  <Chevron />
                </span>
              </summary>
              <div className="flex flex-col gap-2.5 pb-3">
                {attention.items.map((a) => (
                  <Link
                    key={`${a.kind}:${a.eventId ?? a.seriesId}:${a.chargeId ?? ""}`}
                    href={a.eventId ? `/events/${a.eventId}` : `/series/${a.seriesId}`}
                    className="flex min-h-11 items-start gap-2.5 text-sm leading-snug hover:text-accent"
                  >
                    <span
                      aria-hidden="true"
                      className={cx(
                        "mt-1.5 h-2 w-2 flex-none rounded-full",
                        a.severity === "high" ? "bg-warn" : "bg-line-strong",
                      )}
                    />
                    <span className="flex-1">
                      <strong className="font-semibold">{a.title}</strong>
                      {a.severity === "high" && <span className="sr-only"> (urgent)</span>}
                      <br />
                      <span className="text-muted">
                        {a.when} · {a.detail}
                      </span>
                    </span>
                    <span className="mt-0.5 text-muted">
                      <Chevron />
                    </span>
                  </Link>
                ))}
              </div>
            </details>
          </Card>
        )}

        <Link
          href="/settings#activity"
          className="flex min-h-11 items-center justify-between gap-2 rounded-xl bg-accent-tint px-3 text-sm font-semibold text-accent-ink"
        >
          Recent changes and undo
          <Chevron />
        </Link>
      </div>

      <div className="flex flex-col gap-2.5 px-5 pt-6 pb-2.5">
        <SectionTitle
          aside={
            <Link href="/events" className="underline underline-offset-4">
              All events
            </Link>
          }
        >
          Upcoming
        </SectionTitle>
        <nav aria-label="Filter by kind" className="pill-row -mr-5 flex gap-1.5 overflow-x-auto pr-5">
          {[undefined, ...KINDS].map((k) => {
            const on = k === kind;
            return (
              <Link
                key={k ?? "all"}
                href={k ? `/?kind=${k}` : "/"}
                aria-current={on ? "true" : undefined}
                className={cx(
                  "inline-flex h-11 flex-none items-center rounded-full border px-3.5 text-[13px] font-semibold",
                  on ? "border-ink bg-ink text-white" : "border-line-strong bg-surface",
                )}
              >
                {k ? kindLabel(k) : "All"}
              </Link>
            );
          })}
        </nav>
      </div>
      <div className="flex flex-col gap-3 px-4">
        {shown.length ? (
          shown.map((e) => <EventCard key={e.id} e={e} />)
        ) : (
          <Empty>
            Nothing in the next 10 days.{" "}
            <Link href="/events/new" className="font-semibold text-accent underline">
              Add an event
            </Link>
          </Empty>
        )}
      </div>
    </CrewScope>
  );
}
