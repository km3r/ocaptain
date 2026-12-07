import { EmojiField } from "@/app/_ui/LookFields";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { archiveSeriesAction, deleteLineupTemplateAction, setRosterAction, updateSeriesAction } from "@/app/actions";
import { CrewScope } from "@/app/_ui/CrewScope";
import { EventCard } from "@/app/_ui/EventCard";
import { ActionForm, CancelButton, SubmitButton } from "@/app/_ui/forms";
import { RsvpLinkCard } from "@/app/_ui/RsvpLinkCard";
import {
  btn,
  Card,
  Empty,
  Field,
  inputClass,
  kindLabel,
  PageHeader,
  SectionTitle,
  selectClass,
  Skeleton,
} from "@/app/_ui/ui";
import { getCrew, getRsvpLink, getSeries, listPeople } from "@/core/commands";
import { FORMATS, getFormat, supportsSystem, type FormatId } from "@/domain/formats";
import { read } from "@/lib/run";
import { requireCrewAt } from "@/lib/session";

export const metadata: Metadata = { title: "Series" };

export default function SeriesPage({ params }: PageProps<"/series/[id]">) {
  return (
    <Suspense fallback={<Skeleton rows={3} />}>
      <SeriesContent params={params} />
    </Suspense>
  );
}

async function SeriesContent({ params }: Pick<PageProps<"/series/[id]">, "params">) {
  const { id } = await params;
  const session = await requireCrewAt({ series: id });
  const { ctx } = session;
  const [x, people, crew, rsvpLink] = await Promise.all([
    read(ctx, getSeries, { seriesId: id }),
    read(ctx, listPeople, {}),
    read(ctx, getCrew, {}),
    read(ctx, getRsvpLink, { seriesId: id }),
  ]);
  const onRoster = new Set(x.roster.map((r) => r.id));
  const addable = people.filter((p) => !onRoster.has(p.id));
  const rules = [
    FORMATS[x.format as FormatId]?.label,
    x.venue?.name,
    x.allowTypewriter ? "single middle allowed" : null,
    x.coed ? `coed: ${x.coed.minOnCourt}+ ${x.coed.category} on court` : null,
    (x.rsvpMode ?? crew.rsvpMode) === "players" ? "players answer for themselves" : "organizers record RSVPs",
  ].filter(Boolean);
  const typewriter = supportsSystem(getFormat(x.format as FormatId), "typewriter");
  const stillScheduled = x.upcoming.filter((e) => e.status === "scheduled").length;

  return (
    <CrewScope session={session}>
      <PageHeader
        title={x.name}
        back={{ href: "/events", label: "Events" }}
        eyebrow={x.archived ? `${kindLabel(x.kind)} · Archived` : kindLabel(x.kind)}
        actions={
          <span className="flex gap-2">
            <Link href={`/series/${x.id}/money`} className={btn.secondary}>
              Money
            </Link>
            <Link href={`/events/new?series=${x.id}`} className={btn.secondary}>
              Add event
            </Link>
          </span>
        }
      />
      <div className="flex flex-col gap-4 px-4">
        {x.archived && (
          <p role="status" className="rounded-2xl border border-line-strong bg-ground px-4 py-3 text-sm text-ink-2">
            <span className="font-semibold text-ink">Archived.</span> It’s hidden from the series list and its RSVP link
            is off.
            {stillScheduled > 0 &&
              ` ${stillScheduled} upcoming ${stillScheduled === 1 ? "event is" : "events are"} still scheduled; cancel any that won’t happen.`}
          </p>
        )}
        <p className="px-1 text-sm text-ink-2">
          {rules.join(" · ")}
          {x.chat && (
            <>
              {" · "}
              <a href={x.chat.url} target="_blank" rel="noreferrer" className="underline underline-offset-4">
                {x.chat.label}
              </a>
            </>
          )}
        </p>

        <Card aria-labelledby="roster" className="flex flex-col gap-2">
          <SectionTitle
            id="roster"
            aside={`${x.regulars} regular${x.regulars === 1 ? "" : "s"} · ${x.subs} sub${x.subs === 1 ? "" : "s"}`}
          >
            Roster
          </SectionTitle>
          {x.roster.length ? (
            <ul className="flex flex-col">
              {x.roster.map((r) => (
                <li key={r.id} className="flex min-h-11 items-center gap-2 text-sm">
                  <Link href={`/people/${r.id}`} className="flex-1 font-semibold hover:text-accent">
                    {r.name}
                  </Link>
                  <span className="text-muted">{r.role === "sub" ? "Sub" : "Regular"}</span>
                  <ActionForm action={setRosterAction}>
                    <input type="hidden" name="seriesId" value={x.id} />
                    <input type="hidden" name="remove" value={r.id} />
                    <SubmitButton className={btn.quiet} pendingLabel="…">
                      Remove<span className="sr-only"> {r.name}</span>
                    </SubmitButton>
                  </ActionForm>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted">No one on the roster yet.</p>
          )}
          {addable.length > 0 && (
            <ActionForm action={setRosterAction} resetOnOk className="border-t border-line pt-3">
              <input type="hidden" name="seriesId" value={x.id} />
              <div className="grid grid-cols-[1fr_auto] items-end gap-2">
                <Field label="Add to roster">
                  <select name="add" defaultValue="" required className={selectClass}>
                    <option value="">Choose…</option>
                    {addable.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="As">
                  <select name="role" defaultValue="regular" className={selectClass}>
                    <option value="regular">Regular</option>
                    <option value="sub">Sub</option>
                  </select>
                </Field>
              </div>
              <SubmitButton className={btn.secondary}>Add</SubmitButton>
            </ActionForm>
          )}
        </Card>

        <RsvpLinkCard info={rsvpLink} />

        {x.lineupTemplates.length > 0 && (
          <Card aria-labelledby="templates" className="flex flex-col gap-2">
            <SectionTitle id="templates" aside="Apply from any week's lineups">
              Lineup templates
            </SectionTitle>
            <ul className="flex flex-col divide-y divide-line">
              {x.lineupTemplates.map((t) => (
                <li key={t.id} className="flex min-h-12 items-center justify-between gap-2 py-1.5">
                  <span>
                    <span className="font-semibold">{t.name}</span>
                    <span className="block text-[13px] text-muted">
                      {t.slots
                        .filter((sl) => sl.person)
                        .map((sl) => `${sl.label} ${sl.person?.name}`)
                        .join(" · ") || "Empty"}
                    </span>
                  </span>
                  <form action={deleteLineupTemplateAction}>
                    <input type="hidden" name="templateId" value={t.id} />
                    <button className={btn.quiet}>Delete</button>
                  </form>
                </li>
              ))}
            </ul>
          </Card>
        )}

        <details className="rounded-2xl border border-line bg-surface px-4 py-1">
          <summary className="flex min-h-12 cursor-pointer items-center font-semibold">Series settings</summary>
          <ActionForm action={updateSeriesAction} draft={`series:${x.id}`} className="pb-4">
            <input type="hidden" name="seriesId" value={x.id} />
            <input type="hidden" name="version" value={x.version} />
            <Field label="Name">
              <input name="name" required defaultValue={x.name} className={inputClass} />
            </Field>
            <EmojiField
              name="coverEmoji"
              label="Cover"
              hint="Every event in the series shows it, unless one sets its own. Empty = the crew emoji."
              defaultValue={x.coverEmoji}
              placeholder="🏐"
            />
            <div className="grid grid-cols-2 gap-3">
              <Field label="Chat link">
                <input
                  name="chatUrl"
                  type="url"
                  defaultValue={x.chat?.url ?? ""}
                  placeholder="https://"
                  className={inputClass}
                />
              </Field>
              <Field label="Chat name">
                <input
                  name="chatLabel"
                  defaultValue={x.chat?.label ?? ""}
                  placeholder="GroupMe"
                  className={inputClass}
                />
              </Field>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Photo album link" hint="Shared photos (Google Photos, iCloud), for recaps.">
                <input
                  name="albumUrl"
                  type="url"
                  defaultValue={x.album?.url ?? ""}
                  placeholder="https://"
                  className={inputClass}
                />
              </Field>
              <Field label="Album name">
                <input
                  name="albumLabel"
                  defaultValue={x.album?.label ?? ""}
                  placeholder="Photos"
                  className={inputClass}
                />
              </Field>
            </div>
            <Field label="Who answers RSVPs" hint="Events can override this.">
              <select name="rsvpMode" defaultValue={x.rsvpMode ?? ""} className={selectClass}>
                <option value="">Crew default ({crew.rsvpMode === "players" ? "players" : "organizers"})</option>
                <option value="organizer">Organizers record RSVPs</option>
                <option value="players">Players answer (own link or shared link)</option>
              </select>
            </Field>
            {typewriter && (
              <label className="flex min-h-11 items-center gap-2 text-sm">
                <input type="hidden" name="allowTypewriterShown" value="1" />
                <input
                  type="checkbox"
                  name="allowTypewriter"
                  defaultChecked={x.allowTypewriter}
                  className="h-5 w-5 accent-accent"
                />
                Allow a single middle (typewriter) in lineups
              </label>
            )}
            <label className="flex min-h-11 items-start gap-2 py-2 text-sm">
              <input type="hidden" name="hideFromCrewLinkShown" value="1" />
              <input
                type="checkbox"
                name="hideFromCrewLink"
                defaultChecked={x.hideFromCrewLink}
                className="mt-0.5 h-5 w-5 shrink-0 accent-accent"
              />
              <span>
                Keep off the crew link
                <span className="block text-muted">
                  Its games won’t show on the crew’s RSVP link. Its own link and player links still work.
                </span>
              </span>
            </label>
            <div className="flex gap-2 *:flex-1">
              <CancelButton />
              <SubmitButton className={btn.secondary}>Save series settings</SubmitButton>
            </div>
          </ActionForm>
        </details>

        <SectionTitle>Upcoming</SectionTitle>
        <div className="flex flex-col gap-3">
          {x.upcoming.length ? (
            x.upcoming.map((e) => <EventCard key={e.id} e={e} />)
          ) : (
            <Empty>No upcoming events.</Empty>
          )}
        </div>

        <ActionForm action={archiveSeriesAction} className="px-1">
          <input type="hidden" name="seriesId" value={x.id} />
          <input type="hidden" name="version" value={x.version} />
          <input type="hidden" name="archived" value={x.archived ? "false" : "true"} />
          <SubmitButton className={x.archived ? btn.secondary : btn.warn}>
            {x.archived ? "Restore series" : "Archive series"}
          </SubmitButton>
          <p className="text-xs text-muted">
            {x.archived
              ? "Restoring brings it back to the series list and turns its RSVP link back on."
              : "Archiving hides it from the series list and turns off its RSVP link. Events, RSVPs, lineups and money stay; upcoming events aren’t cancelled."}
          </p>
        </ActionForm>
      </div>
    </CrewScope>
  );
}
