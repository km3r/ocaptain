import Link from "next/link";
import {
  inviteCoCaptainAction,
  removeCoCaptainAction,
  revokeInviteAction,
  transferOwnershipAction,
} from "@/app/actions";
import { ConfirmForm } from "@/app/_ui/ConfirmForm";
import { btn, Card, SectionTitle } from "@/app/_ui/ui";
import type { CrewView } from "@/core/commands";

const ROLE = { owner: "Captain (owner)", organizer: "Co-captain" } as const;

/** Captains and co-captains (ADR 0011): who runs the crew, invites, and leaving. */
export function Captains({ info }: { info: CrewView }) {
  const owner = info.you.role === "owner";
  const invitesBy = (id: string) => info.openInvites?.filter((i) => i.invitedById === id).length ?? 0;
  const day = (iso: string) =>
    new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: info.timezone });
  return (
    <Card aria-labelledby="captains" className="flex flex-col gap-3 text-sm">
      <SectionTitle id="captains" aside={info.you.role ? `you're ${owner ? "the owner" : "a co-captain"}` : undefined}>
        Captains
      </SectionTitle>
      <ul className="flex flex-col divide-y divide-line">
        {info.organizers.map((o) => (
          <li key={o.id} className="flex flex-col gap-2 py-2">
            <div className="flex min-h-11 items-center justify-between gap-2">
              <span>
                <span className="font-semibold">{o.name}</span>
                {o.isYou && <span className="text-muted"> (you)</span>}
                {o.email && <span className="block text-[13px] text-muted">{o.email}</span>}
              </span>
              <span className="text-[13px] font-semibold text-ink-2">{ROLE[o.role]}</span>
            </div>
            {o.role !== "owner" && owner && (
              <details>
                <summary className="flex min-h-11 cursor-pointer items-center text-[13px] font-semibold text-ink-2">
                  Manage {o.name}
                </summary>
                <div className="flex flex-col gap-3 pb-1">
                  <ConfirmForm
                    action={transferOwnershipAction}
                    hidden={{ organizer: o.id }}
                    startLabel={`Make ${o.name} the owner…`}
                    confirmLabel={`Hand the crew to ${o.name}`}
                  />
                  <ConfirmForm
                    action={removeCoCaptainAction}
                    hidden={{ organizer: o.id }}
                    startLabel="Remove…"
                    confirmLabel={`Remove ${o.name}`}
                    tone="warn"
                  >
                    <InvitesChoice count={invitesBy(o.id)} who={o.name} />
                  </ConfirmForm>
                </div>
              </details>
            )}
            {o.role !== "owner" && o.isYou && (
              <details>
                <summary className="flex min-h-11 cursor-pointer items-center text-[13px] font-semibold text-ink-2">
                  Leave the crew
                </summary>
                <ConfirmForm
                  action={removeCoCaptainAction}
                  hidden={{ organizer: o.id }}
                  startLabel="Leave…"
                  confirmLabel="Leave the crew"
                  tone="warn"
                >
                  <InvitesChoice count={invitesBy(o.id)} who="you" />
                </ConfirmForm>
              </details>
            )}
            {o.role === "owner" && o.isYou && info.organizers.length === 1 && (
              <p className="text-[13px] text-muted">To step down, invite a co-captain and make them the owner.</p>
            )}
          </li>
        ))}
      </ul>

      {info.openInvites && info.openInvites.length > 0 && (
        <div className="flex flex-col gap-1 border-t border-line pt-3">
          <h3 className="font-semibold">Unused invites</h3>
          <ul className="flex flex-col">
            {info.openInvites.map((i) => (
              <li key={i.id} className="flex min-h-11 items-center justify-between gap-2 text-ink-2">
                <span>
                  From {i.invitedBy ?? "an organizer"} · works until {day(i.expiresAt)}
                </span>
                <form action={revokeInviteAction}>
                  <input type="hidden" name="inviteId" value={i.id} />
                  <button className={btn.quiet}>Turn off</button>
                </form>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="flex flex-col gap-2 border-t border-line pt-3">
        <p className="text-ink-2">
          Co-captains can do everything you can, except remove other co-captains. Invite them with a one-time link.
        </p>
        <ConfirmForm
          action={inviteCoCaptainAction}
          hidden={{}}
          startLabel="Invite a co-captain…"
          confirmLabel="Make invite link"
          note="Send it only to your co-captain. ocaptain won’t message anyone."
          secretLabel="Co-captain invite link"
        />
      </div>

      <p className="border-t border-line pt-3 text-ink-2">
        {info.you.personId ? (
          <>
            You’re on the people list.{" "}
            <Link href="/me" className="font-semibold text-accent underline underline-offset-4">
              My games
            </Link>
          </>
        ) : (
          <>
            Playing too?{" "}
            <Link href="/people#add-me" className="font-semibold text-accent underline underline-offset-4">
              Add yourself to the people list
            </Link>
          </>
        )}
      </p>
    </Card>
  );
}

/** Removing or leaving: ask whether the invites that person made should keep working. */
function InvitesChoice({ count, who }: { count: number; who: string }) {
  if (count === 0) return null;
  const links = count === 1 ? "an unused invite link" : `${count} unused invite links`;
  return (
    <label className="flex min-h-11 items-start gap-2 text-sm">
      <input type="hidden" name="invitesChoice" value="1" />
      <input type="checkbox" name="cancelInvites" defaultChecked className="mt-0.5 h-5 w-5 shrink-0 accent-accent" />
      <span>
        Also turn off the {links} {who === "you" ? "you" : who} made.
        <span className="block text-[13px] text-muted">
          If they keep working, whoever opens one can join as a co-captain.
        </span>
      </span>
    </label>
  );
}
