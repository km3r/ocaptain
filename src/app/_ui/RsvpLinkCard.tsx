/**
 * The one share card (ADR 0018, complexity review 3.2) for an event's, a series' (ADR 0013) or the crew's
 * (ADR 0014) shared RSVP link. Links are always on: the card shows the link with Copy and Share, and, for an
 * event, the message for the chat with "Include game details" and "Name who hasn't answered". "More" holds
 * Replace link, for a link that leaked. There's no "Turn off": not sharing a link is how you don't use it.
 *
 * Self-contained on purpose: give it get_rsvp_link's result (and, for an event, the three messages from
 * draft_chat_update), wherever the link belongs.
 */
import { issueRsvpLinkAction } from "@/app/actions";
import type { RsvpLinkInfo } from "@/core/commands";
import { ConfirmForm } from "./ConfirmForm";
import { ShareLink, type ShareMessages } from "./CopyText";
import { Card, SectionTitle } from "./ui";

const TITLE = { event: "Share", series: "Share", crew: "Crew link" } as const;

/** One line on what the link is for; the rest waits in "How this works" (one line per card, CLAUDE.md). */
const LINE = {
  event: "Post it in your group chat: people tap their name and answer.",
  series: "One link for every upcoming game in this series.",
  crew: "One link for all your games in the next 30 days. Pin it in your group chat.",
} as const;

export function RsvpLinkCard({
  info,
  messages = null,
  chat = null,
}: {
  info: RsvpLinkInfo;
  /** An event's message for the chat (draft_chat_update with and without names, and details: false). */
  messages?: ShareMessages | null;
  /** The chat link, for "Open GroupMe". */
  chat?: { url: string; label: string } | null;
}) {
  const id = `share-${info.kind}`;
  const hidden: Record<string, string> =
    info.kind === "crew" ? { crew: "1" } : { [info.kind === "event" ? "eventId" : "seriesId"]: info.id };
  return (
    <Card aria-labelledby={id} className="flex flex-col gap-3">
      <SectionTitle id={id}>{TITLE[info.kind]}</SectionTitle>
      {info.url ? (
        <>
          <p className="text-sm text-ink-2">{LINE[info.kind]}</p>
          <ShareLink url={info.url} label={`RSVP link for ${info.title}`} messages={messages} chat={chat} />
          <div className="flex flex-col border-t border-line pt-1">
            <details>
              <summary className="flex min-h-11 cursor-pointer items-center text-sm font-semibold">
                How this works
              </summary>
              <HowItWorks kind={info.kind} />
            </details>
            <details>
              <summary className="flex min-h-11 cursor-pointer items-center text-sm font-semibold">More</summary>
              <div className="flex flex-col gap-2 pb-2">
                <p className="text-[13px] text-ink-2">
                  Link got out somewhere it shouldn’t? Replace it: the old one stops working at once.
                </p>
                <ConfirmForm
                  action={issueRsvpLinkAction}
                  hidden={hidden}
                  startLabel="Replace link…"
                  confirmLabel="Replace link"
                  note="Post the new one; ocaptain won’t message anyone."
                />
              </div>
            </details>
          </div>
        </>
      ) : (
        <p className="text-sm text-ink-2">This series is archived, so its link is off.</p>
      )}
    </Card>
  );
}

function HowItWorks({ kind }: { kind: RsvpLinkInfo["kind"] }) {
  return (
    <div className="flex flex-col gap-2 pb-2 text-[13px] leading-snug text-ink-2">
      <p>
        Whoever opens the link picks their name, or adds it, and taps In, Maybe or Can’t. No login. They can answer
        until the game starts or its RSVPs close, and you can always change anyone’s answer.
      </p>
      <p>
        Anyone with the link can answer for anyone listed, so post it where only your group sees it. Every answer shows
        in Activity as “Shared RSVP link”, with Undo.
      </p>
      {kind === "crew" ? (
        <p>
          It always shows what’s on, so people pick their name once. To keep a game or series off it, use “Keep off the
          crew link” on its edit page.
        </p>
      ) : (
        <p>
          Every game and series has its own link, and the crew has one for everything. Never posting a link is fine too:
          you can mark everyone’s answers yourself.
        </p>
      )}
    </div>
  );
}
