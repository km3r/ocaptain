import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import * as s from "@/db/schema";
import { setup } from "./commands/testing";
import { crossCrewRows } from "./integrity";
import { housekeeping } from "./maintenance";

let t: Awaited<ReturnType<typeof setup>>;
beforeEach(async () => {
  t = await setup();
});

async function otherCrew() {
  const [crew] = await t.db.insert(s.crews).values({ name: "Other", timezone: "UTC" }).returning();
  if (!crew) throw new Error("no crew");
  const [person] = await t.db.insert(s.people).values({ crewId: crew.id, name: "Stranger" }).returning();
  const [venue] = await t.db.insert(s.venues).values({ crewId: crew.id, name: "Far Gym" }).returning();
  if (!person || !venue) throw new Error("no rows");
  return { crew, person, venue };
}

describe("crossCrewRows", () => {
  it("finds nothing in the demo crew", async () => {
    expect(await crossCrewRows(t.db)).toEqual([]);
  });

  it("names each relation that joins two crews, with the offending keys", async () => {
    const { person, venue } = await otherCrew();
    await t.db
      .insert(s.rsvps)
      .values({ eventId: t.seeded.thursdayId, personId: person.id, status: "in", setBy: "organizer" });
    const [charge] = await t.db
      .insert(s.charges)
      .values({
        crewId: t.seeded.crewId,
        eventId: t.seeded.thursdayId,
        label: "Court",
        splitKind: "even",
        splitOver: "attendees",
        totalCents: 100,
      })
      .returning();
    if (!charge) throw new Error("no charge");
    await t.db.insert(s.chargeShares).values({ chargeId: charge.id, personId: person.id, amountCents: 100 });
    await t.db.insert(s.activity).values({
      crewId: t.seeded.crewId,
      actorKind: "player",
      actorPersonId: person.id,
      command: "set_my_rsvp",
      input: {},
      summary: "x",
    });
    await t.db.update(s.events).set({ venueId: venue.id }).where(eq(s.events.id, t.seeded.thursdayId));

    const found = await crossCrewRows(t.db);
    expect(found.map((f) => f.check).sort()).toEqual([
      "activity: acting person",
      "charge_shares: charge and person",
      "events: series or venue",
      "rsvps: event and person",
    ]);
    expect(found.find((f) => f.check.startsWith("rsvps"))?.rows).toEqual([`${t.seeded.thursdayId}/${person.id}`]);
  });

  it("is part of the daily housekeeping report", async () => {
    expect((await housekeeping(t.db)).crossCrew).toEqual([]);
    const { person } = await otherCrew();
    await t.db
      .insert(s.rsvps)
      .values({ eventId: t.seeded.thursdayId, personId: person.id, status: "in", setBy: "organizer" });
    expect((await housekeeping(t.db)).crossCrew).toHaveLength(1);
  });
});
