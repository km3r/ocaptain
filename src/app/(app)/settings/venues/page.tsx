import type { Metadata } from "next";
import { createVenueAction, updateVenueAction } from "@/app/actions";
import { CrewScope } from "@/app/_ui/CrewScope";
import { ActionForm, CancelButton, SubmitButton } from "@/app/_ui/forms";
import { btn, Card, Empty, Field, inputClass, SectionTitle } from "@/app/_ui/ui";
import { listVenues } from "@/core/commands";
import { read } from "@/lib/run";
import { requireCrew } from "@/lib/session";
import { SettingsSubPage } from "../parts";

export const metadata: Metadata = { title: "Venues" };

export default function VenuesSettings() {
  return (
    <SettingsSubPage title="Venues">
      <VenuesContent />
    </SettingsSubPage>
  );
}

async function VenuesContent() {
  const session = await requireCrew();
  const venues = await read(session.ctx, listVenues, {});
  return (
    <CrewScope session={session} tag="below">
      <div className="flex flex-col gap-4 px-4">
        {venues.length === 0 ? (
          <Empty>No venues yet. Add the gyms and beaches you play at.</Empty>
        ) : (
          <Card aria-label="Your venues" className="py-1">
            <ul className="flex flex-col divide-y divide-line text-sm">
              {venues.map((v) => (
                <li key={v.id} className="flex flex-col py-2">
                  <span className="font-semibold">{v.name}</span>
                  {v.address && <span className="text-muted">{v.address}</span>}
                  {v.notes && <span className="text-ink-2">{v.notes}</span>}
                  <details>
                    <summary
                      aria-label={`Edit ${v.name}`}
                      className="flex min-h-11 cursor-pointer items-center text-[13px] font-semibold text-ink-2"
                    >
                      Edit
                    </summary>
                    <ActionForm action={updateVenueAction} draft={`venue:${v.id}`} className="pb-1">
                      <input type="hidden" name="venueId" value={v.id} />
                      <input type="hidden" name="version" value={v.version} />
                      <Field label="Name">
                        <input name="name" required maxLength={80} defaultValue={v.name} className={inputClass} />
                      </Field>
                      <Field label="Address">
                        <input name="address" maxLength={200} defaultValue={v.address ?? ""} className={inputClass} />
                      </Field>
                      <Field label="Map link">
                        <input
                          name="mapUrl"
                          type="url"
                          placeholder="https://"
                          defaultValue={v.mapUrl ?? ""}
                          className={inputClass}
                        />
                      </Field>
                      <Field label="Court notes">
                        <textarea
                          name="notes"
                          rows={2}
                          maxLength={1000}
                          defaultValue={v.notes ?? ""}
                          className={`${inputClass} py-2`}
                        />
                      </Field>
                      <div className="flex gap-2 *:flex-1">
                        <CancelButton />
                        <SubmitButton className={btn.secondary}>Save {v.name}</SubmitButton>
                      </div>
                    </ActionForm>
                  </details>
                </li>
              ))}
            </ul>
          </Card>
        )}
        <Card aria-labelledby="new-venue" className="flex flex-col gap-3">
          <SectionTitle id="new-venue">Add a venue</SectionTitle>
          <ActionForm action={createVenueAction} resetOnOk>
            <Field label="New venue">
              <input name="name" required placeholder="Northside Gym" className={inputClass} />
            </Field>
            <Field label="Address">
              <input name="address" className={inputClass} />
            </Field>
            <Field label="Map link">
              <input name="mapUrl" type="url" placeholder="https://" className={inputClass} />
            </Field>
            <Field label="Court notes">
              <textarea
                name="notes"
                rows={2}
                maxLength={1000}
                placeholder="Court 3 is the bad one. Park on the street."
                className={`${inputClass} py-2`}
              />
            </Field>
            <SubmitButton className={btn.secondary}>Add venue</SubmitButton>
          </ActionForm>
        </Card>
      </div>
    </CrewScope>
  );
}
