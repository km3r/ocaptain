import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { addMeAction, createPersonAction } from "@/app/actions";
import { CrewScope } from "@/app/_ui/CrewScope";
import { Dismissible } from "@/app/_ui/Dismissible";
import { ActionForm, SubmitButton } from "@/app/_ui/forms";
import { PositionPicker } from "@/app/_ui/PositionPicker";
import { btn, Card, Empty, Field, inputClass, PageHeader, SectionTitle, selectClass, Skeleton } from "@/app/_ui/ui";
import { getMoneySummary, listPeople, type PersonView } from "@/core/commands";
import { read } from "@/lib/run";
import { requireCrew } from "@/lib/session";
import { PeopleList } from "./PeopleList";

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
  const session = await requireCrew();
  const { ctx, user } = session;
  const [people, money] = await Promise.all([
    read(ctx, listPeople, { includeArchived: true }),
    read(ctx, getMoneySummary, {}),
  ]);
  const owed = new Map(money.byPerson.map((p) => [p.personId, p.owes]));
  const active = people.filter((p) => !p.archived);
  const archived = people.filter((p) => p.archived);
  const me = people.find((p) => p.isYou);
  return (
    <CrewScope session={session} tag="below">
      <div className="flex flex-col gap-4 px-4">
        {!me && (
          <Dismissible id={`add-me:${session.crew.crewId}`} label="I don’t play: hide this">
            <AddMe name={user.name} people={active} />
          </Dismissible>
        )}
        <Card className="p-2">
          {active.length ? (
            <PeopleList
              people={active.map((p) => ({
                id: p.id,
                name: p.name,
                nickname: p.nickname,
                positions: p.positions,
                isYou: p.isYou,
                owes: owed.get(p.id) ?? null,
              }))}
            />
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
    </CrewScope>
  );
}

/** The captain plays too (ADR 0011): one tap adds them, or marks the person who is already them. */
function AddMe({ name, people }: { name: string; people: PersonView[] }) {
  const free = people.filter((p) => !p.hasAccount);
  const same = free.find((p) => p.name.toLocaleLowerCase() === name.toLocaleLowerCase());
  return (
    <Card id="add-me" aria-labelledby="add-me-title" className="flex flex-col gap-3">
      <SectionTitle id="add-me-title">Playing too?</SectionTitle>
      <p className="text-sm text-ink-2">
        Add yourself so you can be RSVP’d, put in lineups and split costs like anyone, and see your games in My games.
      </p>
      <ActionForm action={addMeAction}>
        {free.length > 0 && (
          <Field label="Who are you on the list?">
            <select name="person" defaultValue={same?.id ?? ""} className={selectClass}>
              <option value="">Add me as {name}</option>
              {free.map((p) => (
                <option key={p.id} value={p.id}>
                  I’m {p.name}
                </option>
              ))}
            </select>
          </Field>
        )}
        <SubmitButton className={btn.accent} pendingLabel="Adding…">
          Add me
        </SubmitButton>
      </ActionForm>
    </Card>
  );
}
