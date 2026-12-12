/** Test fixture: a migrated in-memory DB with the demo crew, and context builders. Test-only. */
import { and, eq } from "drizzle-orm";
import { createDb, type Db } from "@/db/client";
import { migrateDb } from "@/db/migrate";
import * as s from "@/db/schema";
import { seedDemo } from "@/db/seed";
import { ALL_SCOPES, PLAYER_SCOPES, type Actor, type AnyCommand, type CommandContext, type Scope } from "./core";
import { execute, type ExecuteOptions, type ExecuteResult, type InputOf, type OutputOf } from "./execute";

/** A Wednesday in Chicago; the seeded "Week 4 vs Net Results" is tomorrow at 7pm. */
export const NOW = new Date("2026-12-02T18:00:00Z");
export const SECRET = "test-confirm-secret-test-confirm-secret";
export const MAYA_USER = "user-maya";
/** A co-captain of the demo crew (ADR 0011). */
export const ROBIN_USER = "user-robin";
export const LINK_SECRET = "test-player-link-secret-test-player-link";

export async function setup() {
  const db: Db = createDb(":memory:");
  await migrateDb(db);
  const seeded = await seedDemo(db, NOW);
  await db.insert(s.user).values({ id: MAYA_USER, name: "Maya", email: "maya@example.test" });
  await db.insert(s.user).values({ id: ROBIN_USER, name: "Robin", email: "robin@example.test" });
  await db.insert(s.crewMembers).values([
    { crewId: seeded.crewId, userId: MAYA_USER, role: "owner" },
    { crewId: seeded.crewId, userId: ROBIN_USER, role: "organizer" },
  ]);
  const ctx = (over: Partial<CommandContext> = {}): CommandContext => ({
    db,
    crewId: seeded.crewId,
    actor: { kind: "user", userId: MAYA_USER },
    scopes: ALL_SCOPES,
    now: NOW,
    confirmSecret: SECRET,
    playerLinkSecret: LINK_SECRET,
    ...over,
  });
  const agent = (scopes: Scope[], over: Partial<CommandContext> = {}) =>
    ctx({
      actor: { kind: "agent", userId: MAYA_USER, clientName: "Claude" } satisfies Actor,
      scopes: new Set(scopes),
      ...over,
    });

  /** What a player link runs as (see src/lib/player.ts). */
  const player = (personId: string, over: Partial<CommandContext> = {}) =>
    ctx({ actor: { kind: "player", personId }, scopes: PLAYER_SCOPES, ...over });

  /** Run and assert success; returns the result. */
  async function ok<C extends AnyCommand>(
    c: CommandContext,
    cmd: C,
    input: InputOf<C>,
    opts?: ExecuteOptions,
  ): Promise<OutputOf<C>> {
    const r = await execute(c, cmd, input, opts);
    if (!r.ok) throw new Error(`${cmd.name} failed: ${r.error.code}: ${r.error.message}`);
    if (r.status !== "done") throw new Error(`${cmd.name} returned a preview`);
    return r.result;
  }

  /** Run and assert failure; returns the error. */
  async function err<C extends AnyCommand>(c: CommandContext, cmd: C, input: InputOf<C>, opts?: ExecuteOptions) {
    const r: ExecuteResult<OutputOf<C>> = await execute(c, cmd, input, opts);
    if (r.ok) throw new Error(`${cmd.name} unexpectedly succeeded`);
    return r.error;
  }

  const activityRows = () => db.select().from(s.activity);

  /**
   * The demo Thursday game short a middle: Plan A puts someone on every spot and Diego (outside first, middle
   * second) is a spare outside, so as seeded it's covered. With Priya out, Plan A has a gap and Diego is needed
   * at outside; with the single-middle rule off, one middle is short one.
   */
  async function shortAMiddle() {
    await db.update(s.series).set({ allowTypewriter: false });
    await db
      .update(s.rsvps)
      .set({ status: "out" })
      .where(and(eq(s.rsvps.eventId, seeded.thursdayId), eq(s.rsvps.personId, seeded.people.priya)));
  }

  return { db, seeded, ctx, agent, player, ok, err, activityRows, shortAMiddle };
}
