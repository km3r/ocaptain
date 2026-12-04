"use client";
/**
 * The Home crew switcher (ADR 0012): picking a crew switches to it. Without
 * JavaScript a Switch button submits the choice instead.
 */
import { switchCrewAction } from "@/app/actions";

export function CrewSwitcher({ current, crews }: { current: string; crews: { crewId: string; label: string }[] }) {
  return (
    <form action={switchCrewAction} className="flex min-w-0 flex-1 items-center gap-1">
      <label className="sr-only" htmlFor="crew">
        Crew
      </label>
      <select
        id="crew"
        name="crewId"
        defaultValue={current}
        onChange={(e) => e.currentTarget.form?.requestSubmit()}
        className="min-h-11 max-w-full min-w-0 truncate rounded-lg bg-transparent text-sm font-semibold text-ink-2"
      >
        {crews.map((m) => (
          <option key={m.crewId} value={m.crewId}>
            {m.label}
          </option>
        ))}
      </select>
      <noscript>
        <button className="inline-flex min-h-11 items-center px-2 text-[15px] font-semibold text-ink-2 underline underline-offset-4">
          Switch
        </button>
      </noscript>
    </form>
  );
}
