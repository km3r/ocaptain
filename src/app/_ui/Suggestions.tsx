/**
 * People you've played with, and from your other crews (ADR 0017, Part D): on People → Add, and as
 * "Subs you've played with" on a game that's short. Only the organizer sees it. Facts, never scores.
 */
import { copyPersonAction, hideSuggestionAction, revokePlayerInviteAction } from "@/app/actions";
import type { CrewCopySuggestion, InviteState, PlayedWithSuggestion } from "@/core/commands";
import { ActionForm, SubmitButton } from "./forms";
import { InviteButton } from "./InviteButton";
import { btn } from "./ui";

const day = (iso: string, timeZone: string) =>
  new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone }).format(new Date(iso));

/** Invited, waiting, or an invite button. */
function InviteControl({
  profileId,
  name,
  invite,
  eventId,
  timeZone,
  label,
}: {
  profileId: string;
  name: string;
  invite: InviteState | null;
  eventId?: string;
  timeZone: string;
  label: string;
}) {
  if (invite?.status === "invited")
    return (
      <form action={revokePlayerInviteAction} className="flex shrink-0 flex-col items-end gap-0.5">
        <input type="hidden" name="inviteId" value={invite.inviteId} />
        <span className="rounded-full bg-accent-tint px-2.5 py-1 text-[13px] font-semibold text-accent-ink">
          Invited · waiting
        </span>
        <button className={`${btn.quiet} min-h-9 text-[13px]`}>Take back</button>
      </form>
    );
  if (invite?.status === "wait")
    return (
      <span className="max-w-36 shrink-0 text-right text-[13px] text-muted">
        You can invite {name.split(/\s+/)[0]} again from {day(invite.againFrom, timeZone)}.
      </span>
    );
  return <InviteButton profileId={profileId} eventId={eventId} label={label} />;
}

export function PlayedWithList({
  people,
  timeZone,
  eventId,
  inviteLabel,
}: {
  people: PlayedWithSuggestion[];
  timeZone: string;
  eventId?: string;
  inviteLabel: string;
}) {
  return (
    <ul className="flex flex-col">
      {people.map((p) => (
        <li key={p.profileId} className="flex flex-col gap-1 border-t border-line py-3 first:border-t-0 first:pt-0">
          <div className="flex items-start gap-3">
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="text-[15px] font-semibold">
                {p.emoji ? `${p.emoji} ` : ""}
                {p.name}
              </span>
              <span className="text-[13px] text-ink-2">
                {[
                  p.positions.join(", ") || null,
                  p.openToSub ? `happy to sub${p.subNote ? `: “${p.subNote}”` : ""}` : null,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
              <span className="text-[13px] text-ink-2">{p.reason}</span>
            </div>
            <InviteControl
              profileId={p.profileId}
              name={p.name}
              invite={p.invite}
              eventId={eventId}
              timeZone={timeZone}
              label={inviteLabel}
            />
          </div>
          {!p.invite && (
            <form action={hideSuggestionAction}>
              <input type="hidden" name="profileId" value={p.profileId} />
              <button className={`${btn.quiet} min-h-9 px-0 text-[13px]`}>
                Don’t suggest {p.name.split(/\s+/)[0]}
              </button>
            </form>
          )}
        </li>
      ))}
    </ul>
  );
}

export function FromYourCrewsList({ people, timeZone }: { people: CrewCopySuggestion[]; timeZone: string }) {
  return (
    <ul className="flex flex-col">
      {people.map((p) => (
        <li key={p.personId} className="flex items-center gap-3 border-t border-line py-3 first:border-t-0 first:pt-0">
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="text-[15px] font-semibold">{p.name}</span>
            <span className="text-[13px] text-ink-2">
              {[p.positions.join(", ") || null, p.crew].filter(Boolean).join(" · ")}
            </span>
          </div>
          {p.profileId ? (
            // They have an account: an invite reaches their My games; a copy wouldn't.
            <InviteControl profileId={p.profileId} name={p.name} invite={p.invite} timeZone={timeZone} label="Invite" />
          ) : (
            <ActionForm action={copyPersonAction} className="shrink-0">
              <input type="hidden" name="copyFrom" value={p.personId} />
              <SubmitButton className={btn.secondary} pendingLabel="Adding…">
                Add
              </SubmitButton>
            </ActionForm>
          )}
        </li>
      ))}
    </ul>
  );
}
