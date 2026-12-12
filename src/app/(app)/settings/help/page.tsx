import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { Chevron } from "@/app/_ui/ui";
import { SettingsSubPage } from "../parts";

export const metadata: Metadata = { title: "Help" };

export default function HelpSettings() {
  return (
    <SettingsSubPage title="Help">
      <div className="flex flex-col gap-4 px-4">
        <p className="text-sm text-ink-2">
          ocaptain keeps your volleyball people, games, answers, lineups and money in one place. Tap a topic to read how
          it works.
        </p>
        <ul aria-label="Help topics" className="flex flex-col gap-2">
          {TOPICS.map((t) => (
            <li key={t.title}>
              <Topic {...t} />
            </li>
          ))}
        </ul>
        <p className="pb-2 text-[13px] text-muted">
          Something not right? Every change is in{" "}
          <Link href="/activity" className="font-semibold text-ink-2 underline underline-offset-4">
            Activity
          </Link>
          , with Undo.
        </p>
      </div>
    </SettingsSubPage>
  );
}

/** One help topic: its name and a one-line gist, with the detail folded (complexity review §5.4). */
function Topic({ title, gist, children }: { title: string; gist: string; children: ReactNode }) {
  return (
    <details className="group rounded-2xl border border-line bg-surface">
      <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-3 px-4 py-2.5 [&::-webkit-details-marker]:hidden">
        <span className="flex min-w-0 flex-col">
          <span className="font-semibold">{title}</span>
          <span className="text-sm text-ink-2">{gist}</span>
        </span>
        <span className="shrink-0 text-muted transition-transform group-open:rotate-90">
          <Chevron />
        </span>
      </summary>
      <div className="flex flex-col gap-2 px-4 pb-4 text-sm text-ink-2 [&_b]:font-semibold [&_b]:text-ink">
        {children}
      </div>
    </details>
  );
}

/**
 * What the app does, in the app's own words (DESIGN §2–§5). Keep it in step with DESIGN.md when behaviour
 * changes, and keep each topic short: a gist line, then a few sentences.
 */
