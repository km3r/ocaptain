/**
 * Money UI (mockups "Event — money"): a collected summary, one card per
 * charge, and the add-charge form. Drafts always say "Est."; finalised
 * shares are locked and change only through an explicit re-split (ADR 0003).
 *
 * Words (complexity review 5.3): the UI says "estimate" for a draft, "Lock amounts" for finalize,
 * "Change the split" for re-split and "Who collects" for the collector. Commands and stored values
 * keep their names. Here an event's cost always splits over who's in (review 2.7) and a series fee
 * over the roster; agents keep every split rule in add_charge.
 */
import {
  addChargeAction,
  deleteChargeAction,
  finalizeChargeAction,
  resplitChargeAction,
  setPaidAction,
  updateChargeAction,
} from "@/app/actions";
import type { ChargeView } from "@/core/commands";
import { ConfirmForm } from "./ConfirmForm";
import { CopyText } from "./CopyText";
import { HowThisWorks } from "./HowThisWorks";
import { ActionForm, CancelButton, SubmitButton } from "./forms";
import { btn, Card, cx, Field, inputClass, selectClass } from "./ui";

const shortDate = (iso: string, timeZone: string) =>
  new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone }).format(new Date(iso));

/** The dark "Collected $96 of $160" card over a set of finalised charges. */
export function CollectedCard({
  charges,
  currencyTotal,
}: {
  charges: ChargeView[];
  currencyTotal: (cents: number) => string;
}) {
  const final = charges.filter((c) => c.status === "final");
  if (!final.length) return null;
  const total = final.reduce((n, c) => n + c.totalCents, 0);
  const outstanding = final.reduce((n, c) => n + c.outstandingCents, 0);
  const collected = total - outstanding;
  const shares = final.reduce((n, c) => n + c.shareCount, 0);
  const paid = final.reduce((n, c) => n + c.paidCount, 0);
  const collector = final.find((c) => c.collector)?.collector;
  const pct = total ? Math.round((collected / total) * 100) : 100;
  return (
    <section aria-labelledby="collected" className="flex flex-col gap-2.5 rounded-2xl bg-ink p-4 text-white">
      <h2 id="collected" className="text-[13px] font-bold tracking-wide text-on-dark-muted uppercase">
        Collected
      </h2>
      <p className="flex items-baseline gap-2">
        <span className="font-display text-[40px] leading-none font-bold">{currencyTotal(collected)}</span>
        <span className="text-[15px] text-on-dark-muted">
          of {currencyTotal(total)} · {paid} of {shares} paid
        </span>
      </p>
      <div
        role="progressbar"
        aria-label="Share of the total collected"
        aria-valuenow={pct}
        aria-valuemin={0}
        aria-valuemax={100}
        className="h-2.5 overflow-hidden rounded-full bg-[#3a3e47]"
      >
        <div className="h-full bg-[#7ea2f5]" style={{ width: `${pct}%` }} />
      </div>
      {collector && (
        <p className="text-[13px] text-on-dark-muted">
          {collector.name} collects
          {collector.paymentHandle ? ` · ${collector.paymentHandle}` : ""}
        </p>
      )}
    </section>
  );
}

const splitWords = (c: ChargeView) => {
  const over = c.over === "roster" ? "roster" : c.over === "attendees" ? "who's in" : "chosen people";
  if (c.split === "per_head") return `Per person over ${over}`;
  if (c.split === "custom") return "Custom amounts";
  return `Split evenly over ${over}`;
};

