"use client";
/**
 * The names on a shared RSVP link, as buttons. People who answered lately come
 * first, under their own heading (ideation review Q9). With a long list (a big
 * crew on a pickup link) a filter box narrows them as you type (UX review 2026-12-05 #24).
 */
import { useState } from "react";
import { SubmitButton } from "@/app/_ui/forms";
import { inputClass } from "@/app/_ui/ui";

const FILTER_FROM = 16;

type Person = { id: string; name: string; recent: boolean };

export function NameButtons({ people }: { people: Person[] }) {
  const [q, setQ] = useState("");
  const needle = q.trim().toLocaleLowerCase();
  const shown = needle ? people.filter((p) => p.name.toLocaleLowerCase().includes(needle)) : people;
  const recent = shown.filter((p) => p.recent);
  const rest = shown.filter((p) => !p.recent);
  // Headings only when they tell groups apart.
  const grouped = !needle && recent.length > 0 && rest.length > 0;
  return (
    <div className="flex flex-col gap-2">
      {people.length >= FILTER_FROM && (
        <input
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Find your name"
          aria-label="Find your name"
          className={inputClass}
        />
      )}
      {grouped ? (
        <>
          <Group title="Answered lately" people={recent} />
          <Group title="Everyone else" people={rest} />
        </>
      ) : (
        <Group people={shown} />
      )}
      {needle && shown.length === 0 && <p className="text-sm text-muted">No one by that name. Add yours below.</p>}
    </div>
  );
}

function Group({ title, people }: { title?: string; people: Person[] }) {
  return (
    <div className="flex flex-col gap-1.5">
      {title && <span className="text-xs font-semibold tracking-wide text-muted uppercase">{title}</span>}
      <div className="flex flex-wrap gap-2">
        {people.map((p) => (
          <SubmitButton
            key={p.id}
            name="personId"
            value={p.id}
            pendingLabel={p.name}
            className="min-h-11 rounded-xl border-2 border-line-strong bg-surface px-3.5 text-[15px] font-semibold hover:border-ink disabled:opacity-60"
          >
            {p.name}
          </SubmitButton>
        ))}
      </div>
    </div>
  );
}
