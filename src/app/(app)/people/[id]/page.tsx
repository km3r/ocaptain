import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import {
  archivePersonAction,
  issuePlayerLinkAction,
  mergePeopleAction,
  revokePlayerLinkAction,
  takeProfilePositionsAction,
  unlinkAccountAction,
  updatePersonAction,
} from "@/app/actions";
import { CrewScope } from "@/app/_ui/CrewScope";
import { ConfirmForm } from "@/app/_ui/ConfirmForm";
import { HowThisWorks } from "@/app/_ui/HowThisWorks";
import { STATUS_LABEL } from "@/app/_ui/status";
import { ActionForm, CancelButton, SubmitButton } from "@/app/_ui/forms";
import { PositionPicker } from "@/app/_ui/PositionPicker";
import { btn, Card, Field, inputClass, PageHeader, SectionTitle, selectClass, Skeleton } from "@/app/_ui/ui";
import {
  getPerson,
  getPlayerLink,
  listPeople,
  type CommandContext,
  type PersonDetail,
  type PersonView,
} from "@/core/commands";
import { read } from "@/lib/run";
import { requireCrewAt } from "@/lib/session";
import { CopyLink } from "./CopyLink";

export const metadata: Metadata = { title: "Person" };

export default function PersonPage({ params }: PageProps<"/people/[id]">) {
  return (
    <Suspense fallback={<Skeleton rows={2} />}>
      <PersonContent params={params} />
    </Suspense>
  );
}

async function PersonContent({ params }: Pick<PageProps<"/people/[id]">, "params">) {
  const { id } = await params;
  const session = await requireCrewAt({ person: id });
  const { ctx } = session;
  const p = await read(ctx, getPerson, { person: id });
  return (
    <CrewScope session={session}>
      <PageHeader
        title={p.name}
        back={{ href: "/people", label: "People" }}
        eyebrow={p.archived ? "Archived" : undefined}
      />
      <div className="flex flex-col gap-4 px-4">
        <About p={p} />
        <HistoryCard p={p} />
        {p.profile && <ProfileHint p={p} profile={p.profile} />}
        <EditDetails p={p} />
        {!p.archived && <PrivateLinkCard p={p} ctx={ctx} />}
        <MoreOptions p={p} ctx={ctx} />
        <form action={archivePersonAction} className="px-1">
          <input type="hidden" name="personId" value={p.id} />
          <input type="hidden" name="archived" value={p.archived ? "false" : "true"} />
          <button className={p.archived ? btn.secondary : btn.warn}>{p.archived ? "Restore" : "Archive"}</button>
          <p className="mt-2 text-xs text-muted">
            Archiving hides {p.name} from lists but keeps their history and money.
          </p>
        </form>
      </div>
    </CrewScope>
  );
}

/** View first (complexity review 2026-12-09 §3.4): who they are, at a glance; editing is folded below. */
function About({ p }: { p: PersonDetail }) {
  const c = p.contact;
  return (
    <section aria-label={`About ${p.name}`} className="-mt-1 flex flex-col gap-2 px-1 text-sm">
      {p.nickname && <p className="text-ink-2">Goes by “{p.nickname}”</p>}
      <ul aria-label="Positions" className="flex flex-wrap gap-1.5">
        {(p.positions.length ? p.positions : ["Any position"]).map((x, i) => (
          <li
            key={x}
            className="inline-flex h-[26px] items-center rounded-full border border-line-strong px-2.5 text-xs font-semibold"
          >
            {p.positions.length > 1 && <span className="mr-1 text-muted">{i + 1}</span>}
            {x}
          </li>
        ))}
      </ul>
      {(c?.phone || c?.paymentHandle || c?.notes) && (
        <dl className="flex flex-col gap-1">
          {c?.phone && (
            <div className="flex gap-2">
              <dt className="w-20 shrink-0 text-muted">Phone</dt>
              <dd>
                <a href={`tel:${c.phone}`} className="underline-offset-4 hover:underline">
                  {c.phone}
                </a>
              </dd>
            </div>
          )}
          {c?.paymentHandle && (
            <div className="flex gap-2">
              <dt className="w-20 shrink-0 text-muted">Pays with</dt>
              <dd>
                {c.paymentHandle}
                {c.showPaymentHandle && <span className="text-muted"> · on their link</span>}
              </dd>
            </div>
          )}
          {c?.notes && (
            <div className="flex gap-2">
              <dt className="w-20 shrink-0 text-muted">Notes</dt>
              <dd className="whitespace-pre-line">{c.notes}</dd>
            </div>
          )}
        </dl>
      )}
    </section>
  );
}

