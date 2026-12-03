"use client";
/**
 * Preview → confirm for consequential actions (DESIGN §11.4), the same flow
 * an agent goes through: the first submit shows exactly what will happen,
 * the second carries the confirm token (and the exact previewed fields).
 */
import { useActionState, type ReactNode } from "react";
import type { FormState } from "@/lib/forms";
import { CopyText } from "./CopyText";
import { Message, SubmitButton } from "./forms";
import { btn, cx } from "./ui";

export function ConfirmForm({
  action,
  hidden,
  children,
  startLabel,
  confirmLabel,
  tone = "primary",
  note,
  secretLabel = "Link",
}: {
  action: (prev: FormState, fd: FormData) => Promise<FormState>;
  hidden: Record<string, string>;
  /** Fields shown before the preview (e.g. a reason or a new total). */
  children?: ReactNode;
  startLabel: string;
  confirmLabel: string;
  tone?: "primary" | "warn";
  /** Shown with the preview, e.g. "ocaptain won't message anyone." */
  note?: string;
  /** Label for a value the action returns once (`secret`), e.g. a new invite link. */
  secretLabel?: string;
}) {
  const [state, formAction] = useActionState(action, null);
  const button = tone === "warn" ? btn.warn : btn.primary;
  return (
    <form action={formAction} className="flex flex-col gap-3">
      {Object.entries(hidden).map(([k, v]) => (
        <input key={k} type="hidden" name={k} value={v} />
      ))}
      {state?.preview ? (
        <>
          <input type="hidden" name="confirmToken" value={state.preview.token} />
          {Object.entries(state.preview.echo).map(([k, v]) => (
            <input key={k} type="hidden" name={k} value={v} />
          ))}
          <div
            role="alert"
            className={cx(
              "rounded-xl border p-3 text-sm",
              tone === "warn"
                ? "border-warn bg-warn-tint text-warn-ink"
                : "border-accent bg-accent-tint text-accent-ink",
            )}
          >
            <p className="font-semibold">{state.preview.summary}</p>
            {state.preview.lines && state.preview.lines.length > 0 && (
              <ul className="mt-1.5 flex flex-col gap-0.5">
                {state.preview.lines.map((l) => (
                  <li key={l}>{l}</li>
                ))}
              </ul>
            )}
            {note && <p className="mt-1.5">{note}</p>}
          </div>
          <SubmitButton className={button} pendingLabel="Saving…">
            {confirmLabel}
          </SubmitButton>
        </>
      ) : (
        <>
          {children}
          <SubmitButton className={button} pendingLabel="Checking…">
            {startLabel}
          </SubmitButton>
        </>
      )}
      <Message state={state} />
      {state?.secret && <CopyText text={state.secret} label={secretLabel} copyLabel="Copy link" rows={3} />}
    </form>
  );
}
