import { applyLineupTemplateAction } from "@/app/actions";
import type { LineupTemplateView } from "@/core/commands";
import { btn } from "./ui";

/** "From a template": one button per series lineup template; each makes a new option for this event. */
export function TemplatePicker({
  eventId,
  seriesName,
  templates,
}: {
  eventId: string;
  seriesName: string;
  templates: LineupTemplateView[];
}) {
  if (!templates.length) return null;
  return (
    <div className="flex flex-col gap-2">
      <p className="text-sm text-ink-2">From a {seriesName} template:</p>
      <div className="flex flex-wrap gap-2">
        {templates.map((t) => (
          <form key={t.id} action={applyLineupTemplateAction}>
            <input type="hidden" name="eventId" value={eventId} />
            <input type="hidden" name="templateId" value={t.id} />
            <button className={btn.secondary}>
              {t.name}
              <span className="ml-1.5 text-[13px] font-normal text-muted">{t.filled} placed</span>
            </button>
          </form>
        ))}
      </div>
    </div>
  );
}
