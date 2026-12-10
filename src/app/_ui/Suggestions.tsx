/**
 * People you've played with, and from your other crews (ADR 0017, Part D): on People → Add, and as
 * "Subs you've played with" on a game that's short. Only the organizer sees it. Facts, never scores.
 */
import { copyPersonAction, hideSuggestionAction, revokePlayerInviteAction } from "@/app/actions";
import type { CrewCopySuggestion, InviteState, OnList, PlayedWithSuggestion } from "@/core/commands";
import { ActionForm, SubmitButton } from "./forms";
import { InviteButton } from "./InviteButton";
import { btn, selectClass } from "./ui";

const day = (iso: string, timeZone: string) =>
  new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone }).format(new Date(iso));

/** Invited, waiting, or an invite button. */
function InviteControl({
  formId,
  profileId,
  name,
  invite,
  eventId,
  timeZone,
  label,
}: {
  formId?: string;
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
        {invite.asName && <span className="text-[13px] text-ink-2">as {invite.asName}</span>}
        <button className={`${btn.quiet} min-h-9 text-[13px]`}>Take back</button>
      </form>
    );
  if (invite?.status === "wait")
    return (
      <span className="max-w-36 shrink-0 text-right text-[13px] text-muted">
        You can invite {name.split(/\s+/)[0]} again from {day(invite.againFrom, timeZone)}.
      </span>
    );
  return <InviteButton id={formId} profileId={profileId} eventId={eventId} label={label} />;
}

/**
 * "Already on your list?": someone the captain added by hand who has an account elsewhere. Picking them
 * sends the invite with that person, so joining links the account to them (games and money kept) instead
 * of adding a second one. Open, with the guess picked, when the name matches; folded otherwise.
 */
function OnListPicker({
  formId,
  name,
  guess,
  unlinked,
}: {
  formId: string;
  name: string;
  guess: OnList | null;
  unlinked: readonly OnList[];
}) {
  if (!unlinked.length) return null;
  const first = name.split(/\s+/)[0];
  return (
    <details open={!!guess} className="text-[13px]">
      <summary className="flex min-h-9 cursor-pointer items-center text-ink-2">
        {guess ? `Already on your list as ${guess.name}?` : `Already on your list?`}
      </summary>
      <div className="flex flex-col gap-1 pt-1">
        <label className="flex flex-col gap-1">
          <span className="text-ink-2">
            If you added {first} yourself, pick them. When {first} joins, they’re linked: no second {first}, and their
            games and money stay.
          </span>
          <select name="personId" form={formId} defaultValue={guess?.personId ?? ""} className={selectClass}>
            <option value="">Not on my list: add them</option>
            {unlinked.map((p) => (
              <option key={p.personId} value={p.personId}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
      </div>
    </details>
  );
}

export function PlayedWithList({
  people,
  unlinked,
  timeZone,
  eventId,
  inviteLabel,
}: {
  people: PlayedWithSuggestion[];
  /** This crew's people without an account, for "Already on your list?". */
  unlinked: readonly OnList[];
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
              formId={`invite-pw-${p.profileId}`}
              profileId={p.profileId}
              name={p.name}
              invite={p.invite}
              eventId={eventId}
              timeZone={timeZone}
              label={inviteLabel}
            />
          </div>
          {!p.invite && (
            <OnListPicker formId={`invite-pw-${p.profileId}`} name={p.name} guess={p.onList} unlinked={unlinked} />
          )}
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

export function FromYourCrewsList({
  people,
  unlinked,
  timeZone,
}: {
  people: CrewCopySuggestion[];
  unlinked: readonly OnList[];
  timeZone: string;
}) {
  return (
    <ul className="flex flex-col">
      {people.map((p) => (
        <li key={p.personId} className="flex flex-col gap-1 border-t border-line py-3 first:border-t-0 first:pt-0">
          <div className="flex items-center gap-3">
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="text-[15px] font-semibold">{p.name}</span>
              <span className="text-[13px] text-ink-2">
                {[p.positions.join(", ") || null, p.crew].filter(Boolean).join(" · ")}
              </span>
            </div>
            {p.profileId ? (
              // They have an account: an invite reaches their My games; a copy wouldn't.
              <InviteControl
                formId={`invite-oc-${p.personId}`}
                profileId={p.profileId}
                name={p.name}
                invite={p.invite}
                timeZone={timeZone}
                label="Invite"
              />
            ) : (
              <ActionForm action={copyPersonAction} className="shrink-0">
                <input type="hidden" name="copyFrom" value={p.personId} />
                <SubmitButton className={btn.secondary} pendingLabel="Adding…">
                  Add
                </SubmitButton>
              </ActionForm>
            )}
          </div>
          {p.profileId && !p.invite && (
            <OnListPicker formId={`invite-oc-${p.personId}`} name={p.name} guess={p.onList} unlinked={unlinked} />
          )}
        </li>
      ))}
    </ul>
  );
}
