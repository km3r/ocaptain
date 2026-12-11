import Link from "next/link";
import { Suspense } from "react";
import { dismissAttentionAction, myAccountPushAction, myRsvpAction } from "@/app/actions";
import { CrewScope } from "@/app/_ui/CrewScope";
import { CrewSwitcher } from "@/app/_ui/CrewSwitcher";
import { CrewLine, EmojiTile } from "@/app/_ui/look";
import { EventCard, hasEnded } from "@/app/_ui/EventCard";
import { SubmitButton } from "@/app/_ui/forms";
import { MarkSeen } from "@/app/_ui/MarkSeen";
import { EventCard as PlayerCard } from "@/app/_ui/PlayerGames";
import { PushOffer, PushProvider } from "@/app/_ui/PushToggle";
import { TabHeader } from "@/app/_ui/TabHeader";
import { Card, Chevron, Chip, cx, Empty, kindLabel, SectionTitle, Skeleton } from "@/app/_ui/ui";
import { labelCrews } from "@/core/account";
import {
  draftChatUpdate,
  getAttention,
  getCrew,
  getPlayerView,
  listEvents,
  type AttentionView,
  type EventSummary,
  type PlayerEvent,
} from "@/core/commands";
import { PUSH_KINDS } from "@/db/schema";
import { attentionPath } from "@/domain/attention";
import { nextUp } from "@/domain/next-up";
import { localDate, zonedToUtc } from "@/domain/time";
import { parseIsoDate, toIsoDate } from "@/domain/recurrence";
import { COOKIES } from "@/lib/cookie-names";
import { read } from "@/lib/run";
import { captainPushOffer } from "@/lib/push";
import { newChanges } from "@/lib/seen";
import { myPlayers, requireCrew, requirePlayer } from "@/lib/session";
import { listMyInvites, type MyInvite } from "@/core/community";
import { db } from "@/db/client";

const DAY = 86_400_000;
/** How far Home looks ahead; Events has the rest. */
const WEEK_DAYS = 10;
/** Needs attention shows this many; the rest fold under "See all". */
const ATTENTION_SHOWN = 3;

export default function Home({ searchParams }: PageProps<"/">) {
  return (
    <Suspense fallback={<Skeleton />}>
      <HomeContent searchParams={searchParams} />
    </Suspense>
  );
}

/** One game on Home's week: this crew's (you run it) or another crew's you play in (from My games). */
type WeekGame =
  | { role: "crew"; e: EventSummary; start: Date; end: Date | null; leads: boolean }
  | {
      role: "play";
      e: PlayerEvent;
      personId: string;
      crewId: string;
      crew: string;
      start: Date;
      end: Date | null;
      leads: boolean;
    };

