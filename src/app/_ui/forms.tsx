"use client";
/**
 * Forms that post to server actions and show the result inline. They work
 * without JavaScript too (plain form posts), which keeps the UI drivable by
 * an agent's browser (DESIGN §11.2).
 */
import Link from "next/link";
import {
  createContext,
  startTransition,
  useActionState,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useFormStatus } from "react-dom";
import type { FormState } from "@/lib/forms";
import {
  applyValues,
  defaults,
  draftOf,
  loadDraft,
  reconcile,
  saveDraft,
  snapshot,
  type DraftField,
  type Snapshot,
} from "./draft";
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
  "aria-label"?: string;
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
  if (state?.unknown) return <UnknownNames state={state} unknown={state.unknown} />;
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

const ANSWER: Record<string, string> = {
  in: "In",
  maybe: "Maybe",
  out: "Out",
  invited: "invited",
  waitlist: "on the waitlist",
};

/** Names that aren't in the crew yet: say so, and offer to add them with the same answer. */
function UnknownNames({
  state,
  unknown,
}: {
  state: FormState;
  unknown: NonNullable<NonNullable<FormState>["unknown"]>;
}) {
  const n = unknown.names;
  const who = n.length <= 1 ? (n[0] ?? "") : `${n.slice(0, -1).join(", ")} and ${n.at(-1)}`;
  const answer = ANSWER[unknown.status] ?? unknown.status;
  return (
    <div role="status" className="flex flex-col gap-2 rounded-xl bg-accent-tint px-3 py-2 text-sm text-accent-ink">
      {state?.ok && <p className="font-medium">{state.ok}</p>}
      <p>
        {who} {n.length === 1 ? "isn’t" : "aren’t"} in the crew yet.
      </p>
      <input type="hidden" name="newNames" value={JSON.stringify(n)} />
      <input type="hidden" name="newStatus" value={unknown.status} />
      <SubmitButton name="addNew" value="1" className={cx(btn.primary, "self-start")}>
        Add {n.length === 1 ? who : `all ${n.length}`} and mark them {answer}
      </SubmitButton>
    </div>
  );
}

interface Draft {
  /** The person has changed something since the form loaded (or last saved). */
  dirty: boolean;
  /** Drops the draft and puts the fields back as they loaded. */
  discard(): void;
  /** For values kept in component state; returns the unregister function. */
  register(key: string, field: DraftField): () => void;
}

const DraftCtx = createContext<Draft | null>(null);

/** The surrounding ActionForm's draft, if it keeps one. */
export const useDraft = () => useContext(DraftCtx);

/**
 * A form bound to an action, with its error/ok message. With JS, it submits
 * in a transition instead of React's form action, so typed values survive an
 * error (React resets uncontrolled forms after an action). `resetOnOk` clears
 * the inputs after a success instead.
 *
 * `draft` (a key unique to the record, e.g. `event:<id>`) keeps unsaved edits
 * in sessionStorage (./draft.ts) and brings them back when the form shows
 * again, after switching tabs or a reload. Pair it with <CancelButton>, the
 * deliberate way to throw them away. Saving clears the draft.
 */
