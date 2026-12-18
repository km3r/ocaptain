import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import * as s from "@/db/schema";
import { CONFIRM_TTL_MS } from "../confirm";
import { execute } from "./execute";
import { cancelEvent, getEvent, listEvents, updateEvent } from "./events";
import { listPeople } from "./people";
import { setRsvps } from "./rsvps";
import { NOW, setup } from "./testing";

let t: Awaited<ReturnType<typeof setup>>;
beforeEach(async () => {
  t = await setup();
});

describe("execute: validation, scope, crew", () => {
  it("rejects bad input with a readable message and nothing written", async () => {
    const e = await t.err(t.ctx(), setRsvps, {
      eventId: t.seeded.thursdayId,
      rsvps: [{ person: "Diego", status: "yes" as "in" }],
    });
    expect(e.code).toBe("invalid_input");
    expect(e.message).toMatch(/status/);
    expect(await t.activityRows()).toHaveLength(0);
  });

  it("refuses a command without its scope and says how to get it", async () => {
    const e = await t.err(t.agent(["read"]), setRsvps, {
      eventId: t.seeded.thursdayId,
      rsvps: [{ person: "Diego", status: "out" }],
    });
    expect(e).toMatchObject({ code: "forbidden", details: { scope: "rsvp" } });
    expect(e.message).toMatch(/Settings → Advanced → Agents/);
  });

  it("scopes every lookup to the caller's crew", async () => {
    const [other] = await t.db.insert(s.crews).values({ name: "Other", timezone: "UTC" }).returning();
    if (!other) throw new Error("no crew");
    // Maya captains both crews (ADR 0012); acting in the other one still can't reach this one's records.
    await t.db.insert(s.crewMembers).values({ crewId: other.id, userId: "user-maya", role: "owner" });
    const foreign = t.ctx({ crewId: other.id });
    expect((await t.err(foreign, getEvent, { eventId: t.seeded.thursdayId })).code).toBe("not_found");
    expect(await t.ok(foreign, listPeople, {})).toEqual([]);
    expect(await t.ok(foreign, listEvents, {})).toEqual([]);
    const e = await t.err(foreign, setRsvps, {
      eventId: t.seeded.thursdayId,
      rsvps: [{ person: "Diego", status: "out" }],
    });
    expect(e.code).toBe("not_found");
  });

  it("refuses an organizer or agent who isn't a captain of the crew, whatever context it was built with", async () => {
    const [other] = await t.db.insert(s.crews).values({ name: "Other", timezone: "UTC" }).returning();
    if (!other) throw new Error("no crew");
    for (const c of [t.ctx({ crewId: other.id }), t.agent(["read", "rsvp"], { crewId: other.id })]) {
      expect(await t.err(c, listPeople, {})).toMatchObject({ code: "forbidden" });
    }
    // Removed from the demo crew: refused there too, before anything runs.
    await t.db.delete(s.crewMembers).where(eq(s.crewMembers.userId, "user-robin"));
    const robin = t.ctx({ actor: { kind: "user", userId: "user-robin" } });
    const diegoOut = { eventId: t.seeded.thursdayId, rsvps: [{ person: "Diego", status: "out" as const }] };
    expect(await t.err(robin, setRsvps, diegoOut)).toMatchObject({ code: "forbidden" });
    expect(await t.activityRows()).toHaveLength(0);
  });

  it("keeps tool names out of the human message and puts them in the agent hint", async () => {
    const e = await t.err(t.ctx(), setRsvps, {
      eventId: t.seeded.thursdayId,
      rsvps: [{ person: "Bobby", status: "in" }],
    });
    expect(e.message).toBe(`"Bobby" isn't in this crew. Nothing was saved.`);
    expect(e.hint).toMatch(/list_people/);
  });

  it("returns plain JSON (what an MCP client or the activity log will see)", async () => {
    const ev = await t.ok(t.ctx(), getEvent, { eventId: t.seeded.thursdayId });
    expect(JSON.parse(JSON.stringify(ev))).toEqual(ev);
  });
});

