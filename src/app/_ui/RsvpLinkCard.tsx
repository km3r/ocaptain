/**
 * The shared RSVP link of an event, a series (ADR 0013) or the crew (ADR 0014), for organizers:
 * copy it into the group chat, replace it, or turn it off.
 */
import { issueRsvpLinkAction, revokeRsvpLinkAction } from "@/app/actions";
import type { RsvpLinkInfo } from "@/core/commands";
import { ConfirmForm } from "./ConfirmForm";
import { CopyText } from "./CopyText";
import { Card, SectionTitle } from "./ui";

export function RsvpLinkCard({ info }: { info: RsvpLinkInfo }) {
  const crew = info.kind === "crew";
  const hidden: Record<string, string> = crew
    ? { crew: "1" }
    : { [info.kind === "event" ? "eventId" : "seriesId"]: info.id };
  const what =
    info.kind === "event"
      ? "this event"
      : info.kind === "series"
        ? "every upcoming event in this series"
        : "every game in the next 30 days where players answer";
  return (
    <Card aria-labelledby="rsvp-link" className="flex flex-col gap-3">
      <SectionTitle id="rsvp-link" aside={info.url ? "On" : "Off"}>
        {crew ? "Crew RSVP link: “our games”" : "RSVP link for the chat"}
      </SectionTitle>
      <p className="text-sm text-ink-2">
        One link for {what}. Whoever opens it picks their name, or adds it, and answers. No login. Anyone with it can
        answer for anyone, so post it where only your group sees it.
        {crew &&
          " Pin it in the group chat: it always shows what’s on. To keep an event or series off it, use “Keep off the crew link” on its edit page."}
      </p>
      {crew && !info.playersAnswer && (
        <p className="rounded-xl bg-warn-tint px-3 py-2 text-sm text-warn-ink">
          Your crew’s default is “Organizers record RSVPs”, so it lists only events and series set to “Players answer”.
        </p>
      )}
      {!crew && !info.playersAnswer && info.url && (
        <p className="rounded-xl bg-warn-tint px-3 py-2 text-sm text-warn-ink">
          Organizers record RSVPs here, so people can only see who’s in. Set “Who answers RSVPs” to “Players answer” to
          let them answer.
        </p>
      )}
      {info.url ? (
        <>
          <CopyText
            text={info.url}
            label={`RSVP link for ${info.title}`}
            copyLabel="Copy link"
            rows={2}
            shareUrl={info.url}
          />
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
          hidden={{ ...hidden, oneStep: "1", ...(info.playersAnswer || crew ? {} : { letPlayers: "1" }) }}
          startLabel={
            crew
              ? "Make the crew link"
              : info.playersAnswer
                ? "Make an RSVP link"
                : "Let players answer, and make the link"
          }
          confirmLabel="Make link"
        >
          {!info.playersAnswer && !crew && (
            <p className="text-[13px] text-ink-2">
              Organizers record RSVPs for {what} now. This switches it to “Players answer”, so people can answer on the
              link (and on their player links).
            </p>
          )}
        </ConfirmForm>
      )}
    </Card>
  );
}
