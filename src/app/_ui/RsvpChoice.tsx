"use client";
/**
 * Two taps, no cycling (DESIGN §4.2): tap the status to open In / Maybe /
 * Out / No answer, tap a choice to save. Each choice is a real submit button,
 * so it works without JS and for an agent driving the browser. The same
 * popover holds the RSVP note ("late, 7:30"), as on player links, and "Remove
 * from this game" for people asked one by one (series regulars come from the roster).
 * One popover is open at a time; Escape or a tap outside closes it.
 */
import { useActionState, useEffect, useOptimistic, useRef, startTransition } from "react";
import { removeRsvpsAction, setRsvpAction } from "@/app/actions";
import type { RsvpStatus } from "@/domain/types";
import { STATUS_LABEL } from "./status";
import { cx } from "./ui";

const CHOICES: { status: RsvpStatus; label: string }[] = [
  { status: "in", label: "In" },
  { status: "maybe", label: "Maybe" },
  { status: "out", label: "Out" },
  { status: "invited", label: "No answer" },
];

export const statusStyle = (s: RsvpStatus) =>
  ({
    in: "bg-accent text-white border-accent",
    maybe: "bg-accent-tint text-accent-ink border-accent-tint",
    out: "bg-surface text-ink-2 border-line-strong line-through decoration-1",
    invited: "bg-surface text-warn-ink border-warn border-dashed",
    waitlist: "bg-surface text-ink-2 border-line-strong",
  })[s];

const OPENED = "ocaptain:rsvp-open";

export function RsvpChoice({
  eventId,
  personId,
  name,
  status,
  note,
  removable = false,
}: {
  eventId: string;
  personId: string;
  name: string;
  status: RsvpStatus;
  note: string | null;
  /** On the list by an answer or an invite of their own, not through the series roster. */
  removable?: boolean;
}) {
  const [state, action] = useActionState(setRsvpAction, null);
  const [removeState, remove] = useActionState(removeRsvpsAction, null);
  const error = state?.error ?? removeState?.error;
  const [shown, setShown] = useOptimistic(status);
  const details = useRef<HTMLDetailsElement>(null);

  useEffect(() => {
    const el = details.current;
    if (!el) return;
    const close = () => {
      el.open = false;
    };
    const onOpened = (e: Event) => {
      if ((e as CustomEvent<HTMLElement>).detail !== el) close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && el.open) {
        close();
        el.querySelector("summary")?.focus();
      }
    };
    const onPointer = (e: PointerEvent) => {
      if (el.open && e.target instanceof Node && !el.contains(e.target)) close();
    };
    const onToggle = () => {
      if (el.open) document.dispatchEvent(new CustomEvent(OPENED, { detail: el }));
    };
    el.addEventListener("toggle", onToggle);
    document.addEventListener(OPENED, onOpened);
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onPointer);
    return () => {
      el.removeEventListener("toggle", onToggle);
      document.removeEventListener(OPENED, onOpened);
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onPointer);
    };
  }, []);

  const submit = (fd: FormData) => {
    const next = fd.get("status");
    if (typeof next === "string" && next) startTransition(() => setShown(next as RsvpStatus));
    if (details.current) details.current.open = false;
    return action(fd);
  };

  return (
    <div className="flex flex-col items-end gap-1">
      <details ref={details} className="group relative">
        <summary
          aria-label={`${name}: ${STATUS_LABEL[shown]}. Change`}
          className={cx(
            "flex min-h-11 min-w-20 cursor-pointer list-none items-center justify-center rounded-full border px-3 text-sm font-semibold [&::-webkit-details-marker]:hidden",
            statusStyle(shown),
          )}
        >
          {STATUS_LABEL[shown]}
        </summary>
        <div className="absolute top-12 right-0 z-20 flex w-72 flex-col gap-2 rounded-2xl border border-line bg-surface p-2 shadow-lg">
          <form action={submit} role="group" aria-label={`Set ${name}'s RSVP`} className="grid grid-cols-4 gap-1">
            <input type="hidden" name="eventId" value={eventId} />
            <input type="hidden" name="personId" value={personId} />
            {CHOICES.map((c) => (
              <button
                key={c.status}
                type="submit"
                name="status"
                value={c.status}
                aria-pressed={shown === c.status}
                className={cx(
                  "min-h-11 rounded-full px-1 text-[13px] font-semibold",
                  shown === c.status ? "bg-ink text-white" : "hover:bg-ground",
                )}
              >
                {c.label}
              </button>
            ))}
          </form>
          <form action={submit} className="flex gap-1.5 border-t border-line pt-2">
            <input type="hidden" name="eventId" value={eventId} />
            <input type="hidden" name="personId" value={personId} />
            <input type="hidden" name="status" value={shown} />
            <input
              name="note"
              defaultValue={note ?? ""}
              maxLength={200}
              placeholder="Note, e.g. late, 7:30"
              aria-label={`Note for ${name}`}
              className="min-h-11 min-w-0 flex-1 rounded-xl border border-line-strong px-2.5 text-sm"
            />
            <button type="submit" className="min-h-11 rounded-xl bg-ink px-3 text-sm font-semibold text-white">
              Save
            </button>
          </form>
          {removable && (
            <form
              action={(fd) => {
                if (details.current) details.current.open = false;
                return remove(fd);
              }}
              className="border-t border-line pt-2"
            >
              <input type="hidden" name="eventId" value={eventId} />
              <input type="hidden" name="personId" value={personId} />
              <button
                type="submit"
                className="min-h-11 w-full rounded-xl px-3 text-left text-sm font-semibold text-ink-2 hover:bg-ground"
              >
                Remove {name} from this game
              </button>
            </form>
          )}
        </div>
      </details>
      {error && (
        <p role="alert" className="text-xs font-medium text-warn-ink">
          {error}
        </p>
      )}
    </div>
  );
}
