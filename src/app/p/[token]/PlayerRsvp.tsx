"use client";
/**
 * In / Maybe / Can't for one event on a player link. Shows the pick at once
 * (optimistic) and settles on what the server saved. Works without JS too:
 * each choice is a plain submit button.
 */
import { startTransition, useActionState, useOptimistic } from "react";
import { Message } from "@/app/_ui/forms";
import { cx, inputClass } from "@/app/_ui/ui";
import type { RsvpStatus } from "@/domain/types";
import { playerRsvpAction } from "../actions";

const CHOICES = [
  { value: "in", label: "In" },
  { value: "maybe", label: "Maybe" },
  { value: "out", label: "Can’t" },
] as const;

export function PlayerRsvp({
  token,
  eventId,
  title,
  status,
  note,
}: {
  token: string;
  eventId: string;
  title: string;
  status: RsvpStatus | null;
  note: string | null;
}) {
  const [state, action, pending] = useActionState(playerRsvpAction, null);
  const [shown, setShown] = useOptimistic(status);
  return (
    <form
      action={action}
      onSubmit={(e) => {
        e.preventDefault();
        const submitter = (e.nativeEvent as SubmitEvent).submitter;
        const fd = new FormData(e.currentTarget, submitter);
        startTransition(() => {
          setShown(fd.get("status") as RsvpStatus);
          action(fd);
        });
      }}
      className="flex flex-col gap-2"
    >
      <input type="hidden" name="token" value={token} />
      <input type="hidden" name="eventId" value={eventId} />
      <div role="group" aria-label={`Your RSVP for ${title}`} className="grid grid-cols-3 gap-1.5">
        {CHOICES.map((c) => {
          const on = shown === c.value || (c.value === "in" && shown === "waitlist");
          return (
            <button
              key={c.value}
              type="submit"
              name="status"
              value={c.value}
              aria-pressed={on}
              disabled={pending}
              className={cx(
                "h-11 rounded-xl border-2 text-[15px] font-bold transition-colors disabled:opacity-60",
                on
                  ? c.value === "out"
                    ? "border-ink-2 bg-ink-2 text-white"
                    : "border-accent bg-accent text-white"
                  : "border-line-strong bg-surface text-ink hover:border-ink",
              )}
            >
              {c.label}
            </button>
          );
        })}
      </div>
      {shown === "waitlist" && <p className="text-sm font-semibold text-warn-ink">You’re on the waitlist.</p>}
      <details className="text-sm" open={!!note}>
        <summary className="flex min-h-11 cursor-pointer items-center text-ink-2">
          {note ? "Your note" : "Add a note (late, leaving early…)"}
        </summary>
        <input
          name="note"
          defaultValue={note ?? ""}
          maxLength={200}
          placeholder="Saved with your answer"
          aria-label={`Note for ${title}`}
          className={inputClass}
        />
      </details>
      <Message state={state} />
    </form>
  );
}
