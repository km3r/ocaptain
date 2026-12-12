import type { Metadata } from "next";
import Link from "next/link";
import { cache, Suspense } from "react";
import { addRsvpsAction, newLineupAction, removeRsvpsAction, repeatEventAction } from "@/app/actions";
import { CrewScope } from "@/app/_ui/CrewScope";
import { CopyText } from "@/app/_ui/CopyText";
import { CourtView } from "@/app/_ui/CourtView";
import { whereLine } from "@/app/_ui/EventCard";
import { ActionForm, SubmitButton } from "@/app/_ui/forms";
import { RsvpChoice } from "@/app/_ui/RsvpChoice";
import { RsvpLinkCard } from "@/app/_ui/RsvpLinkCard";
import { STATUS_LABEL } from "@/app/_ui/status";
import { PlayedWithList } from "@/app/_ui/Suggestions";
import {
  btn,
  Card,
  Chevron,
  Chip,
  CoverageChips,
  Empty,
  Field,
  inputClass,
  KindBadge,
  PageHeader,
  SectionTitle,
  selectClass,
  Skeleton,
} from "@/app/_ui/ui";
import {
  draftChatUpdate,
  draftRecap,
  getEvent,
  getRsvpLink,
  listPeople,
  suggestPeople,
  type CommandContext,
  type CoverageView,
  type EventDetail,
} from "@/core/commands";
import { POSITION_LABELS } from "@/domain/formats";
import { parseIsoDate, toIsoDate } from "@/domain/recurrence";
import { formatWhen, localDate } from "@/domain/time";
import { read } from "@/lib/run";
import { requireCrewAt } from "@/lib/session";

export const metadata: Metadata = { title: "Event" };

export default function EventPage({ params }: PageProps<"/events/[id]">) {
  return (
    <Suspense fallback={<Skeleton rows={4} />}>
      <EventContent params={params} />
    </Suspense>
  );
}

