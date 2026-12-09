import type { Metadata } from "next";
import { CrewScope } from "@/app/_ui/CrewScope";
import { getCrew } from "@/core/commands";
import { read } from "@/lib/run";
import { requireCrew } from "@/lib/session";
import { Captains } from "../Captains";
import { SettingsSubPage } from "../parts";

export const metadata: Metadata = { title: "Captains" };

export default function CaptainsSettings() {
  return (
    <SettingsSubPage title="Captains">
      <CaptainsContent />
    </SettingsSubPage>
  );
}

async function CaptainsContent() {
  const session = await requireCrew();
  const info = await read(session.ctx, getCrew, {});
  return (
    <CrewScope session={session} tag="below">
      <div className="flex flex-col gap-4 px-4">
        <Captains info={info} />
      </div>
    </CrewScope>
  );
}