function EditDetails({ p }: { p: PersonDetail }) {
  const c = p.contact;
  return (
    <details className="rounded-2xl border border-line bg-surface px-4 py-1">
      <summary className="flex min-h-12 cursor-pointer items-center font-semibold">Edit details</summary>
      <ActionForm action={updatePersonAction} draft={`person:${p.id}`} className="pb-4">
        <input type="hidden" name="personId" value={p.id} />
        <input type="hidden" name="version" value={p.version} />
        <div className="grid grid-cols-2 gap-3">
          <Field label="Name">
            <input name="name" required defaultValue={p.name} className={inputClass} />
          </Field>
          <Field label="Nickname">
            <input name="nickname" defaultValue={p.nickname ?? ""} className={inputClass} />
          </Field>
        </div>
        <PositionPicker value={p.positions} />
        <SectionTitle>Contact</SectionTitle>
        <Field label="Phone">
          <input name="phone" type="tel" defaultValue={c?.phone ?? ""} className={inputClass} />
        </Field>
        <Field label="Payment handle" hint="e.g. Venmo @name. Free text; ocaptain never moves money.">
          <input name="paymentHandle" defaultValue={c?.paymentHandle ?? ""} className={inputClass} />
        </Field>
        <label className="flex min-h-11 items-center gap-2 text-sm">
          <input
            type="checkbox"
            name="showPaymentHandle"
            defaultChecked={c?.showPaymentHandle}
            className="h-5 w-5 shrink-0 accent-accent"
          />
          Let {p.name}’s link show this, so people can pay them
        </label>
        <Field label="Notes">
          <textarea name="notes" rows={2} defaultValue={c?.notes ?? ""} className={`${inputClass} py-2`} />
        </Field>
        <div className="flex gap-2 *:flex-1">
          <CancelButton />
          <SubmitButton>Save</SubmitButton>
        </div>
      </ActionForm>
    </details>
  );
}

/**
 * Rarely needed, so folded (CLAUDE.md "Keep screens simple"): merge a second row for the same human into this
 * one (merge_people, ADR 0023). This person is kept; to keep the other one, merge from their page.
 */
async function MoreOptions({ p, ctx }: { p: PersonDetail; ctx: CommandContext }) {
  const others = (await read(ctx, listPeople, { includeArchived: true })).filter((o) => o.id !== p.id);
  if (!others.length) return null;
  return (
    <details className="rounded-2xl border border-line bg-surface px-4 py-1">
      <summary className="flex min-h-12 cursor-pointer items-center font-semibold">More options</summary>
      <div className="flex flex-col gap-3 pb-4 text-sm">
        <SectionTitle id="merge">On the list twice?</SectionTitle>
        <p className="text-ink-2">
          Merge the other one into {p.name}: their games, money and links move here, then the other one goes.
        </p>
        <ConfirmForm
          action={mergePeopleAction}
          hidden={{ keep: p.id }}
          startLabel="Merge…"
          confirmLabel={`Merge into ${p.name}`}
          tone="warn"
        >
          <Field label={`Same person as ${p.name}`}>
            <select name="duplicate" required defaultValue="" className={selectClass}>
              <option value="" disabled>
                Pick the other one
              </option>
              {others.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                  {o.archived ? " (archived)" : ""}
                </option>
              ))}
            </select>
          </Field>
        </ConfirmForm>
        <HowThisWorks>
          <p>
            {p.name}’s name and details stay; anything blank here is filled from the other one. To keep the other name,
            merge from their page instead.
          </p>
          <p>
            Where both answered for the same game, the later answer stays. What they owe moves exactly as it is, paid or
            not. If both had a share of one cost, it becomes one line with both amounts; re-split it after if they
            should pay once.
          </p>
          <p>
            Two people who each signed in with their own account can’t be merged. You’ll see everything that moves
            before anything changes. A merge can’t be undone.
          </p>
        </HowThisWorks>
      </div>
    </details>
  );
}