export function ChargeCard({
  c,
  timeZone,
  whoOwes,
  people,
}: {
  c: ChargeView;
  timeZone: string;
  /** Paste-ready "who owes" text, for finalised charges with something unpaid. */
  whoOwes?: { text: string; chat: { url: string; label: string } | null; payUrl?: string | null } | null;
  people: { id: string; name: string }[];
}) {
  const each =
    c.status === "final"
      ? new Set(c.shares.map((sh) => sh.amount)).size === 1
        ? `${c.shares[0]?.amount} each`
        : null
      : c.estimate?.each
        ? `Est. ${c.estimate.each} each`
        : null;
  return (
    <section
      aria-labelledby={`charge-${c.id}`}
      className="flex flex-col overflow-hidden rounded-2xl border border-line bg-surface"
    >
      <div className="flex items-start justify-between gap-2 px-4 pt-3.5 pb-2.5">
        <div className="flex flex-col gap-0.5">
          <h3 id={`charge-${c.id}`} className="font-display text-lg font-semibold">
            {c.label} ·{" "}
            {c.status === "draft" && c.split === "per_head" ? `${c.estimate?.total ?? c.total} est.` : c.total}
          </h3>
          <span className="text-[13px] text-ink-2">
            {splitWords(c)}
            {c.status === "final" ? ` (${c.shareCount})` : c.estimate ? ` (${c.estimate.participants} now)` : ""}
            {each ? ` · ${each}` : ""}
          </span>
        </div>
        <span
          className={cx(
            "flex-none rounded-md px-1.5 py-1 text-[11px] font-bold tracking-wide uppercase",
            c.status === "final" ? "bg-accent-tint text-accent-ink" : "border border-line-strong text-ink-2",
          )}
        >
          {c.status === "final" ? "Locked" : "Estimate"}
        </span>
      </div>

      {c.status === "final" ? (
        <ul>
          {c.shares.map((sh) => (
            <li key={sh.personId} className="flex min-h-14 items-center gap-2.5 border-t border-line py-2 pr-3 pl-4">
              <span className="flex flex-1 flex-col">
                <span className="text-[15px] font-semibold">{sh.name}</span>
                {sh.paid ? (
                  <span className="text-xs text-ink-2">
                    {sh.collector
                      ? "Paid the venue · collects"
                      : [
                          "Paid " + sh.amount,
                          sh.method,
                          sh.paidAt ? shortDate(sh.paidAt, timeZone) : null,
                          sh.markedBy ? `marked by ${sh.markedBy}` : null,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                    {sh.note ? ` · “${sh.note}”` : ""}
                  </span>
                ) : (
                  <span className="text-xs font-semibold text-warn-ink">
                    Owes {sh.amount}
                    {sh.claimedAt ? ` · says they paid ${shortDate(sh.claimedAt, timeZone)}: check and mark paid` : ""}
                    {sh.note ? ` · “${sh.note}”` : ""}
                  </span>
                )}
              </span>
              {sh.paid ? (
                <span className="flex items-center gap-1">
                  <span className="inline-flex h-8 items-center gap-1 rounded-full bg-accent-tint px-2.5 text-xs font-bold text-accent-ink">
                    ✓ Paid
                  </span>
                  {!sh.collector && (
                    <form action={setPaidAction}>
                      <input type="hidden" name="chargeId" value={c.id} />
                      <input type="hidden" name="personId" value={sh.personId} />
                      <input type="hidden" name="paid" value="false" />
                      <button className={cx(btn.quiet, "text-xs")} aria-label={`Unmark ${sh.name} as paid`}>
                        Unmark
                      </button>
                    </form>
                  )}
                </span>
              ) : (
                <form action={setPaidAction} className="flex items-center gap-1.5">
                  <input type="hidden" name="chargeId" value={c.id} />
                  <input type="hidden" name="personId" value={sh.personId} />
                  <select
                    name="method"
                    aria-label={`How ${sh.name} paid`}
                    defaultValue=""
                    className="h-11 rounded-full border border-line-strong bg-surface px-2 text-xs"
                  >
                    <option value="">How?</option>
                    <option>Venmo</option>
                    <option>Zelle</option>
                    <option>Cash App</option>
                    <option>Cash</option>
                    <option>Other</option>
                  </select>
                  <SubmitButton
                    className="h-11 rounded-full border-2 border-accent bg-surface px-3.5 text-[13px] font-bold text-accent-ink"
                    pendingLabel="…"
                  >
                    Mark paid
                  </SubmitButton>
                </form>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <div className="flex flex-col gap-3 border-t border-line px-4 py-3">
          <p className="text-sm text-ink-2">
            Nothing is owed yet.{" "}
            {c.estimate?.participants
              ? `Locked now, ${c.estimate.participants} ${c.estimate.participants === 1 ? "person" : "people"} would pay ${c.estimate.each ?? "custom amounts"}${c.estimate.each ? " each" : ""}.`
              : "Nobody is in yet to split it with."}
          </p>
          {c.split !== "custom" && (
            <ConfirmForm
              action={finalizeChargeAction}
              hidden={{ chargeId: c.id }}
              startLabel="Lock amounts…"
              confirmLabel="Lock these amounts"
              note="After this, what each person owes stays put. If people change, change the split on purpose."
            />
          )}
          <HowThisWorks>
            <p>
              An estimate follows who&apos;s {c.over === "roster" ? "on the roster" : "in"} as it changes. Lock the
              amounts when the list is settled, usually after the game: then each person owes a fixed share.
            </p>
            <p>
              Whoever collects paid the venue, so their own share counts as paid. ocaptain records payments; it never
              moves money.
            </p>
          </HowThisWorks>
          <details className="text-sm">
            <summary className="min-h-11 cursor-pointer py-2 font-semibold text-ink-2">Edit or delete</summary>
            <ActionForm action={updateChargeAction} draft={`charge:${c.id}`} className="pt-1">
              <input type="hidden" name="chargeId" value={c.id} />
              <input type="hidden" name="split" value={c.split} />
              <div className="grid grid-cols-2 gap-3">
                <Field label="Label">
                  <input name="label" defaultValue={c.label} maxLength={60} className={inputClass} />
                </Field>
                <Field label={c.split === "per_head" ? "Per person" : "Total"}>
                  <input
                    name="amount"
                    inputMode="decimal"
                    defaultValue={((c.split === "per_head" ? (c.perHeadCents ?? 0) : c.totalCents) / 100).toString()}
                    className={inputClass}
                  />
                </Field>
              </div>
              <CollectorSelect people={people} value={c.collector?.id ?? ""} />
              <div className="flex gap-2 *:flex-1">
                <CancelButton />
                <SubmitButton className={btn.secondary}>Save</SubmitButton>
              </div>
            </ActionForm>
            <form action={deleteChargeAction} className="pt-2">
              <input type="hidden" name="chargeId" value={c.id} />
              <button className={btn.quiet}>Delete this charge</button>
            </form>
          </details>
        </div>
      )}

      {c.status === "final" && (
        <div className="flex flex-col gap-3 border-t border-line px-4 py-3">
          {whoOwes && (
            <div className="flex flex-col gap-2">
              <span className="text-sm font-semibold">“Who owes” for {c.chat?.label ?? "the chat"}</span>
              <CopyText
                text={whoOwes.text}
                chat={whoOwes.chat}
                label="Who owes message"
                copyLabel="Copy who owes"
                shareUrl={whoOwes.payUrl ?? null}
              />
            </div>
          )}
          <details className="text-sm">
            <summary className="min-h-11 cursor-pointer py-2 font-semibold text-ink-2">Change the split…</summary>
            <div className="flex flex-col gap-2 rounded-xl border border-warn-line bg-warn-tint p-3">
              <p className="text-warn-ink">
                <strong>The amounts are locked.</strong> A new split uses who&apos;s{" "}
                {c.over === "roster" ? "on the roster" : "in"} now. Anyone who has paid keeps their share; the rest is
                divided among those who haven&apos;t.
              </p>
              <ConfirmForm
                action={resplitChargeAction}
                hidden={{ chargeId: c.id }}
                tone="warn"
                startLabel="Preview the new split"
                confirmLabel="Change the split"
              >
                {c.split === "even" && (
                  <Field label="New total (optional)">
                    <input name="total" inputMode="decimal" placeholder={c.total} className={inputClass} />
                  </Field>
                )}
              </ConfirmForm>
            </div>
          </details>
        </div>
      )}
    </section>
  );
}

function CollectorSelect({ people, value = "" }: { people: { id: string; name: string }[]; value?: string }) {
  return (
    <Field label="Who collects">
      <select name="collector" defaultValue={value} className={selectClass}>
        <option value="">Nobody</option>
        {people.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
      </select>
    </Field>
  );
}

/**
 * An event's cost splits over who's in, a series fee over the roster (review 2.7): the form sends no
 * `over`, and add_charge defaults it the same way. Agents can still pick any split rule.
 */
export function AddChargeForm({
  owner,
  people,
  defaultCollector,
}: {
  owner: { eventId?: string; seriesId?: string };
  people: { id: string; name: string }[];
  defaultCollector?: string;
}) {
  const over = owner.seriesId ? "the roster" : "who's in";
  return (
    <Card aria-labelledby="add-charge" className="flex flex-col gap-3">
      <h2 id="add-charge" className="font-display text-xl font-semibold">
        Add a charge
      </h2>
      <ActionForm action={addChargeAction} resetOnOk>
        {owner.eventId && <input type="hidden" name="eventId" value={owner.eventId} />}
        {owner.seriesId && <input type="hidden" name="seriesId" value={owner.seriesId} />}
        <div className="grid grid-cols-2 gap-3">
          <Field label="What for">
            <input
              name="label"
              required
              maxLength={60}
              placeholder={owner.seriesId ? "Season fee" : "Court rental"}
              className={inputClass}
            />
          </Field>
          <Field label="Amount">
            <input name="amount" required inputMode="decimal" placeholder="96" className={inputClass} />
          </Field>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Amount is">
            <select name="split" defaultValue="even" className={selectClass}>
              <option value="even">Total (split)</option>
              <option value="per_head">Per person</option>
            </select>
          </Field>
          <CollectorSelect people={people} value={defaultCollector} />
        </div>
        <p className="text-xs text-muted">Splits over {over}. It&apos;s an estimate until you lock the amounts.</p>
        <SubmitButton>Add charge</SubmitButton>
      </ActionForm>
      <HowThisWorks>
        <p>
          A total is shared evenly by {over}; a per-person amount is charged to each of them. Until you lock the
          amounts, the estimate follows {owner.seriesId ? "the roster as it changes" : "RSVPs as they change"}, and
          nobody owes anything.
        </p>
        <p>
          Whoever collects paid the venue, so their own share counts as paid. ocaptain records who paid; it never moves
          money.
        </p>
      </HowThisWorks>
    </Card>
  );
}
