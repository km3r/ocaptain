"use client";
/**
 * The read-only calendar feed (ADR 0011 addendum): subscribe once, games stay
 * up to date. Made on first tap; Reset replaces it if it got around.
 */
import { useActionState, useSyncExternalStore } from "react";
import type { CalendarFeed } from "@/core/commands";
import { googleCalendarSubscribeUrl, webcalUrl } from "@/domain/ics";
import type { FormState } from "@/lib/forms";
import { CopyText } from "./CopyText";
import { Message, SubmitButton } from "./forms";
import { btn } from "./ui";

type Action = (prev: FormState, fd: FormData) => Promise<FormState>;

// The user agent never changes, so nothing to subscribe to; the server renders the non-Android buttons.
const noSubscribe = () => () => {};
const isAndroid = () => /Android/i.test(navigator.userAgent);
const notAndroid = () => false;

export function CalendarSubscribe({
  feed,
  action,
  hidden,
}: {
  feed: CalendarFeed | null;
  action: Action;
  hidden: Record<string, string>;
}) {
  const [state, formAction] = useActionState(action, null);
  const android = useSyncExternalStore(noSubscribe, isAndroid, notAndroid);
  const url = state?.secret ?? feed?.url ?? null;
  const fields = Object.entries(hidden).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />);
  if (!url)
    return (
      <form action={formAction} className="flex flex-col items-center gap-2">
        {fields}
        <SubmitButton className={btn.secondary} pendingLabel="Making your link…">
          Add my games to my calendar
        </SubmitButton>
        <Message state={state} />
      </form>
    );
  return (
    <section aria-labelledby="calendar" className="flex flex-col gap-3 rounded-2xl border border-line bg-surface p-4">
      <h2 id="calendar" className="font-display text-lg font-bold">
        Your calendar
      </h2>
      <p className="text-sm text-ink-2">
        Subscribe once and your games stay up to date. Your calendar will remind you 1 hour before, if your calendar app
        keeps alerts from subscribed calendars (most do; Google Calendar may not). This link only shows your games; it
        can’t answer for you.
      </p>
      {/* Android has no webcal:// handler, so there Google Calendar's own "Add calendar" leads. */}
      {android ? (
        <>
          <a href={googleCalendarSubscribeUrl(url)} className={btn.primary}>
            Add to Google Calendar
          </a>
          <a href={webcalUrl(url)} className={btn.quiet}>
            Open in another calendar app
          </a>
        </>
      ) : (
        <>
          <a href={webcalUrl(url)} className={btn.primary}>
            Open in my calendar app
          </a>
          <a href={googleCalendarSubscribeUrl(url)} className={btn.quiet}>
            Use Google Calendar
          </a>
        </>
      )}
      <CopyText text={url} label="Calendar link" copyLabel="Copy link" rows={2} />
      <details className="text-sm text-ink-2">
        <summary className="flex min-h-11 cursor-pointer items-center">Shared it by mistake?</summary>
        <form action={formAction} className="flex flex-col gap-2 pb-1">
          {fields}
          <input type="hidden" name="reset" value="true" />
          <p>Reset makes a new link. Calendars using the old one stop updating; subscribe again with the new one.</p>
          <SubmitButton className={btn.warn} pendingLabel="Resetting…">
            Reset calendar link
          </SubmitButton>
        </form>
      </details>
      <Message state={state} />
    </section>
  );
}
