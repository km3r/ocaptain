/**
 * The shared RSVP link of an event or series (ADR 0013), for organizers:
 * copy it into the group chat, replace it, or turn it off.
 */
import { issueRsvpLinkAction, revokeRsvpLinkAction } from "@/app/actions";
import type { RsvpLinkInfo } from "@/core/commands";
import { ConfirmForm } from "./ConfirmForm";
import { CopyText } from "./CopyText";
import { Card, SectionTitle } from "./ui";

export function RsvpLinkCard({ info }: { info: RsvpLinkInfo }) {
  const hidden: Record<string, string> = { [info.kind === "event" ? "eventId" : "seriesId"]: info.id };
  const what = info.kind === "event" ? "this event" : "every upcoming event in this series";
  return (
    <Card aria-labelledby="rsvp-link" className="flex flex-col gap-3">
      <SectionTitle id="rsvp-link" aside={info.url ? "On" : "Off"}>
        RSVP link for the chat
      </SectionTitle>
      <p className="text-sm text-ink-2">
        One link for {what}. Whoever opens it picks their name, or adds it, and answers. No login. Anyone with it can
        answer for anyone, so post it where only your group sees it.
      </p>
      {!info.playersAnswer && (
        <p className="rounded-xl bg-warn-tint px-3 py-2 text-sm text-warn-ink">
          Organizers record RSVPs here, so people can only see who’s in. Set “Who answers RSVPs” to players to let them
          answer.
        </p>
      )}
      {info.url ? (
        <>
          <CopyText text={info.url} label={`RSVP link for ${info.title}`} copyLabel="Copy link" rows={2} />
          <p className="text-sm">
            <a
              href={info.url}
              target="_blank"
              rel="noreferrer"
              className="font-semibold text-accent underline-offset-4 hover:underline"
            >
              Open the link
            </a>
          </p>
          <details className="flex flex-col gap-3 border-t border-line pt-2">
            <summary className="flex min-h-11 cursor-pointer items-center text-sm font-semibold">
              Replace or turn off
            </summary>
            <div className="flex flex-col gap-3">
              <ConfirmForm
                action={issueRsvpLinkAction}
                hidden={hidden}
                startLabel="Replace link…"
                confirmLabel="Replace link"
                note="Post the new one; ocaptain won’t message anyone."
              />
              <ConfirmForm
                action={revokeRsvpLinkAction}
                hidden={hidden}
                startLabel="Turn off link…"
                confirmLabel="Turn off link"
                tone="warn"
              />
            </div>
          </details>
        </>
      ) : (
        <ConfirmForm
          action={issueRsvpLinkAction}
          hidden={hidden}
          startLabel="Make an RSVP link…"
          confirmLabel="Make link"
        />
      )}
    </Card>
  );
}