async function HomeContent({ searchParams }: Pick<PageProps<"/">, "searchParams">) {
  const session = await requireCrew();
  const { ctx, crew, memberships } = session;
  const sp = await searchParams;
  const joined = sp.joined === "1";
  const date = new Date();
  const now = date.getTime();
  const today = localDate(date, crew.timezone);
  const lastDay = toIsoDate(parseIsoDate(today) + WEEK_DAYS * DAY);
  const [attention, events, info, lately, changes, plays, invites] = await Promise.all([
    read(ctx, getAttention, {}),
    read(ctx, listEvents, { from: today, to: lastDay }),
    read(ctx, getCrew, {}),
    read(ctx, listEvents, { from: toIsoDate(parseIsoDate(today) - DAY), to: today }),
    newChanges(ctx),
    myPlayers(session.user.id),
    listMyInvites(db(), session.user.id),
  ]);
  // Games this account plays in other crews, over the same days (this crew's own are already in `events`).
  const elsewhere = plays.filter((p) => p.crewId !== crew.crewId);
  const weekEnd = zonedToUtc(toIsoDate(parseIsoDate(lastDay) + DAY), "00:00", crew.timezone).getTime();
  const [labels, views] = await Promise.all([
    labelCrews(
      db(),
      session.user.id,
      elsewhere.map((p) => ({ crewId: p.crewId, name: p.crewName })),
    ),
    Promise.all(
      elsewhere.map(async (p) => {
        const { ctx: playerCtx } = await requirePlayer(p.personId);
        return { p, v: await read(playerCtx, getPlayerView, { days: WEEK_DAYS + 1 }) };
      }),
    ),
  ]);
  const week: WeekGame[] = [
    ...events.map((e): WeekGame => ({
      role: "crew",
      e,
      start: new Date(e.startsAt),
      end: e.endsAt ? new Date(e.endsAt) : null,
      leads: e.status === "scheduled",
    })),
    ...views.flatMap(({ p, v }) =>
      v.events
        .filter((e) => Date.parse(e.startsAt) < weekEnd)
        .map((e): WeekGame => ({
          role: "play",
          e,
          personId: p.personId,
          crewId: p.crewId,
          crew: labels.get(p.crewId) ?? p.crewName,
          start: new Date(e.startsAt),
          end: e.endsAt ? new Date(e.endsAt) : null,
          leads: !e.cancelled && e.myStatus !== "out",
        })),
    ),
  ];
  // Next up is whatever comes first for you, running it or playing in it; the rest follow in time order.
  const { next, then } = nextUp(week, date);
  // The day after a one-off game: offer to run it back (ideation review M4).
  const runBack = lately.filter(
    (e) =>
      !e.series &&
      e.status === "scheduled" &&
      hasEnded(e, now) &&
      now - Date.parse(e.endsAt ?? e.startsAt) < 36 * 3600_000,
  );
  // A ready-made update for one-tap Share on the next game, when it's this crew's (Events has the rest).
  const update = next?.role === "crew" ? await read(ctx, draftChatUpdate, { eventId: next.e.id }) : null;
  // A new crew: guide the setup instead of an empty activity log.
  const settingUp = info.people < 4 || (events.length === 0 && attention.items.length === 0);
  const urgent = attention.items.filter((a) => a.severity === "high").length;
  const shownItems = attention.items.slice(0, ATTENTION_SHOWN);
  const moreItems = attention.items.slice(ATTENTION_SHOWN);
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

        {next && (
          <section aria-labelledby="next-up" className="flex flex-col gap-2.5">
            <div className="px-1">
              <SectionTitle id="next-up">{next.start.getTime() <= now ? "On now" : "Next up"}</SectionTitle>
            </div>
            {next.role === "crew" ? (
              <EventCard e={next.e} now={now} share={update ? { text: update.text, url: update.rsvpUrl } : null} />
            ) : (
              <PlayerCard
                e={next.e}
                rsvp={{ action: myRsvpAction, hidden: { personId: next.personId } }}
                icsHref={(id) => `/me/${next.personId}/e/${id}/game.ics`}
                crew={`You play · ${next.crew}`}
              />
            )}
          </section>
        )}

        {attention.items.length > 0 && (
          <Card aria-labelledby="attn" className="flex flex-col gap-1 py-2">
            <h2
              id="attn"
              className="flex min-h-9 items-center text-[13px] font-bold tracking-wide text-warn-ink uppercase"
            >
              <span>
                Needs attention · {attention.items.length}
                {urgent > 0 && <span className="text-warn-ink normal-case"> ({urgent} urgent)</span>}
              </span>
            </h2>
            <div className="flex flex-col gap-2.5">
              {shownItems.map((a) => (
                <AttentionRow key={attentionKey(a)} a={a} />
              ))}
            </div>
            {moreItems.length > 0 && (
              <details className="group">
                <summary className="flex min-h-11 cursor-pointer list-none items-center gap-1 text-[13px] font-semibold text-ink-2 underline underline-offset-4 group-open:hidden [&::-webkit-details-marker]:hidden">
                  See all {attention.items.length}
                </summary>
                <div className="flex flex-col gap-2.5 pt-2.5">
                  {moreItems.map((a) => (
                    <AttentionRow key={attentionKey(a)} a={a} />
                  ))}
                </div>
              </details>
            )}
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

        <InviteRow invites={invites} />

        {settingUp ? (
          <SetUp people={info.people} organizers={info.organizers.length} />
        ) : (
          // Only what others (people, agents, links, your other devices) changed since this device last looked.
          changes.count > 0 && (
            <Link
              href="/activity"
              className="flex min-h-11 items-center justify-between gap-2 rounded-xl bg-accent-tint px-3 text-sm font-semibold text-accent-ink"
            >
              {changes.more ? `${changes.count}+` : changes.count} new{" "}
              {changes.count === 1 && !changes.more ? "change" : "changes"} since you last looked
              <Chevron />
            </Link>
          )
        )}
        <MarkSeen cookie={COOKIES.seen} crewId={crew.crewId} cursor={changes.cursor} />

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

      <div className="flex flex-col gap-2.5 px-4 pt-5">
        {then.length > 0 && (
          <section aria-labelledby="then" className="flex flex-col gap-2">
            <div className="px-1">
              <SectionTitle id="then">{next ? "Then" : "Coming up"}</SectionTitle>
            </div>
            <ul className="flex flex-col divide-y divide-line overflow-hidden rounded-2xl border border-line bg-surface">
              {then.map((g) => (
                <li key={g.e.id}>
                  <WeekRow g={g} />
                </li>
              ))}
            </ul>
          </section>
        )}
        {!next && then.length === 0 && (
          <Empty>
            Nothing in the next {WEEK_DAYS} days.{" "}
            <Link href="/events/new" className="font-semibold text-accent underline">
              Add an event
            </Link>
          </Empty>
        )}
        <nav aria-label="More games" className="flex justify-center gap-6">
          <Link href="/events" className="inline-flex min-h-11 items-center text-sm underline underline-offset-4">
            Full schedule
          </Link>
          {/* A captain who plays (here or in another crew) reaches all their own games from here. */}
          {plays.length > 0 && (
            <Link href="/me" className="inline-flex min-h-11 items-center text-sm underline underline-offset-4">
              My games
            </Link>
          )}
        </nav>
      </div>
    </CrewScope>
  );
}

const attentionKey = (a: AttentionView) => `${a.kind}:${a.eventId ?? a.seriesId}:${a.chargeId ?? ""}`;

function AttentionRow({ a }: { a: AttentionView }) {
  return (
    <div className="flex items-start gap-1">
      <Link
        href={attentionPath(a)}
        className="flex min-h-11 flex-1 items-start gap-2.5 text-sm leading-snug hover:text-accent"
      >
        <span
          aria-hidden="true"
          className={cx("mt-1.5 h-2 w-2 flex-none rounded-full", a.severity === "high" ? "bg-warn" : "bg-line-strong")}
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
      {a.dismissable && a.eventId && (
        // Reminders only (ADR 0021): put away for the whole crew; Activity has Undo.
        <form action={dismissAttentionAction}>
          <input type="hidden" name="kind" value={a.kind} />
          <input type="hidden" name="eventId" value={a.eventId} />
          <SubmitButton
            className="min-h-11 min-w-11 px-2 text-[13px] font-semibold text-ink-2 underline underline-offset-4 hover:text-accent disabled:opacity-50"
            pendingLabel="…"
            aria-label={`Dismiss: ${a.title}`}
          >
            Dismiss
          </SubmitButton>
        </form>
      )}
    </div>
  );
}

/** "Sat", "12/19", "7:00 pm" from "Sat 12/19 · 7:00 pm" (the one display format, in the game's crew time zone). */
function whenParts(when: string) {
  const [day = "", time = ""] = when.split(" · ");
  const [dow = "", date = ""] = day.split(" ");
  return { dow, date, time };
}

/**
 * One later game on Home, in one line. This crew's say how the court looks (in words and colour); games you
 * play in other crews say "You play" and your answer, and open My games, where you answer.
 */
function WeekRow({ g }: { g: WeekGame }) {
  const { dow, date, time } = whenParts(g.e.when);
  const cancelled = g.role === "crew" ? g.e.status === "cancelled" : g.e.cancelled;
  return (
    <Link
      href={g.role === "crew" ? `/events/${g.e.id}` : `/me?crew=${g.crewId}`}
      className={cx(
        "flex min-h-15 items-center gap-3 px-3 py-2",
        g.role === "crew" ? "hover:bg-ground/50" : "bg-ground/60 hover:bg-ground",
      )}
    >
      <span className="flex w-10 flex-none flex-col items-center leading-tight">
        <span className="text-[11px] font-bold tracking-wide text-ink-2 uppercase">{dow}</span>
        <span className="font-display text-base font-bold">{date}</span>
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        {g.role === "play" && <span className="truncate text-xs font-semibold text-ink-2">You play · {g.crew}</span>}
        <span className="truncate text-[15px] font-semibold">{g.e.title}</span>
        <span className="text-[13px] text-muted">
          {kindLabel(g.e.kind)} · {time}
        </span>
      </span>
      <span className="flex-none text-right">
        {cancelled ? (
          <span className="text-[13px] font-bold text-warn-ink">Cancelled</span>
        ) : g.role === "crew" ? (
          <CrewStatus e={g.e} />
        ) : (
          <MyAnswer e={g.e} />
        )}
      </span>
    </Link>
  );
}

/** The court in a word: what's short, covered, or how many are in. */
function CrewStatus({ e }: { e: EventSummary }) {
  const c = e.coverage;
  if (c && c.inCount > 0) {
    if (!c.short) return <Chip ok>Covered</Chip>;
    const short = c.positions.filter((p) => p.short && !p.optional).map((p) => p.position);
    return <Chip ok={false}>{short.length ? `${short.join(", ")} short` : "Short"}</Chip>;
  }
  return (
    <span className="text-[13px] font-semibold text-ink-2">
      {e.capacity ? `${e.counts.in}/${e.capacity}` : `${e.counts.in} in`}
    </span>
  );
}

/** Your answer for a game you play in another crew, or a nudge to give one. */
function MyAnswer({ e }: { e: PlayerEvent }) {
  const words =
    e.myStatus === "in"
      ? "You’re in"
      : e.myStatus === "maybe"
        ? "Maybe"
        : e.myStatus === "waitlist"
          ? "Waitlist"
          : e.myStatus === "out"
            ? "Can’t make it"
            : null;
  if (words) {
    return (
      <span className={cx("text-[13px] font-semibold", e.myStatus === "out" ? "text-muted" : "text-accent-ink")}>
        {words}
      </span>
    );
  }
  return e.canRsvp ? <span className="text-[13px] font-semibold text-accent">Answer</span> : null;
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
      href: "/settings/captains",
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

/**
 * An invite to play somewhere (review 2026-12-10 #4): it waits at My games, and the app opens on Home. A captain
 * who already plays gets a plain "My games" link under the week instead of a banner.
 */
function InviteRow({ invites }: { invites: MyInvite[] }) {
  const [invite] = invites;
  if (!invite) return null;
  return (
    <Link
      href="/me"
      className="flex min-h-11 items-center justify-between gap-2 rounded-xl bg-accent-tint px-3 py-2 text-sm text-accent-ink"
    >
      <span>
        {invites.length === 1
          ? `${invite.invitedBy ?? "A captain"} invited you to play in ${invite.crew}.`
          : `${invites.length} invites to play.`}{" "}
        <span className="font-semibold">Open My games</span>
      </span>
      <Chevron />
    </Link>
  );
}
