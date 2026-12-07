"use client";
/**
 * The crew's people, with what each owes. Past ~15 people a filter box narrows
 * the list by name, nickname or position (UX review 2026-12-05 #28).
 */
import Link from "next/link";
import { useState } from "react";
import { Chevron, inputClass } from "@/app/_ui/ui";

export interface PersonRowView {
  id: string;
  name: string;
  nickname: string | null;
  positions: string[];
  isYou: boolean;
  owes: string | null;
}

const FILTER_FROM = 15;

export function PeopleList({ people }: { people: PersonRowView[] }) {
  const [q, setQ] = useState("");
  const needle = q.trim().toLocaleLowerCase();
  const shown = needle
    ? people.filter((p) =>
        [p.name, p.nickname ?? "", ...p.positions].some((x) => x.toLocaleLowerCase().includes(needle)),
      )
    : people;
  return (
    <>
      {people.length > FILTER_FROM && (
        <input
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Find someone (name or position)"
          aria-label="Find someone"
          className={`${inputClass} mb-2`}
        />
      )}
      <ul>
        {shown.map((p) => (
          <li key={p.id}>
            <Link
              href={`/people/${p.id}`}
              className="flex min-h-12 items-center gap-3 rounded-xl px-2 py-1.5 hover:bg-ground"
            >
              <span className="flex-1">
                <span className="font-semibold">{p.name}</span>
                {p.nickname && <span className="text-muted"> “{p.nickname}”</span>}
                {p.isYou && <span className="text-muted"> (you)</span>}
                <span className="block text-[13px] text-muted">{p.positions.join(" / ") || "Any position"}</span>
              </span>
              {p.owes && <span className="text-[13px] font-semibold text-warn-ink">owes {p.owes}</span>}
              <span className="text-muted">
                <Chevron />
              </span>
            </Link>
          </li>
        ))}
        {needle && shown.length === 0 && <li className="px-2 py-3 text-sm text-muted">No one matches “{q}”.</li>}
      </ul>
    </>
  );
}
