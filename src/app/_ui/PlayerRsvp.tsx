"use client";
/**
 * In / Maybe / Can't for one event, on a player link or /me. Shows the pick at once
 * (optimistic) and settles on what the server saved. Works without JS too:
 * each choice is a plain submit button.
 */
import { startTransition, useActionState, useOptimistic } from "react";
import { Message } from "@/app/_ui/forms";
import { PushNudge, usePushAnswered } from "@/app/_ui/PushToggle";
import { cx, inputClass } from "@/app/_ui/ui";
import type { RsvpStatus } from "@/domain/types";
import type { FormState } from "@/lib/forms";

const CHOICES = [
  { value: "in", label: "In" },
  { value: "maybe", label: "Maybe" },
  { value: "out", label: "Can’t" },
] as const;

/** The server action that saves an answer, and the fields that say who's answering (a link token, or a person id). */
export interface RsvpBinding {
  action: (prev: FormState, fd: FormData) => Promise<FormState>;
  hidden: Record<string, string>;
}

export function PlayerRsvp({
  rsvp,
  eventId,
  title,
  status,
  note,
  waitlistPlace = null,
}: {
  rsvp: RsvpBinding;
  eventId: string;
  title: string;
  status: RsvpStatus | null;
  note: string | null;
  /** 1 = next in when a spot opens. */
  waitlistPlace?: number | null;
}) {
  const pushAnswered = usePushAnswered();
  // After an In or Maybe is saved, this card offers notifications (once per page; ADR 0016).
  const [state, action, pending] = useActionState(async (prev: FormState, fd: FormData) => {
    const r = await rsvp.action(prev, fd);
    if (r?.ok && fd.get("status") !== "out") pushAnswered?.(eventId);
    return r;
  }, null);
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
      {Object.entries(rsvp.hidden).map(([k, v]) => (
        <input key={k} type="hidden" name={k} value={v} />
      ))}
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
                "inline-flex h-12 items-center justify-center gap-1.5 rounded-2xl border-2 text-[15px] font-bold transition-colors disabled:opacity-60",
                on
                  ? c.value === "out"
                    ? "border-ink-2 bg-ink-2 text-white"
                    : "border-accent bg-accent text-white"
                  : "border-line-strong bg-surface text-ink hover:border-ink",
              )}
            >
              {on && (
                <svg
                  width="14"
                  height="14"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="3"
                  aria-hidden="true"
                >
                  <path d="M5 12l5 5 9-10" />
                </svg>
              )}
              {c.label}
            </button>
          );
        })}
      </div>
      {shown === "waitlist" && (
        <p className="text-sm font-semibold text-warn-ink">
          {status === "waitlist" && waitlistPlace
            ? `You’re #${waitlistPlace} on the waitlist.`
            : "You’re on the waitlist."}{" "}
          <span className="font-normal text-ink-2">You’ll move up by yourself if a spot opens.</span>
        </p>
      )}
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
      <PushNudge eventId={eventId} />
    </form>
  );
}
