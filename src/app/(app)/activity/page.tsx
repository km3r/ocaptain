import type { Metadata } from "next";
import { Suspense } from "react";
import { ActivityLine } from "@/app/_ui/ActivityLine";
import { CrewScope } from "@/app/_ui/CrewScope";
import { MarkSeen } from "@/app/_ui/MarkSeen";
import { timeAgo } from "@/app/_ui/time";
import { Card, Empty, PageHeader, Skeleton } from "@/app/_ui/ui";
import { listActivity } from "@/core/commands";
import { COOKIES } from "@/lib/cookie-names";
import { read } from "@/lib/run";
import { requireCrew } from "@/lib/session";

export const metadata: Metadata = { title: "Activity" };

/** Every change, by people and agents, with Undo (Settings → Activity, and Home's "new changes" banner). */
export default function Activity() {
  return (
    <>
      <PageHeader title="Activity" back={{ href: "/", label: "This week" }} />
      <Suspense fallback={<Skeleton rows={4} />}>
        <ActivityContent />
      </Suspense>
    </>
  );
}

async function ActivityContent() {
  const session = await requireCrew();
  const activity = await read(session.ctx, listActivity, { limit: 100 });
  return (
    <CrewScope session={session} tag="below">
      <MarkSeen cookie={COOKIES.seen} crewId={session.crew.crewId} cursor={activity.cursor} />
      <div className="px-4">
        <Card className="flex flex-col gap-2">
          {activity.entries.length ? (
            <ul className="flex flex-col divide-y divide-line">
              {activity.entries.map((a) => (
                <li key={a.id} className="py-1.5">
                  <ActivityLine a={a} ago={timeAgo(a.at, activity.asOf)} />
                </li>
              ))}
            </ul>
          ) : (
            <Empty>Nothing yet. Changes made here or by an agent show up with Undo.</Empty>
          )}
        </Card>
      </div>
    </CrewScope>
  );
}