describe("execute: writes", () => {
  const diegoOut = () => ({ eventId: t.seeded.thursdayId, rsvps: [{ person: "Diego", status: "out" as const }] });

  it("records one attributable activity row per write", async () => {
    const r = await execute(t.agent(["read", "rsvp"]), setRsvps, diegoOut());
    expect(r).toMatchObject({ ok: true, status: "done", summary: "Week 4 vs Net Results: Diego out" });
    const rows = await t.activityRows();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      actorKind: "agent",
      actorUserId: "user-maya",
      clientName: "Claude",
      command: "set_rsvps",
      createdAt: NOW,
    });
    expect(r.ok && r.status === "done" && r.activityId).toBe(rows[0]?.id);
  });

  it("logs nothing for a no-op (same RSVP sent again)", async () => {
    await t.ok(t.ctx(), setRsvps, diegoOut());
    const again = await execute(t.ctx(), setRsvps, diegoOut());
    expect(again).toMatchObject({ ok: true, summary: "No RSVP changes for Week 4 vs Net Results" });
    expect(await t.activityRows()).toHaveLength(1);
  });

  it("idempotency key: a retry replays the first result without writing again", async () => {
    const first = await execute(t.ctx(), setRsvps, diegoOut(), { idempotencyKey: "k1" });
    const retry = await execute(t.ctx(), setRsvps, diegoOut(), { idempotencyKey: "k1" });
    expect(retry).toMatchObject({ ok: true, replayed: true, summary: "Week 4 vs Net Results: Diego out" });
    expect(retry.ok && retry.status === "done" && retry.result).toEqual(
      first.ok && first.status === "done" && first.result,
    );
    expect(await t.activityRows()).toHaveLength(1);
  });

  it("idempotency key: two retries at once write once, and the one that loses replays the other", async () => {
    // The race: both check for a prior result and find none; the winner commits just before the loser's
    // transaction starts. (An in-memory database has one connection, so stage it rather than run in parallel.)
    let winner: Awaited<ReturnType<typeof execute>> | undefined;
    const racing = new Proxy(t.db, {
      get(target, prop, receiver) {
        if (prop !== "transaction" || winner) return Reflect.get(target, prop, receiver);
        return async (...args: Parameters<typeof target.transaction>) => {
          winner = await execute(t.ctx(), setRsvps, diegoOut(), { idempotencyKey: "race" });
          return target.transaction(...args);
        };
      },
    });
    const loser = await execute(t.ctx({ db: racing }), setRsvps, diegoOut(), { idempotencyKey: "race" });
    expect(winner).toMatchObject({ ok: true, status: "done", summary: "Week 4 vs Net Results: Diego out" });
    expect(loser).toMatchObject({ ok: true, replayed: true, summary: "Week 4 vs Net Results: Diego out" });
    expect(await t.activityRows()).toHaveLength(1);
  });

  it("a consequential write without a confirm secret is a setup error, not a silent pass", async () => {
    const prev = process.env.CONFIRM_SECRET;
    delete process.env.CONFIRM_SECRET;
    try {
      await expect(
        execute(t.ctx({ confirmSecret: undefined }), cancelEvent, { eventId: t.seeded.thursdayId }),
      ).rejects.toThrow(/CONFIRM_SECRET is not set/);
    } finally {
      if (prev !== undefined) process.env.CONFIRM_SECRET = prev;
    }
  });

  it("idempotency key reused for a different call is refused", async () => {
    await execute(t.ctx(), setRsvps, diegoOut(), { idempotencyKey: "k1" });
    const e = await t.err(
      t.ctx(),
      setRsvps,
      { eventId: t.seeded.thursdayId, rsvps: [{ person: "Sam", status: "out" }] },
      { idempotencyKey: "k1" },
    );
    expect(e.code).toBe("idempotency_mismatch");
  });

  it("idempotency key: only the same actor can replay (results are shaped by scopes)", async () => {
    await execute(t.ctx(), setRsvps, diegoOut(), { idempotencyKey: "k1" });
    const e = await t.err(t.agent(["read", "rsvp"]), setRsvps, diegoOut(), { idempotencyKey: "k1" });
    expect(e.code).toBe("idempotency_mismatch");
  });

  it("a failing write rolls back completely", async () => {
    const e = await t.err(t.ctx(), setRsvps, {
      eventId: t.seeded.thursdayId,
      rsvps: [
        { person: "Diego", status: "out" },
        { person: "Nobody", status: "in" },
      ],
    });
    expect(e.code).toBe("not_found");
    const ev = await t.ok(t.ctx(), getEvent, { eventId: t.seeded.thursdayId });
    expect(ev.rsvps.find((r) => r.name === "Diego")?.status).toBe("in");
    expect(ev.version).toBe(1);
  });

  it("expectedVersion turns a stale write into a conflict", async () => {
    await t.ok(t.ctx(), setRsvps, diegoOut()); // version 1 → 2
    const e = await t.err(t.ctx(), updateEvent, { eventId: t.seeded.thursdayId, expectedVersion: 1, court: "Court 3" });
    expect(e).toMatchObject({ code: "conflict", details: { currentVersion: 2 } });
  });
});

