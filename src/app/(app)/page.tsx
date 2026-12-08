import Link from "next/link";
import { Suspense } from "react";
import { myAccountPushAction } from "@/app/actions";
import { CrewScope } from "@/app/_ui/CrewScope";
import { CrewSwitcher } from "@/app/_ui/CrewSwitcher";
import { CrewLine, EmojiTile } from "@/app/_ui/look";
import { EventCard, hasEnded } from "@/app/_ui/EventCard";
import { KindFilter, KINDS } from "@/app/_ui/KindFilter";
import { PushOffer, PushProvider } from "@/app/_ui/PushToggle";
import { TabHeader } from "@/app/_ui/TabHeader";
import { btn, Card, Chevron, cx, Empty, kindLabel, SectionTitle, Skeleton } from "@/app/_ui/ui";
import { draftChatUpdate, getAttention, getCrew, listEvents } from "@/core/commands";
import { PUSH_KINDS } from "@/db/schema";
import { attentionPath } from "@/domain/attention";
import { localDate } from "@/domain/time";
import { parseIsoDate, toIsoDate } from "@/domain/recurrence";
import { read } from "@/lib/run";
import { captainPushOffer } from "@/lib/push";
import { requireCrew } from "@/lib/session";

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
  const sp = await searchParams;
  const kindParam = sp.kind;
  const joined = sp.joined === "1";
  const kind = KINDS.find((k) => k === kindParam);
  const date = new Date();
  const now = date.getTime();
  const today = localDate(date, crew.timezone);
  const [attention, events, info, lately] = await Promise.all([
    read(ctx, getAttention, {}),
    read(ctx, listEvents, { from: today, to: toIsoDate(parseIsoDate(today) + 10 * 86_400_000) }),
    read(ctx, getCrew, {}),
    read(ctx, listEvents, { from: toIsoDate(parseIsoDate(today) - 86_400_000), to: today }),
  ]);
  // The day after a one-off game: offer to run it back (ideation review M4).
  const runBack = lately.filter(
    (e) =>
      !e.series &&
      e.status === "scheduled" &&
      hasEnded(e, now) &&
      now - Date.parse(e.endsAt ?? e.startsAt) < 36 * 3600_000,
  );
  const shown = kind ? events.filter((e) => e.kind === kind) : events;
  // A ready-made update per upcoming event, for one-tap Share on its card.
  const updates = new Map(
    await Promise.all(
      shown
        .filter((e) => e.status === "scheduled" && !hasEnded(e, now))
        .map(async (e) => [e.id, await read(ctx, draftChatUpdate, { eventId: e.id })] as const),
    ),
  );
  // A new crew: guide the setup instead of showing filters and an empty activity log.
  const settingUp = info.people < 4 || (events.length === 0 && attention.items.length === 0);
  const urgent = attention.items.filter((a) => a.severity === "high").length;
  // Offer this captain notifications once per device (ADR 0016 addenda): what needs them in this crew, and
  // their own games if they play here. The account's switch, the same one as on My games and in Settings.
  const offerPush = await captainPushOffer(
    session.user.id,
    crew.crewId,
    PUSH_KINDS.filter((k) => info.push.kinds[k]),
  );

  return (
    <CrewScope session={session} tag={false}>
      <TabHeader
        title="This week"
        band
        actions={<NewMenu />}
        crew={
          memberships.length > 1 ? (
            <span className="flex min-w-0 flex-1 items-center gap-2">
              <EmojiTile emoji={crew.look.emoji} size="sm" />
              {/* Keyed by crew: Next keeps this page mounted across navigations and the select would
                  keep the last choice, naming a crew other than the one shown (defaultValue only seeds it). */}
              <CrewSwitcher key={crew.crewId} current={crew.crewId} crews={memberships} />
            </span>
          ) : (
            <CrewLine look={crew.look} name={crew.name} className="text-sm" />
          )
        }
      />

      <div className="flex flex-col gap-3 px-4">
        {joined && (
          <p role="status" className="rounded-xl bg-accent-tint px-3 py-2 text-sm font-semibold text-accent-ink">
            You’re now a co-captain of {crew.name}.
          </p>
        )}
        {attention.items.length > 0 && (
          // Starts closed so the week's events lead, unless something is urgent.
          <Card aria-labelledby="attn" className="py-1">
            <details className="group" open={urgent > 0}>
              <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 [&::-webkit-details-marker]:hidden">
                <h2 id="attn" className="text-[13px] font-bold tracking-wide text-warn-ink uppercase">
                  Needs attention · {attention.items.length}
                  {urgent > 0 && <span className="text-warn-ink normal-case"> ({urgent} urgent)</span>}
                </h2>
                <span aria-hidden="true" className="text-muted transition-transform group-open:rotate-90">
                  <Chevron />
                </span>
              </summary>
              <div className="flex flex-col gap-2.5 pb-3">
                {attention.items.map((a) => (
                  <Link
                    key={`${a.kind}:${a.eventId ?? a.seriesId}:${a.chargeId ?? ""}`}
                    href={attentionPath(a)}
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

        {runBack.map((e) => (
          <Link
            key={e.id}
            href={`/events/${e.id}#run-it-back`}
            className="flex min-h-11 items-center justify-between gap-2 rounded-xl border border-line bg-surface px-3 py-2 text-sm"
          >
            <span>
              <strong className="font-semibold">{e.title}</strong> was {e.localDate === today ? "today" : "yesterday"}.{" "}
              <span className="font-semibold text-accent">Run it back?</span>
            </span>
            <Chevron />
          </Link>
        ))}

        {settingUp ? (
          <SetUp people={info.people} organizers={info.organizers.length} />
        ) : (
          <Link
            href="/activity"
            className="flex min-h-11 items-center justify-between gap-2 rounded-xl bg-accent-tint px-3 text-sm font-semibold text-accent-ink"
          >
            Recent changes and undo
            <Chevron />
          </Link>
        )}

        {offerPush && (
          <PushProvider
            vapidPublicKey={offerPush.vapidPublicKey}
            kinds={offerPush.kinds}
            pitch={offerPush.pitch}
            offerTitle="Notifications for your crew?"
            action={myAccountPushAction}
            hidden={{}}
          >
            <PushOffer />
          </PushProvider>
        )}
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
        {!settingUp && <KindFilter kind={kind} hrefFor={(k) => (k ? `/?kind=${k}` : "/")} />}
      </div>
      <div className="flex flex-col gap-3 px-4">
        {shown.length ? (
          shown.map((e) => {
            const u = updates.get(e.id);
            return <EventCard key={e.id} e={e} now={now} share={u ? { text: u.text, url: u.rsvpUrl } : null} />;
          })
        ) : (
          <Empty>
            {kind ? `No ${kindLabel(kind).toLowerCase()} events in the next 10 days.` : "Nothing in the next 10 days."}{" "}
            <Link href="/events/new" className="font-semibold text-accent underline">
              Add an event
            </Link>
          </Empty>
        )}
      </div>
    </CrewScope>
  );
}

/** "+ New": an event or a series. */
function NewMenu() {
  return (
    <details className="relative flex-none">
      <summary className={cx(btn.primary, "list-none [&::-webkit-details-marker]:hidden")}>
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
      </summary>
      <div className="absolute right-0 z-20 mt-1 flex w-48 flex-col rounded-xl border border-line bg-surface p-1 shadow-lg">
        <Link
          href="/events/new"
          className="flex min-h-11 items-center rounded-lg px-3 text-sm font-semibold hover:bg-ground"
        >
          Event
        </Link>
        <Link
          href="/series/new"
          className="flex min-h-11 items-center rounded-lg px-3 text-sm font-semibold hover:bg-ground"
        >
          Series (league, weekly)
        </Link>
      </div>
    </details>
  );
}

/** First run: what to set up, in order. Disappears once there are people and events. */
function SetUp({ people, organizers }: { people: number; organizers: number }) {
  const steps = [
    {
      href: "/people",
      label: "Add your players",
      hint: "Names and positions; paste a list from the chat.",
      done: people >= 4,
    },
    {
      href: "/series/new",
      label: "Set up a league or weekly game",
      hint: "Makes every week's event at once.",
      done: false,
    },
    { href: "/events/new", label: "Or add a one-off event", hint: "Tournament, pickup, open gym.", done: false },
    {
      href: "/settings#captains",
      label: "Invite a co-captain",
      hint: "Optional: someone to share the work.",
      done: organizers > 1,
    },
  ];
  return (
    <Card aria-labelledby="setup" className="flex flex-col gap-1">
      <SectionTitle id="setup">Get set up</SectionTitle>
      <ol className="flex flex-col">
        {steps.map((s) => (
          <li key={s.href}>
            <Link
              href={s.href}
              className="-mx-2 flex min-h-14 items-center gap-3 rounded-xl px-2 py-1.5 hover:bg-ground"
            >
              <span
                aria-hidden="true"
                className={cx(
                  "flex h-6 w-6 flex-none items-center justify-center rounded-full border text-xs font-bold",
                  s.done ? "border-accent bg-accent text-white" : "border-line-strong",
                )}
              >
                {s.done ? "✓" : ""}
              </span>
              <span className="flex-1 text-sm">
                <span className="font-semibold">{s.label}</span>
                {s.done && <span className="sr-only"> (done)</span>}
                <span className="block text-muted">{s.hint}</span>
              </span>
              <Chevron />
            </Link>
          </li>
        ))}
      </ol>
    </Card>
  );
}
