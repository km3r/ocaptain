"use client";
/**
 * Weeks with no game, picked with the phone's date picker instead of typed as
 * YYYY-MM-DD (UX review 2026-12-05 #25). Each pick becomes a removable chip.
 */
import { useState } from "react";
import { Field, inputClass } from "@/app/_ui/ui";

const label = (d: string) =>
  new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });

export function SkipDates() {
  const [dates, setDates] = useState<string[]>([]);
  const [pick, setPick] = useState("");
  const add = () => {
    if (pick && !dates.includes(pick)) setDates([...dates, pick].sort());
    setPick("");
  };
  return (
    <Field label="Skip dates" hint="Weeks with no game. Each skip pushes the season out a week.">
      <div className="flex flex-col gap-2">
        <div className="flex gap-2">
          <input
            type="date"
            value={pick}
            onChange={(e) => setPick(e.target.value)}
            aria-label="Date to skip"
            className={inputClass}
          />
          <button
            type="button"
            onClick={add}
            disabled={!pick}
            className="min-h-11 flex-none rounded-xl border border-line-strong bg-surface px-3 text-sm font-semibold disabled:opacity-50"
          >
            + Add skip
          </button>
        </div>
        {dates.length > 0 && (
          <ul className="flex flex-wrap gap-1.5">
            {dates.map((d) => (
              <li key={d}>
                <input type="hidden" name="skipDate" value={d} />
                <button
                  type="button"
                  onClick={() => setDates(dates.filter((x) => x !== d))}
                  aria-label={`Don't skip ${label(d)}`}
                  className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-line-strong bg-ground px-3 text-[13px] font-semibold"
                >
                  {label(d)} <span aria-hidden="true">×</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Field>
  );
}