/**
 * Their player link and account in one place (DESIGN §4, ADR 0011; complexity review §3.4). Optional: every
 * screen works without one. Never shows which account.
 */
async function PrivateLinkCard({ p, ctx }: { p: PersonView; ctx: CommandContext }) {
  const link = p.hasPlayerLink ? await read(ctx, getPlayerLink, { person: p.id }) : null;
  const url = link?.links[0]?.url;
  return (
    <Card aria-labelledby="private-link" className="flex flex-col gap-3 text-sm">
      <SectionTitle id="private-link" aside={url ? "On" : "Off"}>
        Private link
      </SectionTitle>
      <p className="text-ink-2">
        {p.name}’s own page with their games and what they owe, no login. Send it only to {p.name}.
      </p>
      {url ? (
        <CopyLink url={url} label={`${p.name}’s player link`} />
      ) : (
        <ConfirmForm
          action={issuePlayerLinkAction}
          hidden={{ personId: p.id, oneStep: "1" }}
          startLabel="Turn on private link"
          confirmLabel="Turn on"
        />
      )}
      {(url || p.hasAccount) && (
        <details className="border-t border-line pt-1">
          <summary className="flex min-h-11 cursor-pointer items-center font-semibold">
            More{p.hasAccount ? <span className="font-normal text-muted">&nbsp;· account linked</span> : null}
          </summary>
          <div className="flex flex-col gap-3 pb-1">
            {url && (
              <a
                href={url}
                target="_blank"
                rel="noreferrer"
                className="inline-flex min-h-11 items-center font-semibold text-accent underline-offset-4 hover:underline"
              >
                See what {p.name} sees
              </a>
            )}
            <AccountState p={p} />
            {url && (
              <>
                <p className="text-ink-2">Anyone with the link can answer for {p.name}. If it leaked, replace it.</p>
                <ConfirmForm
                  action={issuePlayerLinkAction}
                  hidden={{ personId: p.id }}
                  startLabel="Replace link…"
                  confirmLabel="Replace link"
                  note="Send them the new one; ocaptain won’t message anyone."
                >
                  {p.hasAccount && <UnlinkChoice name={p.name} />}
                </ConfirmForm>
                <ConfirmForm
                  action={revokePlayerLinkAction}
                  hidden={{ personId: p.id }}
                  startLabel="Turn off link…"
                  confirmLabel="Turn off link"
                  tone="warn"
                >
                  {p.hasAccount && <UnlinkChoice name={p.name} />}
                </ConfirmForm>
              </>
            )}
          </div>
        </details>
      )}
    </Card>
  );
}

/** Who signs in as this person, if anyone (ADR 0011). "This is me" lives on the People page's "Playing too?". */
function AccountState({ p }: { p: PersonView }) {
  if (!p.hasAccount)
    return (
      <p className="text-ink-2">
        No account. {p.name} can keep their games on one from any of the crew’s links; it’s optional.
      </p>
    );
  return (
    <div className="flex flex-col gap-2 border-t border-line pt-2">
      <p className="text-ink-2">
        <span className="font-semibold text-ink">Account linked.</span>{" "}
        {p.isYou ? "This is you. Your games are in My games." : `${p.name} signs in to see their games and answer.`}
      </p>
      <ActionForm action={unlinkAccountAction}>
        <input type="hidden" name="personId" value={p.id} />
        <SubmitButton className={btn.secondary} pendingLabel="Unlinking…">
          {p.isYou ? "This isn’t me" : "Unlink account"}
        </SubmitButton>
      </ActionForm>
    </div>
  );
}

