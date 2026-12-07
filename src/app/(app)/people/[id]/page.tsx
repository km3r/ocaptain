import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import {
  addMeAction,
  archivePersonAction,
  issuePlayerLinkAction,
  revokePlayerLinkAction,
  takeProfilePositionsAction,
  unlinkAccountAction,
  updatePersonAction,
} from "@/app/actions";
import { CrewScope } from "@/app/_ui/CrewScope";
import { ConfirmForm } from "@/app/_ui/ConfirmForm";
import { CopyText } from "@/app/_ui/CopyText";
import { STATUS_LABEL } from "@/app/_ui/status";
import { ActionForm, CancelButton, SubmitButton } from "@/app/_ui/forms";
import { PositionPicker } from "@/app/_ui/PositionPicker";
import { btn, Card, Field, inputClass, PageHeader, SectionTitle, Skeleton } from "@/app/_ui/ui";
import {
  getCrew,
  getPerson,
  getPlayerLink,
  type CommandContext,
  type PersonDetail,
  type PersonView,
} from "@/core/commands";
import { read } from "@/lib/run";
import { requireCrewAt } from "@/lib/session";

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
  const c = p.contact;
  return (
    <CrewScope session={session}>
      <PageHeader
        title={p.name}
        back={{ href: "/people", label: "People" }}
        eyebrow={p.archived ? "Archived" : undefined}
      />
      <div className="flex flex-col gap-4 px-4">
        <HistoryCard p={p} />
        {p.profile && <ProfileHint p={p} profile={p.profile} />}
        <Card className="flex flex-col gap-3">
          <ActionForm action={updatePersonAction} draft={`person:${p.id}`}>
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
                className="h-5 w-5 accent-accent"
              />
              Show the payment handle on player links
            </label>
            <Field label="Notes">
              <textarea name="notes" rows={2} defaultValue={c?.notes ?? ""} className={`${inputClass} py-2`} />
            </Field>
            <div className="flex gap-2 *:flex-1">
              <CancelButton />
              <SubmitButton>Save</SubmitButton>
            </div>
          </ActionForm>
        </Card>
        {!p.archived && <PlayerLinkCard p={p} ctx={ctx} />}
        {!p.archived && <AccountCard p={p} ctx={ctx} />}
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

/** Player link (DESIGN §4): optional; every screen works without one. */
async function PlayerLinkCard({ p, ctx }: { p: PersonView; ctx: CommandContext }) {
  const [crew, link] = await Promise.all([
    read(ctx, getCrew, {}),
    p.hasPlayerLink ? read(ctx, getPlayerLink, { person: p.id }) : null,
  ]);
  const url = link?.links[0]?.url;
  const answers =
    crew.rsvpMode === "players"
      ? `${p.name} can answer for any event unless a series or event says organizers record RSVPs.`
      : `${p.name} can answer only where a series or event is set to “Players answer”. Elsewhere it shows what you’ve recorded.`;
  return (
    <Card aria-labelledby="player-link" className="flex flex-col gap-3">
      <SectionTitle id="player-link" aside={url ? "On" : "Off"}>
        Player link
      </SectionTitle>
      <p className="text-sm text-ink-2">
        A private page with {p.name}’s games and what they owe. No login. {answers}
      </p>
      {url ? (
        <>
          <CopyText text={url} label={`${p.name}’s player link`} copyLabel="Copy link" rows={3} />
          <p className="text-sm">
            <a
              href={url}
              target="_blank"
              rel="noreferrer"
              className="font-semibold text-accent underline-offset-4 hover:underline"
            >
              See what {p.name} sees
            </a>
            <span className="text-muted"> · send it only to {p.name}; anyone with it can answer for them.</span>
          </p>
          <details className="flex flex-col gap-3 border-t border-line pt-2">
            <summary className="flex min-h-11 cursor-pointer items-center text-sm font-semibold">
              Replace or turn off
            </summary>
            <div className="flex flex-col gap-3">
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
            </div>
          </details>
        </>
      ) : (
        <ConfirmForm
          action={issuePlayerLinkAction}
          hidden={{ personId: p.id, oneStep: "1" }}
          startLabel="Create player link"
          confirmLabel="Create link"
        />
      )}
    </Card>
  );
}

/** Accounts on people (ADR 0011): who signs in as this person. Never shows which account. */
async function AccountCard({ p, ctx }: { p: PersonView; ctx: CommandContext }) {
  const crew = await read(ctx, getCrew, {});
  return (
    <Card aria-labelledby="account" className="flex flex-col gap-3 text-sm">
      <SectionTitle id="account" aside={p.hasAccount ? "Linked" : "None"}>
        Account
      </SectionTitle>
      {p.hasAccount ? (
        <>
          <p className="text-ink-2">
            {p.isYou
              ? "This is you. Your games are in My games."
              : `${p.name} signs in to see their games and answer, like on a player link.`}
          </p>
          <ActionForm action={unlinkAccountAction}>
            <input type="hidden" name="personId" value={p.id} />
            <SubmitButton className={btn.secondary} pendingLabel="Unlinking…">
              {p.isYou ? "This isn’t me" : "Unlink account"}
            </SubmitButton>
          </ActionForm>
        </>
      ) : (
        <>
          <p className="text-ink-2">
            Players can keep their games on an account from their player link. Optional; links keep working.
          </p>
          {!crew.you.personId && (
            <ActionForm action={addMeAction}>
              <input type="hidden" name="person" value={p.id} />
              <SubmitButton className={btn.secondary} pendingLabel="Saving…">
                This is me
              </SubmitButton>
            </ActionForm>
          )}
        </>
      )}
    </Card>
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
