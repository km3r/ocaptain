/** Fields shared by the new-event and edit-event forms. */
import type { EventDetail, VenueView } from "@/core/commands";
import { localDate, localTime } from "@/domain/time";
import { EmojiField } from "./LookFields";
import { Field, inputClass, selectClass } from "./ui";

export function EventFields({ venues, e, timeZone }: { venues: VenueView[]; e?: EventDetail; timeZone: string }) {
  const deadline = e?.rsvpDeadline ? new Date(e.rsvpDeadline) : null;
  const duration = e?.endsAt ? Math.round((Date.parse(e.endsAt) - Date.parse(e.startsAt)) / 60_000) : 120;
  return (
    <>
      <EmojiField
        name="coverEmoji"
        label="Cover"
        hint="Shows on links, link previews and the event card. Empty = the series' cover, or the crew emoji."
        defaultValue={e?.coverOverride ?? null}
        placeholder={e && !e.coverOverride ? e.cover : "🏐"}
      />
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
      <div className="grid grid-cols-2 gap-3">
        <Field label="Photo album link" hint="Shared photos, for the recap. Overrides the series one.">
          <input
            name="albumUrl"
            type="url"
            defaultValue={e?.albumOverride.url ?? ""}
            placeholder="https://"
            className={inputClass}
          />
        </Field>
        <Field label="Album name">
          <input
            name="albumLabel"
            defaultValue={e?.albumOverride.label ?? ""}
            placeholder="Photos"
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
      <fieldset className="flex flex-col gap-3">
        <legend className="mb-1 text-sm font-semibold">RSVPs</legend>
        <Field
          label="Who answers RSVPs"
          hint="Players answer on their player link or a shared RSVP link; organizers can always set anyone."
        >
          <select name="rsvpMode" defaultValue={e?.rsvpModeOverride ?? ""} className={selectClass}>
            <option value="">
              Same as the series or crew{e ? ` (${e.rsvpMode === "players" ? "players" : "organizers"})` : ""}
            </option>
            <option value="organizer">Organizers record RSVPs</option>
            <option value="players">Players answer (own link or shared link)</option>
          </select>
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="RSVPs close" hint="Players can't change after.">
            <input
              name="rsvpDeadlineDate"
              type="date"
              defaultValue={deadline ? localDate(deadline, timeZone) : ""}
              className={inputClass}
            />
          </Field>
          <Field label="At">
            <input
              name="rsvpDeadlineTime"
              type="time"
              defaultValue={deadline ? localTime(deadline, timeZone) : "18:00"}
              className={inputClass}
            />
          </Field>
        </div>
        <label className="flex min-h-11 items-start gap-2 text-sm">
          <input type="hidden" name="hideFromCrewLinkShown" value="1" />
          <input
            type="checkbox"
            name="hideFromCrewLink"
            defaultChecked={e?.hideFromCrewLink.own ?? false}
            className="mt-0.5 h-5 w-5 shrink-0 accent-accent"
          />
          <span>
            Keep off the crew link
            <span className="block text-muted">
              {e?.hideFromCrewLink.bySeries
                ? "Its series is already kept off the crew’s RSVP link."
                : "It won’t show on the crew’s RSVP link. Its own link and player links still work."}
            </span>
          </span>
        </label>
      </fieldset>
      <Field label="Notes">
        <textarea name="notes" rows={3} defaultValue={e?.notes ?? ""} className={`${inputClass} py-2`} />
      </Field>
    </>
  );
}
