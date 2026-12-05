import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { addRsvpsAction, newLineupAction } from "@/app/actions";
import { CrewScope } from "@/app/_ui/CrewScope";
import { UpdateText } from "@/app/_ui/CopyText";
import { whereLine } from "@/app/_ui/EventCard";
import { ActionForm, SubmitButton } from "@/app/_ui/forms";
import { RsvpChoice } from "@/app/_ui/RsvpChoice";
import { RsvpLinkCard } from "@/app/_ui/RsvpLinkCard";
import { STATUS_LABEL } from "@/app/_ui/status";
import {
  btn,
  Card,
  Chevron,
  Chip,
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
  getEvent,
  getRsvpLink,
  listPeople,
  type CoverageView,
  type EventDetail,
} from "@/core/commands";
import { FORMATS, POSITION_LABELS } from "@/domain/formats";
import { formatWhen } from "@/domain/time";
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
  const [e, update, quietUpdate, people, rsvpLink] = await Promise.all([
    read(ctx, getEvent, { eventId: id }),
    read(ctx, draftChatUpdate, { eventId: id }),
    read(ctx, draftChatUpdate, { eventId: id, nudge: false }),
    read(ctx, listPeople, {}),
    read(ctx, getRsvpLink, { eventId: id }),
  ]);
  const endTime = e.endsAt ? formatWhen(new Date(e.endsAt), crew.timezone).split(" · ")[1] : null;
  const listed = new Set(e.rsvps.map((r) => r.personId));
  const addable = people.filter((p) => !listed.has(p.id));

  return (
    <CrewScope session={session}>
      <PageHeader
        back={{ href: "/", label: "This week" }}
        eyebrow={
          <span className="flex items-center gap-2">
            <KindBadge kind={e.kind} />
            {e.series && e.series.name !== e.title && (
              <Link href={`/series/${e.series.id}`} className="underline-offset-4 hover:underline">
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

        {e.coverage && <CoverageCard coverage={e.coverage} format={FORMATS[e.format].label} />}

        <Card aria-labelledby="rsvps" className="flex flex-col gap-1 px-2 py-3">
          <div className="px-2">
            <SectionTitle id="rsvps" aside="Tap a status to change it">
              RSVPs
            </SectionTitle>
          </div>
          <RsvpSummary e={e} />
          {e.rsvps.length ? (
            <ul className="flex flex-col">
              {e.rsvps.map((r) => (
                <li key={r.personId} className="flex min-h-14 items-center gap-3 rounded-xl px-2 py-1.5">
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
                      {[r.positions.join(" / ") || "Any position", r.note, r.setBy === "player" ? "self" : null]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                  </span>
                  {e.status === "scheduled" ? (
                    <RsvpChoice eventId={e.id} personId={r.personId} name={r.name} status={r.status} note={r.note} />
                  ) : (
                    <span className="text-sm text-ink-2">{STATUS_LABEL[r.status]}</span>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <div className="px-2">
              <Empty>No one yet. Add people below, or share the RSVP link.</Empty>
            </div>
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
                    <li key={l.id}>
                      <Link
                        href={`/events/${e.id}/lineups/${l.id}`}
                        className="-mx-2 flex min-h-12 items-center justify-between gap-2 rounded-xl px-2 hover:bg-ground"
                      >
                        <span className="flex flex-col">
                          <span className="font-semibold">
                            {l.name}
                            {l.isPrimary && <span className="text-accent"> ★ primary</span>}
                          </span>
                          <span className="text-[13px] text-muted">
                            {l.system === "typewriter" ? "Single middle" : "Standard"}
                          </span>
                        </span>
                        <span className="flex items-center gap-2">
                          <Chip ok={flagged === 0}>{flagged === 0 ? "Checks OK" : `${flagged} to check`}</Chip>
                          <Chevron />
                        </span>
                      </Link>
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
                  {e.lineups.length ? "+ New option" : "Suggest a lineup"}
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
                        ? "Draft: nothing owed yet"
                        : c.unpaid.length
                          ? `${c.paidCount}/${c.shareCount} paid · owes: ${c.unpaid.map((u) => u.name).join(", ")}`
                          : `All ${c.shareCount} paid`}
                    </span>
                  </span>
                  <Chip ok={c.status === "final" && c.unpaid.length === 0}>
                    {c.status === "draft" ? "Draft" : c.unpaid.length ? `${c.unpaid.length} unpaid` : "Paid"}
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

        <Card aria-labelledby="update" className="flex flex-col gap-3">
          <SectionTitle id="update">Update for {e.chat?.label ?? "the chat"}</SectionTitle>
          <UpdateText
            withNames={update.text}
            withoutNames={quietUpdate.text}
            chat={update.chat}
            shareUrl={update.rsvpUrl}
          />
        </Card>

        {(e.status === "scheduled" || rsvpLink.url) && <RsvpLinkCard info={rsvpLink} />}
      </div>
    </CrewScope>
  );
}

function RsvpSummary({ e }: { e: EventDetail }) {
  const parts = [
    `${e.counts.in} in`,
    e.counts.maybe ? `${e.counts.maybe} maybe` : null,
    e.counts.out ? `${e.counts.out} out` : null,
    e.counts.invited ? `${e.counts.invited} not answered` : null,
  ].filter(Boolean);
  return <p className="px-2 pb-1 text-sm text-ink-2">{parts.join(" · ")}</p>;
}

function CoverageCard({ coverage, format }: { coverage: CoverageView; format: string }) {
  return (
    <Card aria-labelledby="cov" className="flex flex-col gap-3">
      <SectionTitle id="cov" aside={`${coverage.inCount} in · need ${coverage.onCourt}`}>
        Coverage · {format}
        {coverage.system === "typewriter" ? " · single middle" : ""}
      </SectionTitle>
      {coverage.positions.length > 0 ? (
        <ul className="flex flex-col gap-1.5">
          {coverage.positions.map((p) => (
            <li key={p.position} className="flex min-h-9 flex-wrap items-center gap-x-3 text-sm">
              <span className="w-28 flex-none font-semibold">{POSITION_LABELS[p.position]}</span>
              <span aria-hidden="true" className="flex flex-1 gap-1">
                {Array.from({ length: Math.max(p.need, p.have) }, (_, i) => (
                  <span
                    key={i}
                    className={`h-2.5 w-6 rounded-full ${i < p.have ? "bg-accent" : "border border-dashed border-warn"}`}
                  />
                ))}
              </span>
              {p.optional && p.have === 0 ? (
                <span className="text-muted">optional</span>
              ) : (
                <Chip ok={!p.short}>
                  {p.have}/{p.need}
                  {p.short ? " short" : ""}
                </Chip>
              )}
              {p.short && p.flex.length > 0 && (
                <span className="basis-full pl-31 text-[13px] text-ink-2">
                  {p.flex.join(", ")} can play {p.position}
                </span>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <Chip ok={!coverage.short}>
          {coverage.inCount}/{coverage.onCourt} players
        </Chip>
      )}
      {coverage.needs.length > 0 && (
        <p className="text-sm text-warn-ink">
          Need {coverage.needs.join(", ")}. Counts each player&apos;s first-choice position.
        </p>
      )}
    </Card>
  );
}
