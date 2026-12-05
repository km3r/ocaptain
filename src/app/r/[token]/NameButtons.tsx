"use client";
/**
 * The names on a shared RSVP link, as buttons. With a long list (a big crew on
 * a pickup link) a filter box narrows them as you type (UX review 2026-12-05 #24).
 */
import { useState } from "react";
import { SubmitButton } from "@/app/_ui/forms";
import { inputClass } from "@/app/_ui/ui";

const FILTER_FROM = 16;

export function NameButtons({ people }: { people: { id: string; name: string }[] }) {
  const [q, setQ] = useState("");
  const needle = q.trim().toLocaleLowerCase();
  const shown = needle ? people.filter((p) => p.name.toLocaleLowerCase().includes(needle)) : people;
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
      <div className="flex flex-wrap gap-2">
        {shown.map((p) => (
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
        {needle && shown.length === 0 && <p className="text-sm text-muted">No one by that name. Add yours below.</p>}
      </div>
    </div>
  );
}