describe("execute: preview → confirm", () => {
  const input = () => ({ eventId: t.seeded.thursdayId });

  it("previews without changing anything, then applies with the token", async () => {
    const c = t.agent(["read", "schedule"]);
    const preview = await execute(c, cancelEvent, input());
    if (!preview.ok || preview.status !== "preview") throw new Error("expected a preview");
    expect(preview.summary).toBe(
      "Cancel Week 4 vs Net Results (Thu 12/3 · 7:00 pm). 7 people are in — tell them in GroupMe.",
    );
    expect(preview.changes).toMatchObject({ peopleIn: expect.arrayContaining(["Diego", "Maya"]) });
    expect(preview.expiresAt).toBe(new Date(NOW.getTime() + CONFIRM_TTL_MS).toISOString());
    expect((await t.ok(c, getEvent, input())).status).toBe("scheduled");
    expect(await t.activityRows()).toHaveLength(0);

    const done = await t.ok(c, cancelEvent, input(), { confirmToken: preview.confirmToken });
    expect(done.status).toBe("cancelled");
  });

  it("rejects the token if the event changed after the preview", async () => {
    const preview = await execute(t.ctx(), cancelEvent, input());
    if (!preview.ok || preview.status !== "preview") throw new Error("expected a preview");
    await t.ok(t.ctx(), setRsvps, { eventId: t.seeded.thursdayId, rsvps: [{ person: "Ren", status: "in" }] });
    const e = await t.err(t.ctx(), cancelEvent, input(), { confirmToken: preview.confirmToken });
    expect(e).toMatchObject({ code: "confirm_invalid", details: { reason: "mismatch" } });
    expect((await t.ok(t.ctx(), getEvent, input())).status).toBe("scheduled");
  });

  it("binds the token to the actor and expires it", async () => {
    const preview = await execute(t.agent(["read", "schedule"]), cancelEvent, input());
    if (!preview.ok || preview.status !== "preview") throw new Error("expected a preview");
    const asUser = await t.err(t.ctx(), cancelEvent, input(), { confirmToken: preview.confirmToken });
    expect(asUser.code).toBe("confirm_invalid");
    const late = t.agent(["read", "schedule"], { now: new Date(NOW.getTime() + CONFIRM_TTL_MS + 1) });
    const expired = await t.err(late, cancelEvent, input(), { confirmToken: preview.confirmToken });
    expect(expired).toMatchObject({ code: "confirm_invalid", details: { reason: "expired" } });
  });

  it("an event can't be cancelled twice", async () => {
    const preview = await execute(t.ctx(), cancelEvent, input());
    if (!preview.ok || preview.status !== "preview") throw new Error("expected a preview");
    await t.ok(t.ctx(), cancelEvent, input(), { confirmToken: preview.confirmToken });
    expect((await t.err(t.ctx(), cancelEvent, input())).code).toBe("rejected");
    const ev = await t.db.query.events.findFirst({ where: eq(s.events.id, t.seeded.thursdayId) });
    expect(ev?.version).toBe(2);
  });
});
