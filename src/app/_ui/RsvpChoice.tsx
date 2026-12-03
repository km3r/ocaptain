"use client";
/**
 * Two taps, no cycling (DESIGN §4.2): tap the status to open In / Maybe /
 * Out / ?, tap a choice to save. Each choice is a real submit button, so it
 * works without JS and for an agent driving the browser.
 */
import { useActionState, useOptimistic, useRef, startTransition } from "react";
import { setRsvpAction } from "@/app/actions";
import type { RsvpStatus } from "@/domain/types";
import { cx } from "./ui";

const CHOICES: { status: RsvpStatus; label: string }[] = [
  { status: "in", label: "In" },
  { status: "maybe", label: "Maybe" },
  { status: "out", label: "Out" },
  { status: "invited", label: "?" },
];

export const STATUS_LABEL: Record<RsvpStatus, string> = {
  in: "In",
  maybe: "Maybe",
  out: "Out",
  invited: "Not answered",
  waitlist: "Waitlist",
};

export const statusStyle = (s: RsvpStatus) =>
  ({
    in: "bg-accent text-white border-accent",
    maybe: "bg-accent-tint text-accent-ink border-accent-tint",
    out: "bg-surface text-ink-2 border-line-strong line-through decoration-1",
    invited: "bg-surface text-warn-ink border-warn border-dashed",
    waitlist: "bg-surface text-ink-2 border-line-strong",
  })[s];

export function RsvpChoice({
  eventId,
  personId,
  name,
  status,
}: {
  eventId: string;
  personId: string;
  name: string;
  status: RsvpStatus;
}) {
  const [state, action] = useActionState(setRsvpAction, null);
  const [shown, setShown] = useOptimistic(status);
  const details = useRef<HTMLDetailsElement>(null);
  return (
    <div className="flex flex-col items-end gap-1">
      <details ref={details} className="group relative">
        <summary
          aria-label={`${name}: ${STATUS_LABEL[shown]}. Change`}
          className={cx(
            "flex min-h-11 min-w-20 cursor-pointer list-none items-center justify-center rounded-full border px-3 text-sm font-semibold [&::-webkit-details-marker]:hidden",
            statusStyle(shown),
          )}
        >
          {STATUS_LABEL[shown]}
        </summary>
        <form
          action={(fd) => {
            startTransition(() => setShown(fd.get("status") as RsvpStatus));
            if (details.current) details.current.open = false;
            return action(fd);
          }}
          role="group"
          aria-label={`Set ${name}'s RSVP`}
          className="absolute top-12 right-0 z-20 flex gap-1 rounded-full border border-line bg-surface p-1 shadow-lg"
        >
          <input type="hidden" name="eventId" value={eventId} />
          <input type="hidden" name="personId" value={personId} />
          {CHOICES.map((c) => (
            <button
              key={c.status}
              type="submit"
              name="status"
              value={c.status}
              aria-pressed={shown === c.status}
              aria-label={c.status === "invited" ? "Not answered" : c.label}
              className={cx(
                "min-h-11 min-w-12 rounded-full px-3 text-sm font-semibold",
                shown === c.status ? "bg-ink text-white" : "hover:bg-ground",
              )}
            >
              {c.label}
            </button>
          ))}
        </form>
      </details>
      {state?.error && (
        <p role="alert" className="text-xs font-medium text-warn-ink">
          {state.error}
        </p>
      )}
    </div>
  );
}
