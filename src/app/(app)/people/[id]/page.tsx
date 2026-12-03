import type { Metadata } from "next";
import { Suspense } from "react";
import { archivePersonAction, updatePersonAction } from "@/app/actions";
import { ActionForm, SubmitButton } from "@/app/_ui/forms";
import { PositionPicker } from "@/app/_ui/PositionPicker";
import { btn, Card, Field, inputClass, PageHeader, SectionTitle, Skeleton } from "@/app/_ui/ui";
import { getPerson } from "@/core/commands";
import { read } from "@/lib/run";
import { requireCrew } from "@/lib/session";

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
  const { ctx } = await requireCrew();
  const p = await read(ctx, getPerson, { person: id });
  const c = p.contact;
  return (
    <>
      <PageHeader
        title={p.name}
        back={{ href: "/people", label: "People" }}
        eyebrow={p.archived ? "Archived" : undefined}
      />
      <div className="flex flex-col gap-4 px-4">
        <Card className="flex flex-col gap-3">
          <ActionForm action={updatePersonAction}>
            <input type="hidden" name="personId" value={p.id} />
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
            <SubmitButton>Save</SubmitButton>
          </ActionForm>
        </Card>
        <form action={archivePersonAction} className="px-1">
          <input type="hidden" name="personId" value={p.id} />
          <input type="hidden" name="archived" value={p.archived ? "false" : "true"} />
          <button className={p.archived ? btn.secondary : btn.warn}>{p.archived ? "Restore" : "Archive"}</button>
          <p className="mt-2 text-xs text-muted">
            Archiving hides {p.name} from lists but keeps their history and money.
          </p>
        </form>
      </div>
    </>
  );
}