/**
 * What they say on their own profile (ADR 0017): "happy to sub", and positions as a suggestion the captain
 * may take (an undoable edit). The crew's ranking stays theirs until then.
 */
function ProfileHint({ p, profile }: { p: PersonDetail; profile: NonNullable<PersonDetail["profile"]> }) {
  const differs = profile.positions.length > 0 && profile.positions.join() !== p.positions.join();
  if (!differs && !profile.openToSub) return null;
  return (
    <Card aria-labelledby="profile" className="flex flex-col gap-2 text-sm">
      <SectionTitle id="profile">{p.name}’s profile</SectionTitle>
      {profile.openToSub && (
        <p>
          <strong>Happy to sub</strong>
          {profile.subNote ? `: “${profile.subNote}”` : ""}
        </p>
      )}
      {differs && (
        <form action={takeProfilePositionsAction} className="flex flex-wrap items-center justify-between gap-2">
          <input type="hidden" name="personId" value={p.id} />
          {profile.positions.map((x) => (
            <input key={x} type="hidden" name="positions" value={x} />
          ))}
          <span className="text-ink-2">
            Says they play <strong className="text-ink">{profile.positions.join(", ")}</strong>
            {p.positions.length ? ` (you have ${p.positions.join(", ")})` : ""}
          </span>
          <button className={btn.secondary}>Use these</button>
        </form>
      )}
    </Card>
  );
}

/** A leaked link may have been claimed by someone else: let the organizer cut that too. */
function UnlinkChoice({ name }: { name: string }) {
  return (
    <label className="flex min-h-11 items-start gap-2 text-sm">
      <input type="checkbox" name="unlinkAccount" className="mt-0.5 h-5 w-5 shrink-0 accent-accent" />
      <span>
        Also unlink the account that signed in as {name}
        <span className="block text-[13px] text-muted">
          Do this if the link leaked and that account might not be {name}.
        </span>
      </span>
    </label>
  );
}

/** What they owe and their recent games (DESIGN §6 "history, owed"); Money's "Who owes" links here. */
function HistoryCard({ p }: { p: PersonDetail }) {
  const chargeHref = (o: { kind: "event" | "series"; id: string }) =>
    o.kind === "event" ? `/events/${o.id}/money` : `/series/${o.id}/money`;
  return (
    <Card aria-labelledby="history" className="flex flex-col gap-2 text-sm">
      <SectionTitle id="history" aside={p.owes.totalCents > 0 ? `owes ${p.owes.total}` : "owes nothing"}>
        Games and money
      </SectionTitle>
      {p.owes.charges.length > 0 && (
        <ul className="flex flex-col">
          {p.owes.charges.map((c) => (
            <li key={c.chargeId}>
              <Link
                href={chargeHref(c.owner)}
                className="-mx-2 flex min-h-11 items-center justify-between gap-2 rounded-xl px-2 hover:bg-ground"
              >
                <span>{c.title}</span>
                <span className="font-semibold text-warn-ink">{c.amount}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {p.recentGames.length > 0 ? (
        <ul className="flex flex-col border-t border-line pt-1">
          {p.recentGames.map((g) => (
            <li key={g.eventId}>
              <Link
                href={`/events/${g.eventId}`}
                className="-mx-2 flex min-h-11 items-center justify-between gap-2 rounded-xl px-2 hover:bg-ground"
              >
                <span className="min-w-0">
                  <span className="font-medium">{g.title}</span>
                  <span className="block text-[13px] text-muted">
                    {g.when}
                    {g.upcoming ? " · upcoming" : ""}
                    {g.cancelled ? " · cancelled" : ""}
                  </span>
                </span>
                <span className="shrink-0 text-[13px] font-semibold text-ink-2">{STATUS_LABEL[g.status]}</span>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-muted">No games in the last two months.</p>
      )}
    </Card>
  );
}
