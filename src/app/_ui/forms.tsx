"use client";
/**
 * Forms that post to server actions and show the result inline. They work
 * without JavaScript too (plain form posts), which keeps the UI drivable by
 * an agent's browser (DESIGN §11.2).
 */
import { createContext, startTransition, useActionState, useContext, useEffect, useRef, type ReactNode } from "react";
import { useFormStatus } from "react-dom";
import type { FormState } from "@/lib/forms";
import { btn, cx } from "./ui";

type Action = (prev: FormState, fd: FormData) => Promise<FormState>;

const Pending = createContext(false);

export function SubmitButton({
  children,
  className,
  pendingLabel = "Saving…",
  ...rest
}: {
  children: ReactNode;
  className?: string;
  pendingLabel?: string;
  name?: string;
  value?: string;
}) {
  const { pending: formPending } = useFormStatus();
  const ctxPending = useContext(Pending);
  const pending = formPending || ctxPending;
  return (
    <button type="submit" disabled={pending} className={className ?? btn.primary} {...rest}>
      {pending ? pendingLabel : children}
    </button>
  );
}

export function Message({ state }: { state: FormState }) {
  if (state?.error)
    return (
      <p role="alert" className="rounded-xl bg-warn-tint px-3 py-2 text-sm font-medium text-warn-ink">
        {state.error}
      </p>
    );
  if (state?.ok)
    return (
      <p role="status" className="rounded-xl bg-accent-tint px-3 py-2 text-sm font-medium text-accent-ink">
        {state.ok}
      </p>
    );
  return null;
}

/**
 * A form bound to an action, with its error/ok message. With JS, it submits
 * in a transition instead of React's form action, so typed values survive an
 * error (React resets uncontrolled forms after an action). `resetOnOk` clears
 * the inputs after a success instead.
 */
export function ActionForm({
  action,
  children,
  className,
  resetOnOk = false,
}: {
  action: Action;
  children: ReactNode;
  className?: string;
  resetOnOk?: boolean;
}) {
  const [state, formAction, pending] = useActionState(action, null);
  const ref = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (resetOnOk && state?.ok) ref.current?.reset();
  }, [state, resetOnOk]);
  return (
    <form
      ref={ref}
      action={formAction}
      onSubmit={(e) => {
        e.preventDefault();
        const submitter = (e.nativeEvent as SubmitEvent).submitter;
        const fd = new FormData(e.currentTarget, submitter);
        startTransition(() => formAction(fd));
      }}
      className={cx("flex flex-col gap-3", className)}
    >
      <Pending value={pending}>{children}</Pending>
      <Message state={state} />
    </form>
  );
}
