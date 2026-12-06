"use client";
/**
 * "I sent it" on an owed share (ideation review M7): tells the collector to check and mark it paid. It's a
 * claim, never a payment; "Take back" undoes it while it's unpaid.
 */
import { useActionState } from "react";
import { Message, SubmitButton } from "./forms";
import type { RsvpBinding } from "./PlayerRsvp";
import { btn } from "./ui";

export function ClaimButton({ claim, chargeId, claimed }: { claim: RsvpBinding; chargeId: string; claimed: boolean }) {
  const [state, action] = useActionState(claim.action, null);
  return (
    <form action={action} className="mt-1 flex flex-col gap-1">
      {Object.entries(claim.hidden).map(([k, v]) => (
        <input key={k} type="hidden" name={k} value={v} />
      ))}
      <input type="hidden" name="chargeId" value={chargeId} />
      <input type="hidden" name="claimed" value={claimed ? "false" : "true"} />
      <SubmitButton className={claimed ? btn.quiet : btn.secondary} pendingLabel="…">
        {claimed ? "Take back “I sent it”" : "I sent it"}
      </SubmitButton>
      <Message state={state} />
    </form>
  );
}