const TOPICS: { title: string; gist: string; children: ReactNode }[] = [
  {
    title: "Crews and people",
    gist: "Your pool of players, and the crews you run",
    children: (
      <>
        <p>
          A <b>crew</b> is your pool of volleyball people. It isn’t one team: the same people form different line-ups
          for leagues, tournaments, pickup and open gym. You can run several crews and switch between them on Home.
        </p>
        <p>
          Each <b>person</b> has a name and positions ranked by preference (S, OH, MB, OPP, L, DS). No positions means
          “plays anywhere”. A payment handle and notes are optional. Archive people who stopped playing: their history
          stays.
        </p>
        <p>
          Someone on the list twice (“Sam” and “Sam R”)? On the one to keep, <b>More options → Merge</b> moves the
          other’s games, money and links over. It can’t be undone, so it shows you everything first.
        </p>
        <p>
          Not sure yet? From the welcome screen you can try a <b>sample crew</b> with made-up people and games. It sends
          nothing and deletes itself after 14 days.
        </p>
      </>
    ),
  },
  {
    title: "Events and series",
    gist: "One-off games, and seasons that share settings",
    children: (
      <>
        <p>
          An <b>event</b> is one game: when, where and the format (6s 5-1, 6s 6-2, 6s rec, 4s, 2s, or open for headcount
          only). Court, capacity, RSVP close, notes and chat links wait in <b>More options</b>.
        </p>
        <p>
          A <b>series</b> groups events that share a kind, format, venue, chat link and roster: a league season, a
          tournament, a weekly open gym. Pick a weekday, time and number of weeks and it makes the games, skipping the
          dates you list. Archive a finished season to tidy it away; its history and money stay.
        </p>
        <p>
          After a one-off game, <b>Run it back</b> makes the same game a week later with the same people invited.
        </p>
        <p>
          <b>Home</b> leads with what’s <b>Next up</b> for you: your crew’s next game, or a game you play in another
          crew if that comes first, where you can answer straight away. The rest of the next 10 days follow in order,
          one line each. <b>Events</b> is the full schedule, with Share on games in the next 10 days and a filter by
          kind.
        </p>
      </>
    ),
  },
  {
    title: "Who’s coming",
    gist: "Answers, waitlists and position coverage",
    children: (
      <>
        <p>
          Everyone answers <b>In</b>, <b>Maybe</b> or <b>Can’t</b>, with an optional note (“late, 7:30”). Tap anyone’s
          status on an event to set it for them. “In” on a full game joins the waitlist.
        </p>
        <p>
          Copying from the group chat? <b>Add people</b> takes several names at once, with one answer. Names that aren’t
          in the crew yet don’t hold up the rest: one tap adds them.
        </p>
        <p>
          Got enough? <b>Remove the ones with no answer</b> takes everyone you asked who didn’t reply off the list, so
          they aren’t counted or nudged. To take off one person, tap their status and pick Remove. Series regulars stay
          (the roster asks them); set them Can’t instead. Activity can undo it.
        </p>
        <p>
          <b>The waitlist moves by itself</b> while RSVPs are open: when someone who’s in drops, or you raise the
          capacity, the first in line moves up (and gets a heads-up if they turned notifications on). Undo it in
          Activity. After RSVPs close or the game starts, move people up yourself; Needs attention says when a spot
          opens.
        </p>
        <p>
          <b>Coverage chips</b> show whether the court is covered: each “in” player counts toward their first-choice
          position against what the format needs (S ✓, MB 1/2). Blue is covered, orange is short. When someone can fill
          a gap from a later choice without leaving another, the chip says “flex” in pale orange: worth a look, not
          short. A lineup with someone who’s in on every spot covers the court. With middle typewriting allowed, one
          middle in counts as covered.
        </p>
        <p>
          Home’s <b>Needs attention</b> lists what to do next for the games ahead, most urgent first: a game soon that’s
          short, maybes to chase. From games that are over, only money still owed stays on it. “Send a reminder?” has{" "}
          <b>Dismiss</b> once you’ve sent it; that clears it for every captain, and Activity can undo it.
        </p>
      </>
    ),
  },
  {
    title: "Sharing links",
    gist: "Optional links so players answer for themselves",
    children: (
      <>
        <p>
          Sharing links is <b>optional</b>. If you’d rather copy answers from the group chat, every screen works without
          them.
        </p>
        <p>
          Every event and series has a <b>shared RSVP link</b> for the group chat. Whoever opens it picks their name (or
          adds it) and answers. It’s an honor system and never shows what anyone owes. The <b>crew link</b>, in Links
          and notifications, lists every game in the next 30 days except ones you keep off it.
        </p>
        <p>
          A <b>private link</b> (turn it on from a person’s page) is just for that person: their games, their answers,
          what they owe and how to pay. Replace a link if it leaks; the old one stops working.
        </p>
      </>
    ),
  },
  {
    title: "Lineups",
    gist: "Plans for who plays where, with rotations",
    children: (
      <>
        <p>
          An event can have several <b>plans</b> (“Plan A 5-1”, “No Sam”); mark the one you’re using with ★.{" "}
          <b>Suggest a lineup</b> fills spots with the best fit from who’s in. Pick the <b>starting rotation</b> (1–6),
          then place players in <b>order</b> from right back going counter-clockwise: setter, outside, middle, opposite,
          outside, middle. Tap a player, then a spot; Save when it looks right.
        </p>
        <p>
          Everyone moves one spot clockwise each rotation; use ← and → to step through them. The libero comes in for
          whichever middle is in the back row. Warnings flag players who aren’t confirmed, are off-position, or break a
          coed rule.
        </p>
        <p>
          <b>Middle typewriting</b> is an optional house rule for 6s: the second middle’s spot becomes the libero, and
          the one middle trades places with the libero so they stay at the net. Turn it on under Format. Save a lineup
          as a <b>starting lineup for the season</b> to reuse it on any game in the series.
        </p>
      </>
    ),
  },
  {
    title: "Money",
    gist: "Split court fees and league dues, track who paid",
    children: (
      <>
        <p>
          Add a cost to an event (split over who’s in) or a series (split over the roster), as a total or per person.
          Until you <b>Lock amounts</b> it’s an <b>estimate</b> that follows the answers. Locked shares never change on
          their own: <b>Change the split</b> when the list changes, and people who paid keep what they paid.
        </p>
        <p>
          <b>Who collects</b> is whoever paid the venue; their own share settles itself. Tick <b>Mark paid</b> as money
          comes in. When a player taps “I sent it”, check, then mark it paid.
        </p>
        <p>ocaptain doesn’t move money. A collector’s payment handle shows to players only if they turned that on.</p>
      </>
    ),
  },
  {
    title: "Group chat",
    gist: "Ready-to-paste messages for your chat",
    children: (
      <>
        <p>
          ocaptain doesn’t have a chat of its own. Add your group chat’s link to a series or event, and the <b>Chat</b>{" "}
          button takes you there.
        </p>
        <p>
          <b>Copy update</b> builds a summary of who’s in, what’s needed and the cost. <b>Copy who owes</b> lists what’s
          outstanding, and <b>Copy recap</b> sums up a game afterwards with how to pay and what’s next. Paste them
          wherever your crew talks.
        </p>
      </>
    ),
  },
  {
    title: "Notifications and calendars",
    gist: "Opt-in reminders, and games in your calendar",
    children: (
      <>
        <p>
          The only thing ocaptain sends is <b>push notifications</b> people turn on for their own device. Players get
          what you pick in Links and notifications (game reminders, moving up from the waitlist, RSVPs closing). You
          choose what reaches you in Your account.
        </p>
        <p>
          Players can add one game or all their games to their calendar from their link, with a reminder an hour before.
        </p>
      </>
    ),
  },
  {
    title: "Captains and accounts",
    gist: "Co-captains, and players who keep an account",
    children: (
      <>
        <p>
          <b>Invite a co-captain</b> from Captains: they can do everything except remove other captains. The captain can
          hand the crew over.
        </p>
        <p>
          Players don’t need an account. They can keep their games on one from their private link, or from any shared
          link once they’ve picked their name (“This is me”). Then they see all their games, across every crew they play
          in, in one place, and can save a profile. You can unlink an account on the person’s page. Captains can then
          invite <b>people they’ve played with</b>; turn that off for your crew in Advanced.
        </p>
      </>
    ),
  },
  {
    title: "Undo and activity",
    gist: "Every change is logged and can be undone",
    children: (
      <p>
        <b>Activity</b> lists every change: who made it, when, and from where (you, a co-captain, a link, an agent).
        Most changes have <b>Undo</b>. Home tells you when there are new ones.
      </p>
    ),
  },
  {
    title: "Agents",
    gist: "Let Claude or another AI agent help run your crew",
    children: (
      <>
        <p>
          In Advanced → Agents, connect an AI assistant such as Claude. It can do what you can, through the same rules:
          check who’s coming, set answers, build lineups, draft messages. You choose what it may do and can disconnect
          it at any time.
        </p>
        <p>
          Big changes, like cancelling a game or locking amounts, show it a preview to confirm first. ocaptain only
          drafts chat messages; an agent sends them with its own tools, after you approve.
        </p>
      </>
    ),
  },
];
