"use client";
/** Preview → confirm for cancelling (DESIGN §11.4), the same flow an agent goes through. */
import { useActionState } from "react";
import { cancelEventAction } from "@/app/actions";
import { Message, SubmitButton } from "./forms";
import { btn, Field, inputClass } from "./ui";

export function CancelEvent({ eventId }: { eventId: string }) {
  const [state, action] = useActionState(cancelEventAction, null);
  return (
    <form action={action} className="flex flex-col gap-3">
      <input type="hidden" name="eventId" value={eventId} />
      {state?.preview ? (
        <>
          <input type="hidden" name="confirmToken" value={state.preview.token} />
          {Object.entries(state.preview.echo).map(([k, v]) => (
            <input key={k} type="hidden" name={k} value={v} />
          ))}
          <div role="alert" className="rounded-xl border border-warn bg-warn-tint p-3 text-sm text-warn-ink">
            <p className="font-semibold">{state.preview.summary}</p>
            {state.preview.lines?.map((l) => (
              <p key={l}>{l}</p>
            ))}
            <p className="mt-1">ocaptain won&apos;t message anyone. Copy an update for the chat after.</p>
          </div>
          <SubmitButton className={btn.warn} pendingLabel="Cancelling…">
            Yes, cancel event
          </SubmitButton>
        </>
      ) : (
        <>
          <Field label="Reason (optional)">
            <input name="reason" className={inputClass} placeholder="Gym closed" />
          </Field>
          <SubmitButton className={btn.warn} pendingLabel="Checking…">
            Cancel event…
          </SubmitButton>
        </>
      )}
      <Message state={state} />
    </form>
  );
}
