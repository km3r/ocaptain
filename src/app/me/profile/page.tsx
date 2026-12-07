import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { unhideAction, updateProfileAction } from "@/app/actions";
import { ActionForm, SubmitButton } from "@/app/_ui/forms";
import { PositionPicker } from "@/app/_ui/PositionPicker";
import { btn, Field, inputClass, Skeleton } from "@/app/_ui/ui";
import { getProfile, listHidden, SUB_NOTE_MAX } from "@/core/community";
import { db } from "@/db/client";
import { requireUser } from "@/lib/session";

export const metadata: Metadata = { title: "Your profile", robots: { index: false, follow: false } };

/**
 * A player's profile across crews (ADR 0017, Part C): what every crew would ask anyway. Only its owner
 * edits it. The name and payment handle carry to their crews; positions show captains a suggestion.
 */
export default function ProfilePage() {
  return (
    <main className="mx-auto flex w-full max-w-md flex-1 flex-col gap-3.5 px-4 pt-5 pb-8">
      <Suspense fallback={<Skeleton rows={3} />}>
        <ProfileContent />
      </Suspense>
    </main>
  );
}

const check = "mt-0.5 h-5 w-5 shrink-0 accent-accent";

async function ProfileContent() {
  await connection();
  const user = await requireUser();
  const [p, hidden] = await Promise.all([getProfile(db(), user.id), listHidden(db(), user.id)]);
  return (
    <>
      <Link href="/me" className="-mb-2 inline-flex min-h-11 items-center text-sm font-semibold text-accent">
        ‹ My games
      </Link>
      <header className="flex flex-col gap-1">
        <h1 className="font-display text-[28px] leading-tight font-bold tracking-tight">Your profile</h1>
        <p className="text-sm text-ink-2">The crews you’re in see this. Nothing here is required.</p>
      </header>

      <ActionForm action={updateProfileAction} className="flex flex-col gap-3.5">
        <input type="hidden" name="version" value={p.version} />
        <section className="flex flex-col gap-3 rounded-2xl border border-line bg-surface p-4">
          <div className="grid grid-cols-[1fr_5rem] gap-3">
            <Field label="What people call you" hint="Your crews use it, unless they gave you a nickname.">
              <input name="displayName" required maxLength={80} defaultValue={p.displayName} className={inputClass} />
            </Field>
            <Field label="Emoji">
              <input name="emoji" maxLength={16} defaultValue={p.emoji ?? ""} placeholder="🏐" className={inputClass} />
            </Field>
          </div>
          <PositionPicker value={p.positions} />
          <p className="-mt-1 text-xs text-muted">Captains see these as a suggestion. Each crew keeps its own.</p>
          <Field label="Payment handle" hint="e.g. Venmo @name. Used where a crew has none for you.">
            <input name="paymentHandle" maxLength={120} defaultValue={p.paymentHandle ?? ""} className={inputClass} />
          </Field>
          <label className="flex min-h-11 items-start gap-2 text-sm">
            <input type="checkbox" name="showPaymentHandle" defaultChecked={p.showPaymentHandle} className={check} />
            Show it to players when I’m collecting
          </label>
        </section>

        <section className="flex flex-col gap-3 rounded-2xl border border-line bg-surface p-4">
          <h2 className="font-display text-lg font-semibold">Subbing and being found</h2>
          <label className="flex min-h-11 items-start gap-2 text-sm font-semibold">
            <input type="checkbox" name="openToSub" defaultChecked={p.openToSub} className={check} />
            Happy to sub
          </label>
          <Field label="When you can (optional)">
            <input
              name="subNote"
              maxLength={SUB_NOTE_MAX}
              defaultValue={p.subNote ?? ""}
              placeholder="Weeknights, not Sundays"
              className={inputClass}
            />
          </Field>
          <label className="flex items-start gap-2 py-1 text-sm">
            <input type="checkbox" name="findable" defaultChecked={p.findable === "played_with"} className={check} />
            <span className="flex flex-col gap-1">
              <strong>Let people I’ve played with find me</strong>
              <span className="text-[13px] text-ink-2">
                Only captains who’ve been in a game with you, in a crew you’re both in, see your name, positions and
                whether you’re up for subbing, and can invite you. Never your other crews. Off: nobody outside your
                crews can find or invite you.
              </span>
            </span>
          </label>
          <label className="flex min-h-11 items-start gap-2 text-sm">
            <input type="checkbox" name="inviteNotices" defaultChecked={p.inviteNotices} className={check} />
            Notify me when a captain invites me (on devices where notifications are on)
          </label>
        </section>

        <SubmitButton>Save</SubmitButton>
      </ActionForm>

      {hidden.length > 0 && (
        <section aria-labelledby="hidden" className="flex flex-col gap-2 rounded-2xl border border-line bg-surface p-4">
          <h2 id="hidden" className="font-display text-lg font-semibold">
            Not suggested to each other
          </h2>
          <p className="text-[13px] text-ink-2">You don’t see each other in suggestions, and they can’t invite you.</p>
          <ul className="flex flex-col">
            {hidden.map((h) => (
              <li key={h.userId} className="flex min-h-11 items-center justify-between gap-2 border-t border-line">
                <span className="text-sm font-medium">{h.name}</span>
                <form action={unhideAction}>
                  <input type="hidden" name="profileId" value={h.userId} />
                  <button className={btn.quiet}>Undo</button>
                </form>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}