async function EventContent({ params }: Pick<PageProps<"/events/[id]">, "params">) {
  const { id } = await params;
  const session = await requireCrewAt({ event: id });
  const { ctx, crew } = session;
  const [e, update, quietUpdate, shortUpdate, people, rsvpLink] = await Promise.all([
    read(ctx, getEvent, { eventId: id }),
    read(ctx, draftChatUpdate, { eventId: id }),
    read(ctx, draftChatUpdate, { eventId: id, nudge: false }),
    read(ctx, draftChatUpdate, { eventId: id, details: false }),
    read(ctx, listPeople, {}),
    read(ctx, getRsvpLink, { eventId: id }),
  ]);
  const now = new Date();
  // After the game: the recap for the chat (M9).
  const recap =
    e.status === "scheduled" && Date.parse(e.startsAt) < now.getTime()
      ? await read(ctx, draftRecap, { eventId: id })
      : null;
  const endTime = e.endsAt ? formatWhen(new Date(e.endsAt), crew.timezone).split(" · ")[1] : null;
  const listed = new Set(e.rsvps.map((r) => r.personId));
  const addable = people.filter((p) => !listed.has(p.id));
  // Who's coming leads; people who can't come fold into one line (scheduled events only).
  const folding = e.status === "scheduled";
  const shown = folding ? e.rsvps.filter((r) => r.status !== "out") : e.rsvps;
  const cant = folding ? e.rsvps.filter((r) => r.status === "out") : [];
  // Invites nobody answered that can be cleared in one go; regulars come from the roster and stay.
  const unanswered = folding ? e.rsvps.filter((r) => r.status === "invited" && !r.fromRoster) : [];

  return (
    <CrewScope session={session}>
      <PageHeader
        back={{ href: "/", label: "This week" }}
        eyebrow={
          <span className="flex items-center gap-2">
            <KindBadge kind={e.kind} />
            {e.series && e.series.name !== e.title && (
              <Link
                href={`/series/${e.series.id}`}
                className="inline-flex min-h-11 items-center underline-offset-4 hover:underline"
              >
                {e.series.name}
              </Link>
            )}
          </span>
        }
        title={e.title}
        actions={
          <Link href={`/events/${e.id}/edit`} className={btn.secondary}>
            Edit
          </Link>
        }
      />
      <div className="flex flex-col gap-4 px-4">
        <div className="flex flex-col gap-1 px-1 text-[15px]">
          {e.status === "cancelled" && (
            <p role="status" className="mb-1 rounded-xl bg-warn-tint px-3 py-2 font-semibold text-warn-ink">
              Cancelled.{" "}
              <Link href="/activity" className="underline underline-offset-4">
                Undo it in Activity
              </Link>
            </p>
          )}
          <span className="font-semibold">
            {e.when}
            {endTime ? `–${endTime}` : ""}
          </span>
          {whereLine(e) &&
            (e.mapUrl ? (
              <a href={e.mapUrl} target="_blank" rel="noreferrer" className="text-ink-2 underline underline-offset-4">
                {whereLine(e)} · map
              </a>
            ) : (
              <span className="text-ink-2">{whereLine(e)}</span>
            ))}
          {e.opponent && !e.title.includes(e.opponent) && <span className="text-ink-2">vs {e.opponent}</span>}
          {e.notes && <p className="mt-1 text-sm whitespace-pre-line text-ink-2">{e.notes}</p>}
        </div>

        <Card aria-labelledby="rsvps" className="flex flex-col gap-1 px-2 py-3">
          <div className="px-2">
            <SectionTitle id="rsvps" aside="Tap a status to change it">
              Who’s coming
            </SectionTitle>
          </div>
          <RsvpSummary e={e} />
          {e.coverage && (
            <CoverageSummary
              coverage={e.coverage}
              subs={
                e.coverage.short && e.status === "scheduled" && Date.parse(e.startsAt) > now.getTime()
                  ? { ctx, eventId: e.id, timeZone: crew.timezone }
                  : null
              }
            />
          )}
          {e.rsvps.length ? (
            // The list folds under the count and chips: open while the game needs people, closed once it's full.
            <details className="group/list" open={!isFull(e)}>
              <summary className="mx-2 flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 border-t border-line text-sm font-semibold text-ink-2 [&::-webkit-details-marker]:hidden">
                <span>Everyone ({e.rsvps.length})</span>
                <span aria-hidden="true" className="text-muted transition-transform group-open/list:rotate-90">
                  <Chevron />
                </span>
              </summary>
              <ul className="flex flex-col">
                {shown.map((r) => (
                  <RsvpRow key={r.personId} e={e} r={r} />
                ))}
              </ul>
              {cant.length > 0 && (
                // People who can't come fold into one line; open it to change an answer.
                <details className="group mx-2 border-t border-line">
                  <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 text-sm text-ink-2 [&::-webkit-details-marker]:hidden">
                    <span>
                      {cant.length} can’t: {cant.map((r) => (r.note ? `${r.name} (${r.note})` : r.name)).join(", ")}
                    </span>
                    <span aria-hidden="true" className="text-muted transition-transform group-open:rotate-90">
                      <Chevron />
                    </span>
                  </summary>
                  <ul className="-mx-2 flex flex-col pb-1">
                    {cant.map((r) => (
                      <RsvpRow key={r.personId} e={e} r={r} />
                    ))}
                  </ul>
                </details>
              )}
            </details>
          ) : (
            <div className="px-2">
              <Empty>No one yet. Add people below, or share the link.</Empty>
            </div>
          )}
          {folding && (
            // Mounted while the game is on, so "Removed…, undo in Activity" stays once the button has gone.
            <ActionForm action={removeRsvpsAction} className="mx-2 gap-1 empty:hidden">
              {unanswered.length > 0 && (
                <>
                  <input type="hidden" name="eventId" value={e.id} />
                  <SubmitButton
                    pendingLabel="Removing…"
                    className="min-h-11 border-t border-line text-left text-sm font-semibold text-accent"
                  >
                    {unanswered.length === 1
                      ? `Remove ${unanswered[0]?.name ?? "the one"} (no answer)`
                      : `Remove the ${unanswered.length} with no answer`}
                  </SubmitButton>
                </>
              )}
            </ActionForm>
          )}
          {e.status === "scheduled" && (
            <details className="group mx-2 mt-1 border-t border-line pt-1" open={e.rsvps.length === 0}>
              <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 text-sm font-semibold text-accent [&::-webkit-details-marker]:hidden">
                <span aria-hidden="true">+</span> Add people
              </summary>
              <div className="pt-2 pb-1">
                <ActionForm action={addRsvpsAction} resetOnOk>
                  <input type="hidden" name="eventId" value={e.id} />
                  {addable.length > 0 && (
                    <Field label="Pick someone">
                      <select name="personId" defaultValue="" className={selectClass}>
                        <option value="">Choose…</option>
                        {addable.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name}
                            {p.positions.length ? ` (${p.positions.join("/")})` : ""}
                          </option>
                        ))}
                      </select>
                    </Field>
                  )}
                  <Field label="Or paste names" hint="Comma or line separated, e.g. from the group chat.">
                    <textarea name="names" rows={2} placeholder="Ren, Chloe" className={`${inputClass} py-2`} />
                  </Field>
                  <div className="flex items-end gap-2">
                    <Field label="As">
                      <select name="status" defaultValue="in" className={selectClass}>
                        <option value="in">In</option>
                        <option value="maybe">Maybe</option>
                        <option value="out">Out</option>
                        <option value="invited">Invited</option>
                      </select>
                    </Field>
                    <SubmitButton>Add</SubmitButton>
                  </div>
                </ActionForm>
              </div>
            </details>
          )}
        </Card>

        {e.coverage && (
          <Card aria-labelledby="lineups" className="flex flex-col gap-2">
            <SectionTitle id="lineups" aside={e.lineups.length ? "Tap to open the court" : undefined}>
              Lineups
            </SectionTitle>
            {e.lineups.length ? (
              <ul className="flex flex-col">
                {e.lineups.map((l) => {
                  const flagged = l.checks.filter((c) => !c.includes("(optional)")).length;
                  return (
                    <li key={l.id} className="border-b border-line last:border-b-0">
                      <Link
                        href={`/events/${e.id}/lineups/${l.id}`}
                        className="-mx-2 flex min-h-12 items-center justify-between gap-2 rounded-xl px-2 hover:bg-ground"
                      >
                        <span className="flex flex-col">
                          <span className="font-semibold">
                            {l.name}
                            {l.isPrimary && <span className="text-accent"> ★ (using this one)</span>}
                          </span>
                          <span className="text-[13px] text-muted">
                            {l.system === "typewriter" ? "Middle typewrites" : "Standard"}
                          </span>
                        </span>
                        <span className="flex items-center gap-2">
                          <Chip ok={flagged === 0}>{flagged === 0 ? "Checks OK" : `${flagged} to check`}</Chip>
                          <Chevron />
                        </span>
                      </Link>
                      {l.slots.length > 0 && (
                        <details className="group">
                          <summary className="flex min-h-11 cursor-pointer list-none items-center gap-1 text-sm font-semibold text-ink-2 [&::-webkit-details-marker]:hidden">
                            <span aria-hidden="true" className="text-muted transition-transform group-open:rotate-90">
                              <Chevron />
                            </span>
                            Who’s where
                          </summary>
                          <div className="pb-3">
                            <CourtView
                              label={`${l.name}: who’s where`}
                              format={e.format}
                              system={l.system}
                              startRotation={l.startRotation}
                              slots={l.slots}
                            />
                          </div>
                        </details>
                      )}
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="text-sm text-muted">No lineups yet.</p>
            )}
            {e.status === "scheduled" && (
              <form action={newLineupAction} className="flex flex-wrap gap-2">
                <input type="hidden" name="eventId" value={e.id} />
                <button className={e.lineups.length ? btn.secondary : btn.primary}>
                  {e.lineups.length ? "+ Another plan" : "Suggest a lineup"}
                </button>
              </form>
            )}
          </Card>
        )}

        <Card aria-labelledby="money" className="flex flex-col gap-2">
          <SectionTitle id="money">Money</SectionTitle>
          {e.charges.length ? (
            <ul className="flex flex-col gap-2 text-sm">
              {e.charges.map((c) => (
                <li key={c.id} className="flex items-center justify-between gap-2">
                  <span className="flex flex-col">
                    <span className="font-semibold">
                      {c.label} · {c.total}
                    </span>
                    <span className="text-muted">
                      {c.status === "draft"
                        ? "Estimate: nothing owed yet"
                        : c.unpaid.length
                          ? `${c.paidCount}/${c.shareCount} paid · owes: ${c.unpaid.map((u) => u.name).join(", ")}`
                          : `All ${c.shareCount} paid`}
                    </span>
                  </span>
                  <Chip ok={c.status === "final" && c.unpaid.length === 0}>
                    {c.status === "draft" ? "Estimate" : c.unpaid.length ? `${c.unpaid.length} unpaid` : "Paid"}
                  </Chip>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted">No costs yet.</p>
          )}
          <Link href={`/events/${e.id}/money`} className={`${btn.secondary} self-start`}>
            {e.charges.length ? "Open money" : "Add a cost"}
          </Link>
        </Card>

        {recap && (
          <Card aria-labelledby="recap" className="flex flex-col gap-3">
            <SectionTitle id="recap">Recap for {e.chat?.label ?? "the chat"}</SectionTitle>
            {recap.unfinalized.length > 0 && (
              <p className="rounded-xl bg-warn-tint px-3 py-2 text-sm text-warn-ink">
                {recap.unfinalized.map((c) => c.label).join(", ")} {recap.unfinalized.length === 1 ? "is" : "are"} still
                a draft, so the amounts are estimates.{" "}
                <Link href={`/events/${e.id}/money`} className="font-semibold underline underline-offset-4">
                  Lock amounts first
                </Link>
              </p>
            )}
            <CopyText
              text={recap.text}
              chat={recap.chat}
              label="Recap text"
              copyLabel="Copy recap"
              shareUrl={recap.payUrl}
            />
          </Card>
        )}

        {/* One share card (ADR 0018): the event's link, and the message for the chat. */}
        <RsvpLinkCard
          info={rsvpLink}
          messages={{ withNames: update.text, withoutNames: quietUpdate.text, short: shortUpdate.text }}
          chat={update.chat}
        />

        {!e.series && <RunItBack e={e} now={now} timeZone={crew.timezone} />}
      </div>
    </CrewScope>
  );
}

function RsvpRow({ e, r }: { e: EventDetail; r: EventDetail["rsvps"][number] }) {
  return (
    <li className="flex min-h-14 items-center gap-3 rounded-xl px-2 py-1.5">
      <span
        aria-hidden="true"
        className="flex h-9 w-9 flex-none items-center justify-center rounded-full bg-ground text-xs font-bold text-ink-2"
      >
        {r.name.slice(0, 2).toUpperCase()}
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <Link
          href={`/people/${r.personId}`}
          className="-my-2.5 inline-flex min-h-11 items-center truncate font-semibold hover:text-accent"
        >
          {r.name}
        </Link>
        <span className="truncate text-[13px] text-muted">
          {[
            r.waitlistPlace ? `#${r.waitlistPlace} in line` : null,
            r.positions.join(" / ") || "Any position",
            r.note,
            r.setBy === "player" ? "self" : null,
          ]
            .filter(Boolean)
            .join(" · ")}
        </span>
      </span>
      {e.status === "scheduled" ? (
        <RsvpChoice
          eventId={e.id}
          personId={r.personId}
          name={r.name}
          status={r.status}
          note={r.note}
          removable={!r.fromRoster}
        />
      ) : (
        <span className="text-sm text-ink-2">{STATUS_LABEL[r.status]}</span>
      )}
    </li>
  );
}

/**
 * Full: the format's lineup is covered (every required position and the headcount), or, without a format,
 * the capacity is reached. Anything else, open gym with no cap included, still needs people.
 */
function isFull(e: EventDetail): boolean {
  if (e.coverage) return e.coverage.inCount > 0 && !e.coverage.short;
  return e.capacity != null && e.counts.in >= e.capacity;
}

function RsvpSummary({ e }: { e: EventDetail }) {
  const parts = [
    "in",
    e.coverage && e.coverage.onCourt > 0 ? `need ${e.coverage.onCourt}` : null,
    e.capacity ? `cap ${e.capacity}` : null,
    e.counts.maybe ? `${e.counts.maybe} maybe` : null,
    e.counts.invited ? `${e.counts.invited} no answer` : null,
  ].filter(Boolean);
  return (
    <p className="flex items-baseline gap-2 px-2 pb-1 text-sm text-ink-2">
      <span className="font-display text-[22px] font-bold text-ink">{e.counts.in}</span>
      {parts.join(" · ")}
    </p>
  );
}

/** Same request, same answer: the short line's count and the list inside the fold share one read. */
const subsFor = cache((ctx: CommandContext, eventId: string) => read(ctx, suggestPeople, { eventId }));

type SubsProps = { ctx: CommandContext; eventId: string; timeZone: string };

/**
 * A short game: people happy to sub, from games the organizer played in their other crews, who'd fill what's
 * missing (ADR 0017), folded under one line. "Ask to sub" is an invite for this game; they answer at their My games.
 */
async function SubsYouPlayedWith({ ctx, eventId, timeZone }: SubsProps) {
  const s = await subsFor(ctx, eventId);
  if (!s.playedWith.length) return null;
  const short = s.event?.short.length ? s.event.short.join(", ") : "players";
  return (
    <details className="group border-t border-line">
      <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 text-sm font-semibold text-accent [&::-webkit-details-marker]:hidden">
        <span>Ask a sub ({s.playedWith.length})</span>
        <span aria-hidden="true" className="text-muted transition-transform group-open:rotate-90">
          <Chevron />
        </span>
      </summary>
      <section aria-labelledby="subs" className="flex flex-col gap-3 pt-1 pb-2">
        <div className="flex flex-col gap-0.5">
          <h3 id="subs" className="font-display text-lg font-semibold">
            Subs you’ve played with
          </h3>
          <p className="text-xs text-muted">Only you see this. Happy to sub, and could play {short}.</p>
        </div>
        <PlayedWithList
          people={s.playedWith}
          unlinked={s.unlinked}
          timeZone={timeZone}
          eventId={eventId}
          inviteLabel="Ask to sub"
        />
      </section>
    </details>
  );
}

/** "Short a middle and 2 more players." from the coverage, in words: spots nobody in can fill. */
function shortLine(coverage: CoverageView): string | null {
  if (!coverage.short) return null;
  const gaps = coverage.positions
    .filter((p) => p.short && !p.optional)
    .map((p) => {
      const n = p.need - p.filled;
      const name = POSITION_LABELS[p.position].toLowerCase();
      return n === 1 ? `a ${name}` : `${n} ${name}s`;
    });
  if (coverage.anySlots?.short) {
    const n = coverage.anySlots.need - coverage.anySlots.have;
    gaps.push(`${n} more player${n === 1 ? "" : "s"}`);
  }
  if (!gaps.length) gaps.push(...coverage.needs);
  return `Short ${gaps.join(" and ")}.`;
}

/**
 * "Later choices: Diego can cover middle." Spots only filled by someone's later choice (or someone who plays
 * anywhere): a warning, not a gap. Null when first choices cover everything, or a lineup already does.
 */
function laterChoiceLine(coverage: CoverageView): string | null {
  if (coverage.byLineup) return null;
  const covers = coverage.positions
    .filter((p) => !p.optional && p.filled > Math.min(p.have, p.need) && p.flex.length)
    .map((p) => {
      const names = p.flex.length < 2 ? p.flex.join("") : `${p.flex.slice(0, -1).join(", ")} or ${p.flex.at(-1)}`;
      return `${names} can cover ${POSITION_LABELS[p.position].toLowerCase()}`;
    });
  return covers.length ? `Later choices: ${covers.join("; ")}.` : null;
}

/**
 * Coverage as one row of chips under the count (complexity review 3.1), with what's short in words and, for a
 * short game, subs you've played with. The chips say it all, so they aren't a button.
 */
function CoverageSummary({ coverage, subs }: { coverage: CoverageView; subs: SubsProps | null }) {
  if (coverage.inCount === 0) {
    return <p className="px-2 pb-1 text-[13px] text-ink-2">No one’s in yet. Coverage shows once people answer.</p>;
  }
  const line = shortLine(coverage);
  const later = laterChoiceLine(coverage);
  const lineupCovers = coverage.byLineup && coverage.positions.some((p) => !p.optional && p.have < p.need);
  return (
    <div className="mx-2 mb-1 flex flex-col gap-2 py-1">
      <CoverageChips coverage={coverage} />
      {coverage.system === "typewriter" && <p className="text-[13px] text-muted">Middle typewriting</p>}
      {lineupCovers && <p className="text-[13px] text-ink-2">Your lineup has someone on every spot.</p>}
      {line && (
        <p className="rounded-xl border border-warn-line bg-warn-tint px-3 py-2 text-sm text-warn-ink">{line}</p>
      )}
      {later && <p className="text-[13px] text-ink-2">{later}</p>}
      {subs && (
        <Suspense fallback={null}>
          <SubsYouPlayedWith {...subs} />
        </Suspense>
      )}
    </div>
  );
}

/**
 * "Run it back" (ideation review M4): the same one-off game a week later, with the same people asked.
 * Open by default once the game is over.
 */
function RunItBack({ e, now, timeZone }: { e: EventDetail; now: Date; timeZone: string }) {
  const nextWeek = toIsoDate(parseIsoDate(e.localDate) + 7 * 86_400_000);
  const today = localDate(now, timeZone);
  const over = Date.parse(e.endsAt ?? e.startsAt) < now.getTime();
  return (
    <Card id="run-it-back" aria-labelledby="run-it-back-title" className="py-1">
      <details open={over}>
        <summary className="flex min-h-12 cursor-pointer items-center justify-between gap-2">
          <h2 id="run-it-back-title" className="font-display text-lg font-bold">
            Run it back
          </h2>
          <span className="text-sm text-ink-2">Same game, same people</span>
        </summary>
        <ActionForm action={repeatEventAction} className="pb-4">
          <input type="hidden" name="eventId" value={e.id} />
          <p className="text-sm text-ink-2">
            A copy with the same time, place, format, capacity and chat link. Costs come along as drafts.
          </p>
          <Field label="Date">
            <input
              name="date"
              type="date"
              required
              min={today}
              defaultValue={nextWeek < today ? today : nextWeek}
              className={inputClass}
            />
          </Field>
          <Field label="Ask again">
            <select name="invite" defaultValue="in" className={selectClass}>
              <option value="in">Who was in ({e.counts.in})</option>
              <option value="answered">Everyone who answered</option>
              <option value="none">Nobody yet</option>
            </select>
          </Field>
          <SubmitButton>Run it back</SubmitButton>
        </ActionForm>
      </details>
    </Card>
  );
}
