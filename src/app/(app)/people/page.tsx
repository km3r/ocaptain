import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { createPersonAction } from "@/app/actions";
import { ActionForm, SubmitButton } from "@/app/_ui/forms";
import { PositionPicker } from "@/app/_ui/PositionPicker";
import { Card, Chevron, Empty, Field, inputClass, PageHeader, SectionTitle, Skeleton } from "@/app/_ui/ui";
import { listPeople } from "@/core/commands";
import { read } from "@/lib/run";
import { requireCrew } from "@/lib/session";

export const metadata: Metadata = { title: "People" };

export default function People() {
  return (
    <>
      <PageHeader title="People" />
      <Suspense fallback={<Skeleton />}>
        <PeopleContent />
      </Suspense>
    </>
  );
}

async function PeopleContent() {
  const { ctx } = await requireCrew();
  const people = await read(ctx, listPeople, { includeArchived: true });
  const active = people.filter((p) => !p.archived);
  const archived = people.filter((p) => p.archived);
  return (
    <div className="flex flex-col gap-4 px-4">
      <Card className="p-2">
        {active.length ? (
          <ul>
            {active.map((p) => (
              <li key={p.id}>
                <Link
                  href={`/people/${p.id}`}
                  className="flex min-h-12 items-center gap-3 rounded-xl px-2 py-1.5 hover:bg-ground"
                >
                  <span className="flex-1">
                    <span className="font-semibold">{p.name}</span>
                    {p.nickname && <span className="text-muted"> “{p.nickname}”</span>}
                    <span className="block text-[13px] text-muted">{p.positions.join(" / ") || "Any position"}</span>
                  </span>
                  <span className="text-muted">
                    <Chevron />
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <Empty>No players yet. Add your first below.</Empty>
        )}
      </Card>

      <Card aria-labelledby="add-person" className="flex flex-col gap-3">
        <SectionTitle id="add-person">Add a player</SectionTitle>
        <ActionForm action={createPersonAction} resetOnOk>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Name">
              <input name="name" required className={inputClass} />
            </Field>
            <Field label="Nickname">
              <input name="nickname" className={inputClass} />
            </Field>
          </div>
          <PositionPicker />
          <SubmitButton>Add player</SubmitButton>
        </ActionForm>
      </Card>

      {archived.length > 0 && (
        <details className="px-1 text-sm">
          <summary className="min-h-11 cursor-pointer py-2 font-semibold text-ink-2">
            Archived ({archived.length})
          </summary>
          <ul className="flex flex-col">
            {archived.map((p) => (
              <li key={p.id}>
                <Link
                  href={`/people/${p.id}`}
                  className="flex min-h-11 items-center underline-offset-4 hover:underline"
                >
                  {p.name}
                </Link>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
