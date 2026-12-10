"use client";
/**
 * A captain's invite at My games (ADR 0017): join, join and say in for the game, or not now. "Not now" is
 * the end of it; the captain only ever sees the invite lapse. Hiding the captain also stops suggestions
 * both ways, silently.
 */
import { useActionState } from "react";
import { answerInviteAction } from "@/app/actions";
import { Message, SubmitButton } from "@/app/_ui/forms";
import { btn } from "@/app/_ui/ui";
import type { MyInvite } from "@/core/community";

export function InviteCard({ invite }: { invite: MyInvite }) {
  const [state, action] = useActionState(answerInviteAction, null);
  if (state?.ok)
    return (
      <p role="status" className="rounded-2xl border border-line bg-surface p-4 text-sm text-ink-2">
        {state.ok}
      </p>
    );
  const by = invite.invitedBy ?? "A captain";
  return (
    <section
      aria-label={`Invite to ${invite.crew}`}
      className="flex flex-col gap-2.5 rounded-2xl border border-line-strong bg-surface p-4"
    >
      <p className="text-[15px] leading-snug">
        {by} invited you to <strong>{invite.crew}</strong>
        {invite.event ? " for a game." : "."}
      </p>
      {invite.asName && (
        <p className="text-[13px] text-ink-2">
          You’re already on their list as {invite.asName}. Joining links you to it, so your games there show here.
        </p>
      )}
      {invite.event && (
        <div className="flex flex-col gap-0.5 rounded-xl bg-ground px-3 py-2.5">
          <span className="text-[15px] font-semibold">{invite.event.title}</span>
          <span className="text-[13px] text-ink-2">
            {[invite.event.when, invite.event.where].filter(Boolean).join(" · ")}
          </span>
        </div>
      )}
      <form action={action} className="flex flex-col gap-2">
        <input type="hidden" name="inviteId" value={invite.id} />
        <div className="flex flex-wrap gap-2">
          {invite.event?.open ? (
            <>
              <SubmitButton
                name="answer"
                value="join_in"
                className={`${btn.primary} flex-1 px-3 whitespace-nowrap`}
                pendingLabel="Joining…"
              >
                Join · I’m in
              </SubmitButton>
              <SubmitButton
                name="answer"
                value="join"
                className={`${btn.secondary} flex-1 px-3 whitespace-nowrap`}
                pendingLabel="Joining…"
              >
                Join only
              </SubmitButton>
            </>
          ) : (
            <SubmitButton
              name="answer"
              value="join"
              className={`${btn.primary} flex-1 px-3 whitespace-nowrap`}
              pendingLabel="Joining…"
            >
              Join
            </SubmitButton>
          )}
          <SubmitButton name="answer" value="not_now" className={`${btn.quiet} whitespace-nowrap`} pendingLabel="…">
            Not now
          </SubmitButton>
        </div>
        {!invite.asName && (
          <p className="text-xs text-muted">
            Joining puts you on {invite.crew}’s list with your profile’s name and positions, and their games show here.
          </p>
        )}
        {invite.invitedBy && (
          <details className="text-[13px] text-ink-2">
            <summary className="flex min-h-11 cursor-pointer items-center">Don’t want invites from {by}?</summary>
            <SubmitButton name="answer" value="hide" className={btn.secondary} pendingLabel="…">
              Don’t suggest us to each other
            </SubmitButton>
          </details>
        )}
      </form>
      <Message state={state} />
    </section>
  );
}
