"use client";
import { useActionState } from "react";
import { undoAction } from "@/app/actions";
import type { ActivityView } from "@/core/commands";
import { Message, SubmitButton } from "./forms";
import { btn, cx } from "./ui";

/** One activity entry with Undo when the command supports it (DESIGN §11.6). */
export function ActivityLine({ a, ago, banner = false }: { a: ActivityView; ago: string; banner?: boolean }) {
  const [state, action] = useActionState(undoAction, null);
  const undone = a.undoneAt !== null || Boolean(state?.ok);
  return (
    <div
      className={cx(
        "flex flex-col gap-1 text-[13px] leading-snug",
        banner && "rounded-xl bg-accent-tint px-3 py-2.5 text-accent-ink",
      )}
    >
      <div className="flex items-center gap-2.5">
        {a.actorKind === "agent" && (
          <span className="flex-none rounded-md bg-ink px-1.5 py-0.5 text-[11px] font-bold text-white">Agent</span>
        )}
        <span className={cx("flex-1", undone && "line-through opacity-70")}>
          <strong className="font-semibold">{a.actor}</strong>: {a.summary} · {ago}
        </span>
        {a.undoable && !undone && (
          <form action={action}>
            <input type="hidden" name="activityId" value={a.id} />
            <SubmitButton className={cx(btn.quiet, "min-h-11")} pendingLabel="Undoing…">
              Undo
            </SubmitButton>
          </form>
        )}
        {undone && <span className="font-semibold">Undone</span>}
      </div>
      {state?.error && <Message state={state} />}
    </div>
  );
}
