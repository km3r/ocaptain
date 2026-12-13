/**
 * The account commands' contract (architecture review 2026-12-12 #2), checked over the whole list like
 * guarantees.test.ts does for crew commands: a new account command is covered without writing a test for it.
 * What each one does is tested where its implementation lives (account.test.ts, community.test.ts, …).
 */
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import * as s from "@/db/schema";
import {
  ACCOUNT_COMMANDS,
  claimFromSharedLinkCommand,
  executeAccount,
  setMyCaptainPush,
  unhideProfile,
  type AccountContext,
} from "./account-commands";
import { getRsvpLink } from "./commands/rsvp-links";
import { LINK_SECRET, MAYA_USER, NOW, setup } from "./commands/testing";
import { RATE_RULES } from "./rate-limit";

let t: Awaited<ReturnType<typeof setup>>;
let me: AccountContext;
beforeEach(async () => {
  t = await setup();
  await t.db.insert(s.user).values({ id: "u-jo", name: "Jo", email: "jo@example.test" });
  me = { db: t.db, userId: "u-jo", now: NOW, playerLinkSecret: LINK_SECRET };
});

describe("account commands: the contract", () => {
  it("have unique snake_case names and a description", () => {
    const names = ACCOUNT_COMMANDS.map((c) => c.name);
    expect(new Set(names).size).toBe(names.length);
    for (const c of ACCOUNT_COMMANDS) {
      expect(c.name).toMatch(/^[a-z]+(_[a-z]+)*$/);
      expect(c.description.length, c.name).toBeGreaterThan(20);
    }
  });

  it("never take the acting account as input: it comes from the context alone", () => {
    for (const c of ACCOUNT_COMMANDS) {
      expect(c.input, c.name).toBeInstanceOf(z.ZodObject);
      const keys = Object.keys((c.input as z.ZodObject).shape);
      expect(
        keys.filter((k) => /^user(Id)?$/i.test(k)),
        c.name,
      ).toEqual([]);
    }
  });

  it.each(ACCOUNT_COMMANDS.map((c) => [c.name, c] as const))(
    "%s answers bad input with a failure, never a throw",
    async (_n, cmd) => {
      for (const input of [{}, { token: 7, crewId: [], profileId: null, inviteId: "", person: "" }]) {
        const r = await executeAccount(me, cmd, input as never);
        if (!r.ok)
          expect(["invalid_input", "not_found", "rejected", "forbidden"], r.error.message).toContain(r.error.code);
      }
    },
  );

  it("count a limit per account before anything runs", async () => {
    const max = RATE_RULES.accountWrite.max;
    for (let i = 0; i < max; i++) expect((await executeAccount(me, unhideProfile, { profileId: "x" })).ok).toBe(true);
    const over = await executeAccount(me, unhideProfile, { profileId: "x" });
    expect(over).toMatchObject({ ok: false, error: { code: "rejected", message: expect.stringMatching(/Too many/) } });
    // Another account isn't held up by this one.
    expect((await executeAccount({ ...me, userId: MAYA_USER }, unhideProfile, { profileId: "x" })).ok).toBe(true);
  });
});

describe("account commands: authorization lives in the command", () => {
  it("claim_from_shared_link needs a working link that lists the person", async () => {
    const url = await t.ok(t.ctx(), getRsvpLink, { eventId: t.seeded.thursdayId });
    const token = url.url?.split("/").at(-1) ?? "";
    const jordan = t.seeded.people.jordan;

    expect(await executeAccount(me, claimFromSharedLinkCommand, { token: "nope", person: jordan })).toMatchObject({
      ok: false,
      error: { code: "not_found" },
    });
    // Someone in another crew can't be reached through this crew's link.
    const [other] = await t.db.insert(s.crews).values({ name: "Other", timezone: "UTC" }).returning();
    const [stranger] = await t.db
      .insert(s.people)
      .values({ crewId: other?.id ?? "", name: "Stranger" })
      .returning();
    const away = await executeAccount(me, claimFromSharedLinkCommand, { token, person: stranger?.id ?? "" });
    expect(away.ok).toBe(false);
    expect(
      (await t.db.query.people.findFirst({ where: (p, { eq }) => eq(p.id, stranger?.id ?? "") }))?.userId,
    ).toBeNull();

    const mine = await executeAccount(me, claimFromSharedLinkCommand, { token, person: jordan });
    expect(mine).toMatchObject({ ok: true, result: { personId: jordan, crewId: t.seeded.crewId } });
  });

  it("set_my_captain_push only in a crew the account captains", async () => {
    const r = await executeAccount(me, setMyCaptainPush, { crewId: t.seeded.crewId, kinds: [] });
    expect(r).toMatchObject({ ok: false, error: { code: "forbidden" } });
    const maya = await executeAccount({ ...me, userId: MAYA_USER }, setMyCaptainPush, {
      crewId: t.seeded.crewId,
      kinds: ["new_name"],
    });
    expect(maya.ok).toBe(true);
    const [row] = await t.db.select().from(s.crewMembers).where(eq(s.crewMembers.userId, MAYA_USER));
    expect(row?.pushOff).toEqual(["attention_urgent", "waitlist_spot"]);
  });
});
