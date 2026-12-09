"use client";
/**
 * The always-visible fields of the event forms (complexity review 2.1):
 * series, title, kind, format and its house rule, date, time and venue.
 * Everything else sits in "More options" (EventFields.tsx).
 *
 * Picking a series fills in its kind, format and venue; they're plain values
 * the event keeps (create_event copies them from the series anyway), so the
 * prefilled ones change nothing. A one-off starts as Pickup with no format:
 * format is always asked, since captains fill positions even at pickup.
 * The single-middle house rule sits under Format whenever the format has it
 * (DESIGN §5.1): a series event starts from its series' rule, and the
 * command stores a value equal to the series' as "follow the series".
 */
import { useState } from "react";
import type { EventSummary } from "@/core/commands";
import { FORMAT_IDS, FORMATS, getFormat, supportsSystem, type FormatId } from "@/domain/formats";
import { Field, inputClass, kindLabel, selectClass } from "./ui";
import { VenueField, type VenueOption } from "./VenueField";

type Kind = EventSummary["kind"];

const typewriterOk = (f: string) =>
  (FORMAT_IDS as readonly string[]).includes(f) && supportsSystem(getFormat(f as FormatId), "typewriter");

/** Under Format: the single-middle house rule, for formats that have it. Controlled on the new-event form. */
function TypewriterBox(
  props: { defaultChecked: boolean } | { checked: boolean; onChange: (checked: boolean) => void },
) {
  return (
    <label className="-mt-1 flex min-h-11 items-center gap-2 text-sm">
      <input type="hidden" name="allowTypewriterShown" value="1" />
      <input
        type="checkbox"
        name="allowTypewriter"
        {...("checked" in props
          ? { checked: props.checked, onChange: (e) => props.onChange(e.target.checked) }
          : { defaultChecked: props.defaultChecked })}
        className="h-5 w-5 accent-accent"
      />
      Allow a single middle (typewriter) in lineups
    </label>
  );
}

function FormatOptions() {
  return FORMAT_IDS.map((f) => (
    <option key={f} value={f}>
      {FORMATS[f].label}
    </option>
  ));
}

function DateTime({ date, time }: { date?: string; time?: string }) {
  return (
    <div className="grid grid-cols-2 gap-3">
      <Field label="Date">
        <input name="date" type="date" required defaultValue={date} className={inputClass} />
      </Field>
      <Field label="Start time">
        <input name="time" type="time" required defaultValue={time ?? "19:00"} className={inputClass} />
      </Field>
    </div>
  );
}

export interface SeriesChoice {
  id: string;
  name: string;
  kind: Kind;
  format: string;
  venueId: string | null;
  allowTypewriter: boolean;
}

/** What a one-off starts as. */
const ONE_OFF = { kind: "pickup" as Kind, format: "" };

/** New event: series (or one-off), title, kind, format, house rule, date, time, venue. */
export function NewEventFields({
  series,
  kinds,
  venues,
  preselect,
}: {
  series: SeriesChoice[];
  kinds: readonly Kind[];
  venues: readonly VenueOption[];
  preselect: string;
}) {
  const first = series.find((x) => x.id === preselect);
  const [seriesId, setSeriesId] = useState(first?.id ?? "");
  const [kind, setKind] = useState<Kind>(first?.kind ?? ONE_OFF.kind);
  const [format, setFormat] = useState(first?.format ?? ONE_OFF.format);
  const [venue, setVenue] = useState(first?.venueId ?? "");
  const [single, setSingle] = useState(first?.allowTypewriter ?? false);
  const picked = series.find((x) => x.id === seriesId);

  // In the change handler, not an effect: a restored draft sets the series first and its own kind,
  // format and venue after, and those must win.
  const pickSeries = (id: string) => {
    const s = series.find((x) => x.id === id);
    setSeriesId(s?.id ?? "");
    setKind(s?.kind ?? ONE_OFF.kind);
    setFormat(s?.format ?? ONE_OFF.format);
    if (s?.venueId) setVenue(s.venueId);
    setSingle(s?.allowTypewriter ?? false);
  };

  return (
    <>
      <Field label="Series" hint="Fills in its kind, format and venue.">
        <select name="seriesId" value={seriesId} onChange={(e) => pickSeries(e.target.value)} className={selectClass}>
          <option value="">None (one-off)</option>
          {series.map((x) => (
            <option key={x.id} value={x.id}>
              {x.name}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Title">
        <input name="title" required={!picked} placeholder={picked?.name ?? "Saturday pickup"} className={inputClass} />
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Kind">
          <select name="kind" value={kind} onChange={(e) => setKind(e.target.value as Kind)} className={selectClass}>
            {kinds.map((k) => (
              <option key={k} value={k}>
                {kindLabel(k)}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Format">
          <select
            name="format"
            value={format}
            required
            onChange={(e) => setFormat(e.target.value)}
            className={selectClass}
          >
            <option value="" disabled>
              Pick one
            </option>
            <FormatOptions />
          </select>
        </Field>
      </div>
      {typewriterOk(format) && <TypewriterBox checked={single} onChange={setSingle} />}
      <DateTime />
      <VenueField venues={venues} value={venue} onChange={setVenue} />
    </>
  );
}

/** Edit event: title, format (locked once there are lineups) and a one-off's house rule, date, time, venue. */
export function EditEventFields({
  title,
  format: initial,
  allowTypewriter,
  lineupCount,
  date,
  time,
  venues,
  venue: initialVenue,
}: {
  title: string;
  format: FormatId;
  allowTypewriter: boolean;
  lineupCount: number;
  date: string;
  time: string;
  venues: readonly VenueOption[];
  venue: string;
}) {
  const [format, setFormat] = useState<string>(initial);
  const [venue, setVenue] = useState(initialVenue);
  const locked = lineupCount > 0;
  return (
    <>
      <Field label="Title">
        <input name="title" required defaultValue={title} className={inputClass} />
      </Field>
      <Field
        label="Format"
        hint={
          locked
            ? `Has ${lineupCount === 1 ? "a lineup" : `${lineupCount} lineups`}: delete ${lineupCount === 1 ? "it" : "them"} to change the format.`
            : undefined
        }
      >
        <select
          name="format"
          value={format}
          disabled={locked}
          onChange={(e) => setFormat(e.target.value)}
          className={selectClass}
        >
          <FormatOptions />
        </select>
      </Field>
      {typewriterOk(format) && <TypewriterBox defaultChecked={allowTypewriter} />}
      <DateTime date={date} time={time} />
      <VenueField venues={venues} value={venue} onChange={setVenue} />
    </>
  );
}

/** New series: kind, format and, under it, the single-middle rule its events follow. */
export function SeriesKindFormatFields({ kinds }: { kinds: readonly Kind[] }) {
  const [format, setFormat] = useState<string>("6s_5-1");
  return (
    <>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Kind">
          <select name="kind" defaultValue="league" className={selectClass}>
            {kinds.map((k) => (
              <option key={k} value={k}>
                {kindLabel(k)}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Format">
          <select name="format" value={format} onChange={(e) => setFormat(e.target.value)} className={selectClass}>
            <FormatOptions />
          </select>
        </Field>
      </div>
      {typewriterOk(format) && <TypewriterBox defaultChecked={false} />}
    </>
  );
}
