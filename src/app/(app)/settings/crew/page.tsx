import type { Metadata } from "next";
import Link from "next/link";
import { updateCrewAction } from "@/app/actions";
import { CrewScope } from "@/app/_ui/CrewScope";
import { CrewColorField, EmojiField } from "@/app/_ui/LookFields";
import { TimezoneField } from "@/app/_ui/TimezoneField";
import { ActionForm, CancelButton, SubmitButton } from "@/app/_ui/forms";
import { btn, Card, Field, inputClass } from "@/app/_ui/ui";
import { getCrew } from "@/core/commands";
import { read } from "@/lib/run";
import { requireCrew } from "@/lib/session";
import { SettingsSubPage } from "../parts";

export const metadata: Metadata = { title: "Crew" };

export default function CrewSettings() {
  return (
    <SettingsSubPage title="Crew">
      <CrewContent />
    </SettingsSubPage>
  );
}

/** The crew's name, look (ADR 0015) and time zone. */
async function CrewContent() {
  const session = await requireCrew();
  const { ctx, crew } = session;
  const info = await read(ctx, getCrew, {});
  return (
    <CrewScope session={session} tag="below">
      <div className="flex flex-col gap-4 px-4">
        <Card className="flex flex-col gap-3 text-sm">
          <ActionForm action={updateCrewAction} draft={`crew:${crew.crewId}`}>
            <Field label="Name">
              <input name="name" required defaultValue={info.name} className={inputClass} />
            </Field>
            <EmojiField
              name="emoji"
              label="Crew emoji"
              hint="One emoji, shown by the crew name and on links. Empty = 🏐."
              defaultValue={info.emoji}
              placeholder="🏐"
            />
            <CrewColorField defaultValue={info.color} />
            <TimezoneField
              defaultValue={info.timezone}
              hint="Games keep their moment, so local times shift. Check upcoming games after."
            />
            <div className="flex gap-2 *:flex-1">
              <CancelButton />
              <SubmitButton className={btn.secondary}>Save crew settings</SubmitButton>
            </div>
          </ActionForm>
        </Card>
        <p className="px-1 text-sm text-ink-2">
          {info.currency} · {info.playerLinks} of {info.people} people have a private link, {info.accounts} an account
          (each on their{" "}
          <Link href="/people" className="underline underline-offset-4">
            person page
          </Link>
          ).
        </p>
      </div>
    </CrewScope>
  );
}
