import type { Metadata } from "next";
import { Suspense } from "react";
import { CrewScope } from "@/app/_ui/CrewScope";
import { TabHeader } from "@/app/_ui/TabHeader";
import { timeAgo } from "@/app/_ui/time";
import { Skeleton } from "@/app/_ui/ui";
import { getCrew, listActivity, listVenues } from "@/core/commands";
import { read } from "@/lib/run";
import { requireCrew } from "@/lib/session";
import { SettingsRow } from "./parts";

export const metadata: Metadata = { title: "Settings" };

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/**
 * Settings as a short list of rows, like a phone's (complexity review 2026-12-09 §4.1). Each row opens a
 * sub-page and says in one line what's there.
 */
export default function Settings() {
  return (
    <>
      <TabHeader title="Settings" />
      <Suspense fallback={<Skeleton rows={3} heading={false} />}>
        <SettingsContent />
      </Suspense>
    </>
  );
}

async function SettingsContent() {
  const session = await requireCrew();
  const { ctx, user } = session;
  const [info, venues, activity] = await Promise.all([
    read(ctx, getCrew, {}),
    read(ctx, listVenues, {}),
    read(ctx, listActivity, { limit: 1 }),
  ]);
  const last = activity.entries[0];
  const invites = info.playerInvites.length;
  const group = "flex flex-col divide-y divide-line overflow-hidden rounded-2xl border border-line bg-surface";
  return (
    <CrewScope session={session} tag={false}>
      <div className="flex flex-col gap-4 px-4">
        <ul aria-label="Crew settings" className={group}>
          <SettingsRow
            href="/settings/crew"
            title="Crew"
            summary={`${info.emoji ?? "🏐"} ${info.name} · ${info.timezone.replaceAll("_", " ")}`}
          />
          <SettingsRow
            href="/settings/captains"
            title="Captains"
            summary={
              count(info.organizers.length, "captain") +
              (info.openInvites?.length ? ` · ${count(info.openInvites.length, "unused invite")}` : "")
            }
          />
          <SettingsRow
            href="/settings/venues"
            title="Venues"
            summary={venues.length ? count(venues.length, "venue") : "None yet: add where you play"}
          />
          <SettingsRow
            href="/settings/links"
            title="Links and notifications"
            summary={`The crew link · notifications to players${info.push.people ? ` (${info.push.people} on)` : ""}`}
          />
        </ul>
        <ul aria-label="More settings" className={group}>
          <SettingsRow href="/settings/account" title="Your account" summary={user.email} />
          <SettingsRow
            href="/settings/advanced"
            title="Advanced"
            summary={invites ? `Agents · ${count(invites, "invite")} waiting` : "Agents · people you’ve played with"}
          />
          <SettingsRow
            href="/activity"
            title="Activity"
            summary={last ? `Last change ${timeAgo(last.at, activity.asOf)}, with Undo` : "Every change, with Undo"}
          />
        </ul>
        <ul aria-label="Help" className={group}>
          <SettingsRow href="/settings/help" title="Help" summary="How ocaptain works, topic by topic" />
        </ul>
      </div>
    </CrewScope>
  );
}
