import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { CrewScope } from "@/app/_ui/CrewScope";
import { NewMenu } from "@/app/_ui/NewMenu";
import { TabHeader } from "@/app/_ui/TabHeader";
import { EventCard, hasEnded } from "@/app/_ui/EventCard";
import { KindFilter, KINDS } from "@/app/_ui/KindFilter";
import { btn, Card, Chevron, Empty, kindLabel, SectionTitle, Skeleton } from "@/app/_ui/ui";
import { draftChatUpdate, listEvents, listSeries, type EventSummary } from "@/core/commands";
import { parseIsoDate, toIsoDate } from "@/domain/recurrence";
import { localDate } from "@/domain/time";
import { read } from "@/lib/run";
import { requireCrew } from "@/lib/session";

export const metadata: Metadata = { title: "Events" };
const DAY = 86_400_000;
/** Games this close get a one-tap Share (moved here from Home, which keeps it on its Next up card). */
const SHARE_DAYS = 10;

export default function Events({ searchParams }: PageProps<"/events">) {
  return (
    <>
      <TabHeader title="Events" actions={<NewMenu />} />
      <Suspense fallback={<Skeleton heading={false} />}>
        <EventsContent searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function EventsContent({ searchParams }: Pick<PageProps<"/events">, "searchParams">) {
  const session = await requireCrew();
  const { ctx, crew } = session;
  const sp = await searchParams;
  const past = sp.when === "past";
  const kind = KINDS.find((k) => k === sp.kind);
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
  const ordered = (past ? [...events].reverse() : events).filter((e) => !kind || e.kind === kind);
  const weeks = byWeek(ordered);
  const now = new Date().getTime();
  const shareUntil = toIsoDate(parseIsoDate(today) + SHARE_DAYS * DAY);
  // A ready-made update per game this week and next (draft_chat_update), for one-tap Share on its card.
  const updates = past
    ? new Map<string, { text: string; url: string | null }>()
    : new Map(
        await Promise.all(
          ordered
            .filter((e) => e.status === "scheduled" && e.localDate <= shareUntil && !hasEnded(e, now))
            .map(async (e) => {
              const u = await read(ctx, draftChatUpdate, { eventId: e.id });
              return [e.id, { text: u.text, url: u.rsvpUrl }] as const;
            }),
        ),
      );
  const query = (k: string | undefined, when: boolean) => {
    const q = new URLSearchParams();
    if (when) q.set("when", "past");
    if (k) q.set("kind", k);
    return q.size ? `/events?${q}` : "/events";
  };

  return (
    <CrewScope session={session} tag={false}>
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
                        · {kindLabel(x.kind)}
                        {x.regulars || x.kind !== "open_gym"
                          ? ` · ${x.regulars} regular${x.regulars === 1 ? "" : "s"}`
                          : ""}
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

        <div className="flex flex-col gap-2.5 px-1">
          <SectionTitle
            aside={
              <Link
                href={query(kind, !past)}
                className="inline-flex min-h-11 items-center underline underline-offset-4"
              >
                {past ? "Upcoming games" : "Past games"}
              </Link>
            }
          >
            {past ? "Past games" : "Upcoming"}
          </SectionTitle>
          <KindFilter kind={kind} hrefFor={(k) => query(k, past)} inset={4} />
        </div>
        <div className="flex flex-col gap-5">
          {weeks.length ? (
            weeks.map((w) => (
              <section key={w.key} aria-label={w.label} className="flex flex-col gap-3">
                <h2 className="px-1 text-[13px] font-bold tracking-wide text-ink-2 uppercase">{w.label}</h2>
                {w.events.map((e) => (
                  <EventCard key={e.id} e={e} now={past ? undefined : now} share={updates.get(e.id) ?? null} />
                ))}
              </section>
            ))
          ) : (
            <Empty>
              No {past ? "past" : "upcoming"} {kind ? `${kindLabel(kind).toLowerCase()} ` : ""}events.
            </Empty>
          )}
        </div>
      </div>
    </CrewScope>
  );
}

/** Groups events by the week they're in (Monday first), keeping their order. */
function byWeek(events: readonly EventSummary[]) {
  const weeks: { key: string; label: string; events: EventSummary[] }[] = [];
  for (const e of events) {
    const day = parseIsoDate(e.localDate);
    const monday = day - ((new Date(day).getUTCDay() + 6) % 7) * DAY;
    const key = toIsoDate(monday);
    const last = weeks.at(-1);
    if (last?.key === key) last.events.push(e);
    else
      weeks.push({
        key,
        label: `Week of ${new Date(monday).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" })}`,
        events: [e],
      });
  }
  return weeks;
}
