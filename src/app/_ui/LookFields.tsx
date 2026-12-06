"use client";
/**
 * Form fields for a crew's look (ADR 0014): an emoji (type one, or tap a
 * suggestion) and the decorative crew colour. Plain named inputs, so they
 * work without JS and the form's draft keeps them.
 */
import { useId, useRef } from "react";
import { CREW_COLORS, CREW_PALETTE, type CrewColor } from "@/domain/look";
import { cx, inputClass } from "./ui";

const SUGGESTIONS = ["🏐", "🦈", "🔥", "⚡", "☀️", "🌊", "❄️", "🏆", "🎉", "🍕", "🐙", "🦅"];

/** Sets an uncontrolled input's value the way typing would, so drafts and validation see it. */
function fill(input: HTMLInputElement | null, value: string) {
  if (!input) return;
  input.value = value;
  input.dispatchEvent(new Event("input", { bubbles: true }));
  input.focus();
}

export function EmojiField({
  name,
  label,
  hint,
  defaultValue,
  placeholder,
}: {
  name: string;
  label: string;
  hint: string;
  defaultValue: string | null;
  /** What shows when it's empty: the emoji it inherits. */
  placeholder: string;
}) {
  const id = useId();
  const ref = useRef<HTMLInputElement>(null);
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-semibold text-ink-2">
        {label}
      </label>
      <div className="flex items-center gap-2">
        <input
          ref={ref}
          id={id}
          name={name}
          defaultValue={defaultValue ?? ""}
          placeholder={placeholder}
          maxLength={40}
          autoComplete="off"
          aria-describedby={`${id}-hint`}
          className={cx(inputClass.replace("w-full", "w-20"), "text-center text-2xl")}
        />
        <button
          type="button"
          onClick={() => fill(ref.current, "")}
          className="inline-flex min-h-11 items-center px-2 text-sm text-ink-2 underline underline-offset-4"
        >
          Clear
        </button>
      </div>
      <div role="group" aria-label={`Suggestions for ${label.toLowerCase()}`} className="flex flex-wrap gap-1">
        {SUGGESTIONS.map((e) => (
          <button
            key={e}
            type="button"
            onClick={() => fill(ref.current, e)}
            className="inline-flex size-11 items-center justify-center rounded-xl text-[22px] hover:bg-line/60"
          >
            {e}
          </button>
        ))}
      </div>
      <span id={`${id}-hint`} className="text-xs text-muted">
        {hint}
      </span>
    </div>
  );
}

/** The crew colour as labelled swatches. Text names every choice; colour is never the only cue. */
export function CrewColorField({ defaultValue }: { defaultValue: CrewColor }) {
  const id = useId();
  return (
    <fieldset className="flex flex-col gap-1.5" aria-describedby={`${id}-hint`}>
      <legend className="pb-1.5 text-sm font-semibold text-ink-2">Crew colour</legend>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {CREW_COLORS.map((c) => (
          <label
            key={c}
            className="flex min-h-11 cursor-pointer items-center gap-2 rounded-xl border border-line-strong bg-surface px-3 text-[15px] font-semibold has-checked:border-2 has-checked:border-ink has-focus-visible:outline-2 has-focus-visible:outline-accent"
          >
            <input type="radio" name="color" value={c} defaultChecked={c === defaultValue} className="peer sr-only" />
            <span
              aria-hidden="true"
              className="size-6 shrink-0 rounded-md border border-black/10"
              style={{ background: CREW_PALETTE[c].tile }}
            />
            {CREW_PALETTE[c].label}
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="3"
              aria-hidden="true"
              className="ml-auto hidden peer-checked:block"
            >
              <path d="M5 12l5 5 9-10" />
            </svg>
          </label>
        ))}
      </div>
      <span id={`${id}-hint`} className="text-xs text-muted">
        For the header on player and RSVP links and link previews. It never marks status.
      </span>
    </fieldset>
  );
}
