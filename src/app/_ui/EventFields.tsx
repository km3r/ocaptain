/** Fields shared by the new-event and edit-event forms. */
import type { EventDetail, VenueView } from "@/core/commands";
import { Field, inputClass, selectClass } from "./ui";

export function EventFields({ venues, e }: { venues: VenueView[]; e?: EventDetail }) {
  const duration = e?.endsAt ? Math.round((Date.parse(e.endsAt) - Date.parse(e.startsAt)) / 60_000) : 120;
  return (
    <>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Date">
          <input name="date" type="date" required defaultValue={e?.localDate} className={inputClass} />
        </Field>
        <Field label="Start time">
          <input name="time" type="time" required defaultValue={e?.localTime ?? "19:00"} className={inputClass} />
        </Field>
      </div>
      <Field label="Length (minutes)">
        <input
          name="durationMinutes"
          type="number"
          min={15}
          max={1440}
          step={15}
          defaultValue={duration}
          className={inputClass}
        />
      </Field>
      <Field label="Venue">
        <select name="venue" defaultValue={e?.venue?.id ?? ""} className={selectClass}>
          <option value="">{e ? "None" : "From series (or none)"}</option>
          {venues.map((v) => (
            <option key={v.id} value={v.id}>
              {v.name}
            </option>
          ))}
        </select>
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Court">
          <input name="court" defaultValue={e?.court ?? ""} placeholder="Court 2" className={inputClass} />
        </Field>
        <Field label="Opponent">
          <input name="opponent" defaultValue={e?.opponent ?? ""} className={inputClass} />
        </Field>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Chat link" hint="Overrides the series link.">
          <input
            name="chatUrl"
            type="url"
            defaultValue={e?.chatOverride.url ?? ""}
            placeholder="https://"
            className={inputClass}
          />
        </Field>
        <Field label="Chat name">
          <input
            name="chatLabel"
            defaultValue={e?.chatOverride.label ?? ""}
            placeholder="GroupMe"
            className={inputClass}
          />
        </Field>
      </div>
      <Field label="Capacity" hint="Leave empty for no limit.">
        <input
          name="capacity"
          type="number"
          min={1}
          max={500}
          defaultValue={e?.capacity ?? ""}
          className={inputClass}
        />
      </Field>
      <Field label="Notes">
        <textarea name="notes" rows={3} defaultValue={e?.notes ?? ""} className={`${inputClass} py-2`} />
      </Field>
    </>
  );
}
