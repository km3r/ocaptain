"use client";
/**
 * Format and single-middle house rule for the event forms. Series events
 * follow the series' rule; a one-off event carries its own (DESIGN §5.1), so
 * the checkbox shows only for a one-off in a format that supports it.
 */
import { useState } from "react";
import type { EventSummary } from "@/core/commands";
import { FORMAT_IDS, FORMATS, getFormat, supportsSystem, type FormatId } from "@/domain/formats";
import { Field, inputClass, kindLabel, selectClass } from "./ui";

const typewriterOk = (f: string) =>
  (FORMAT_IDS as readonly string[]).includes(f) && supportsSystem(getFormat(f as FormatId), "typewriter");

function TypewriterBox({ defaultChecked }: { defaultChecked: boolean }) {
  return (
    <label className="flex min-h-11 items-center gap-2 text-sm">
      <input type="hidden" name="allowTypewriterShown" value="1" />
      <input type="checkbox" name="allowTypewriter" defaultChecked={defaultChecked} className="h-5 w-5 accent-accent" />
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

/** New event: series, then (children, e.g. title), then kind, format and the one-off house rule. */
export function NewEventFormatFields({
  series,
  kinds,
  preselect,
}: {
  series: { id: string; name: string }[];
  kinds: readonly EventSummary["kind"][];
  preselect: string;
}) {
  const [seriesId, setSeriesId] = useState(preselect);
  const [format, setFormat] = useState("");
  const oneOff = seriesId === "";
  return (
    <>
      <Field label="Series" hint="Events in a series inherit its format, venue, chat link, roster and house rules.">
        <select name="seriesId" value={seriesId} onChange={(e) => setSeriesId(e.target.value)} className={selectClass}>
          <option value="">None (one-off)</option>
          {series.map((x) => (
            <option key={x.id} value={x.id}>
              {x.name}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Title" hint={oneOff ? undefined : "Defaults to the series name."}>
        <input name="title" required={oneOff} placeholder="Saturday pickup" className={inputClass} />
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Kind">
          <select name="kind" defaultValue="" required={oneOff} className={selectClass}>
            <option value="">{oneOff ? "Pick one" : "From series"}</option>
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
            required={oneOff}
            onChange={(e) => setFormat(e.target.value)}
            className={selectClass}
          >
            <option value="">{oneOff ? "Pick one" : "From series"}</option>
            <FormatOptions />
          </select>
        </Field>
      </div>
      {oneOff && typewriterOk(format) && <TypewriterBox defaultChecked={false} />}
    </>
  );
}

/** Edit event: format (locked once there are lineups) and, for a one-off, its house rule. */
export function EditEventFormatFields({
  format: initial,
  allowTypewriter,
  inSeries,
  lineupCount,
}: {
  format: FormatId;
  allowTypewriter: boolean;
  inSeries: boolean;
  lineupCount: number;
}) {
  const [format, setFormat] = useState<string>(initial);
  const locked = lineupCount > 0;
  return (
    <>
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
      {!inSeries && typewriterOk(format) && <TypewriterBox defaultChecked={allowTypewriter} />}
    </>
  );
}
