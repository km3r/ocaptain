/**
 * "More options" of the new-event and edit-event forms (complexity review
 * 2.1): everything a game can do without. Collapsed; when closed it says
 * what's set inside. The always-visible fields are in EventFormatFields.tsx.
 */
import type { EventDetail } from "@/core/commands";
import { localDate, localTime } from "@/domain/time";
import { EmojiField } from "./LookFields";
import { MoreOptions } from "./MoreOptions";
import { DEFAULT_LENGTH_MINUTES } from "./options-summary";
import { Field, inputClass } from "./ui";

export function EventFields({ e, timeZone }: { e?: EventDetail; timeZone: string }) {
  const deadline = e?.rsvpDeadline ? new Date(e.rsvpDeadline) : null;
  const duration = e?.endsAt
    ? Math.round((Date.parse(e.endsAt) - Date.parse(e.startsAt)) / 60_000)
    : DEFAULT_LENGTH_MINUTES;
  return (
    <MoreOptions>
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
      <div className="grid grid-cols-2 gap-3">
        <Field label="Court">
          <input name="court" defaultValue={e?.court ?? ""} placeholder="Court 2" className={inputClass} />
        </Field>
        <Field label="Opponent">
          <input name="opponent" defaultValue={e?.opponent ?? ""} className={inputClass} />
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
      <div className="grid grid-cols-2 gap-3">
        <Field label="RSVPs close" hint="Players can’t change after.">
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
      <Field label="Notes">
        <textarea name="notes" rows={3} defaultValue={e?.notes ?? ""} className={`${inputClass} py-2`} />
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Chat link" hint="Instead of the series’ one.">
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
        <Field label="Photo album link" hint="For the recap.">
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
      <EmojiField
        name="coverEmoji"
        label="Cover"
        hint="Shows on its links. Empty = the series’ or crew’s."
        defaultValue={e?.coverOverride ?? null}
        placeholder={e && !e.coverOverride ? e.cover : "🏐"}
      />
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
            {e?.hideFromCrewLink.bySeries ? "Its series is already kept off it." : "Its own link still works."}
          </span>
        </span>
      </label>
    </MoreOptions>
  );
}