export function ActionForm({
  action,
  children,
  className,
  resetOnOk = false,
  draft,
}: {
  action: Action;
  children: ReactNode;
  className?: string;
  resetOnOk?: boolean;
  draft?: string;
}) {
  const [state, formAction, pending] = useActionState(action, null);
  const ref = useRef<HTMLFormElement>(null);
  const custom = useRef(new Map<string, DraftField>());
  // The message sits under the submit button, which on a phone can be under the bottom bar: bring it into view.
  useEffect(() => {
    if (!state?.error && !state?.unknown) return;
    const messages = ref.current?.querySelectorAll(':scope > [role="alert"], :scope > [role="status"]');
    messages?.[messages.length - 1]?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [state]);
  // The values the form loaded with. A ref, so it survives Next hiding and showing the page.
  const initial = useRef<Snapshot | null>(null);
  const [dirty, setDirty] = useState(false);
  const [restored, setRestored] = useState(false);
  const [clashed, setClashed] = useState(false);

  /** Stores what changed; returns whether anything did. */
  const persist = useCallback(() => {
    const form = ref.current;
    if (!draft || !form || !initial.current) return false;
    const d = draftOf(initial.current, snapshot(form, custom.current));
    const any = Object.keys(d.values).length > 0;
    saveDraft(draft, d);
    setDirty(any);
    return any;
  }, [draft]);

  const apply = useCallback((values: Snapshot, done: () => void) => {
    if (ref.current) applyValues(ref.current, custom.current, values, done);
  }, []);

  useEffect(() => {
    const form = ref.current;
    if (!draft || !form) return;
    if (!initial.current) {
      initial.current = defaults(form, custom.current);
      const saved = loadDraft(draft);
      if (saved) {
        const { apply: values, clashed } = reconcile(saved, initial.current);
        setClashed(clashed.length > 0);
        apply(values, () => setRestored(persist()));
      } else {
        // Anything typed before the page hydrated.
        setTimeout(persist, 0);
      }
    }
    let t: ReturnType<typeof setTimeout> | undefined;
    // After React has re-rendered, so values kept in state are current.
    const onEdit = () => {
      clearTimeout(t);
      t = setTimeout(persist, 0);
    };
    form.addEventListener("input", onEdit);
    form.addEventListener("change", onEdit);
    return () => {
      clearTimeout(t);
      form.removeEventListener("input", onEdit);
      form.removeEventListener("change", onEdit);
    };
  }, [draft, apply, persist]);

  // A form folded away (an "Edit details" or "More options" fold) opens when it has edits back to show.
  useEffect(() => {
    if (!restored && !clashed) return;
    for (let el = ref.current?.parentElement?.closest("details"); el; el = el.parentElement?.closest("details"))
      el.setAttribute("open", "");
  }, [restored, clashed]);

  useEffect(() => {
    if (resetOnOk && state?.ok) ref.current?.reset();
    if (!draft || !state) return;
    if (state.error) {
      // Submitting cleared the stored draft; it didn't save, so keep it again.
      persist();
    } else if (state.ok && ref.current) {
      initial.current = snapshot(ref.current, custom.current);
      saveDraft(draft, null);
      setDirty(false);
      setRestored(false);
    }
  }, [state, resetOnOk, draft, persist]);

  const ctx = useMemo<Draft | null>(
    () =>
      draft
        ? {
            dirty,
            discard: () => {
              saveDraft(draft, null);
              setDirty(false);
              setRestored(false);
              setClashed(false);
              if (initial.current) apply(initial.current, () => saveDraft(draft, null));
            },
            register: (key, field) => {
              custom.current.set(key, field);
              return () => custom.current.delete(key);
            },
          }
        : null,
    [draft, dirty, apply],
  );

  return (
    <form
      ref={ref}
      action={formAction}
      onSubmit={(e) => {
        e.preventDefault();
        const submitter = (e.nativeEvent as SubmitEvent).submitter;
        const fd = new FormData(e.currentTarget, submitter);
        // A save that succeeds often redirects, with no state to clear the draft on: clear it now.
        if (draft) saveDraft(draft, null);
        startTransition(() => formAction(fd));
      }}
      className={cx("flex flex-col gap-3", className)}
    >
      {(restored || clashed) && (
        <p role="status" className="rounded-xl bg-accent-tint px-3 py-2 text-sm font-medium text-accent-ink">
          {[
            clashed && "Someone saved this since you started editing: where you both changed something, theirs shows.",
            restored && (clashed ? "The rest of your changes are back." : "Your unsaved changes are back."),
            restored && "Discard changes drops them.",
          ]
            .filter(Boolean)
            .join(" ")}
        </p>
      )}
      <DraftCtx value={ctx}>
        <Pending value={pending}>{children}</Pending>
      </DraftCtx>
      <Message state={state} />
    </form>
  );
}

/**
 * Throws away a draft on purpose. With `href` it also leaves (the edit
 * pages) and always shows; without, it puts the fields back as they loaded
 * and shows only while something has changed.
 */
/** "Cancel" when it leaves; "Discard changes" when it stays (never a bare "Cancel" next to "Cancel event"). */
export function CancelButton({ href, children }: { href?: string; children?: ReactNode }) {
  const draft = useDraft();
  const label = children ?? (href && !draft?.dirty ? "Cancel" : "Discard changes");
  if (href)
    return (
      <Link href={href} onClick={() => draft?.discard()} className={btn.secondary}>
        {label}
      </Link>
    );
  if (!draft?.dirty) return null;
  return (
    <button type="button" onClick={() => draft.discard()} className={btn.secondary}>
      {label}
    </button>
  );
}
