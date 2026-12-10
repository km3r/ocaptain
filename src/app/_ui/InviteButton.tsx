"use client";
/** Invite someone from a suggestion (invite_player, ADR 0017). They answer at their My games. */
import { useActionState } from "react";
import { invitePlayerAction } from "@/app/actions";
import { SubmitButton } from "./forms";
import { btn } from "./ui";

/** `id` lets a "who are they on your list" picker elsewhere on the card join this form (its `form` attribute). */
export function InviteButton({
  id,
  profileId,
  eventId,
  label,
}: {
  id?: string;
  profileId: string;
  eventId?: string;
  label: string;
}) {
  const [state, action] = useActionState(invitePlayerAction, null);
  return (
    <form id={id} action={action} className="flex max-w-40 shrink-0 flex-col items-end gap-1">
      <input type="hidden" name="profileId" value={profileId} />
      {eventId && <input type="hidden" name="eventId" value={eventId} />}
      <SubmitButton className={btn.primary} pendingLabel="Inviting…">
        {label}
      </SubmitButton>
      {state?.error && (
        <p role="alert" className="text-right text-[13px] text-warn-ink">
          {state.error}
        </p>
      )}
    </form>
  );
}
