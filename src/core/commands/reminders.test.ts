import { beforeEach, describe, expect, it } from "vitest";
import * as s from "@/db/schema";
import { getAttention } from "./feed";
import { claimPaid } from "./money";
import { NOW, setup } from "./testing";

let t: Awaited<ReturnType<typeof setup>>;
beforeEach(async () => {
  t = await setup();
});

describe("get_attention reminder kinds (M5) and claims (M7)", () => {
  it("chases the Saturday pickup's silent invitees the night before, with the chat to post to", async () => {
    // Friday 8pm Chicago: RSVPs have closed, the game is tomorrow morning.
    const fri = new Date(NOW.getTime() + 2 * 86_400_000 + 8 * 3600_000);
    const { items } = await t.ok(t.ctx({ now: fri }), getAttention, {});
    const item = items.find((i) => i.kind === "maybes_pending" && i.eventId === t.seeded.pickupId);
    expect(item).toMatchObject({
      title: "Saturday 4s: 3 haven't said yes or no",
      suggestedTools: ["draft_chat_update", "set_rsvps"],
    });
    expect(item?.detail).toBe("No answer: Alex, Lena, Sam.");
  });

  it('surfaces a player\'s "I sent it" for the organizer to check', async () => {
    const entry = (await t.db.select().from(s.charges)).find((c) => c.label === "Entry fee")?.id ?? "";
    await t.ok(t.player(t.seeded.people.diego), claimPaid, { chargeId: entry });
    const { items } = await t.ok(t.ctx(), getAttention, {});
    expect(items.find((i) => i.kind === "payment_claimed")).toMatchObject({
      chargeId: entry,
      title: "Diego says they paid $32",
      suggestedTools: ["get_charge", "mark_paid"],
    });
  });
});
