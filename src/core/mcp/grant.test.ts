import { and, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import * as s from "@/db/schema";
import { MAYA_USER, ROBIN_USER, setup } from "../commands/testing";
import { ACCESS_REMOVED, grantFromClaims, MISSING_CREW, scopesFrom } from "./grant";

let t: Awaited<ReturnType<typeof setup>>;
const CLIENT = "client-claude";
let claims: Record<string, unknown>;

beforeEach(async () => {
  t = await setup();
  await t.db.insert(s.oauthClient).values({ id: "oc1", clientId: CLIENT, name: " Claude ", redirectUris: "[]" });
  await t.db.insert(s.oauthConsent).values({
    id: "consent1",
    clientId: CLIENT,
    userId: MAYA_USER,
    referenceId: t.seeded.crewId,
    scopes: "schedule people",
  });
  claims = { sub: MAYA_USER, azp: CLIENT, crew_id: t.seeded.crewId, scope: "schedule read openid" };
});

describe("OAuth grants at /mcp (ADR 0007)", () => {
  it("grants the consented crew, the scopes it knows, and the client's name", async () => {
    expect(await grantFromClaims(t.db, claims)).toEqual({
      userId: MAYA_USER,
      crewId: t.seeded.crewId,
      scopes: ["read", "schedule"],
      clientName: "Claude",
      via: "oauth",
    });
  });

  it("refuses a token without its user, client or crew", async () => {
    for (const k of ["sub", "azp", "crew_id"]) {
      const rest = { ...claims };
      delete rest[k];
      expect(await grantFromClaims(t.db, rest)).toEqual({ refused: MISSING_CREW });
    }
    expect(await grantFromClaims(t.db, { ...claims, crew_id: 42 })).toEqual({ refused: MISSING_CREW });
  });

  it("stops at once when the consent is removed (Disconnect), not when the token expires", async () => {
    await t.db.delete(s.oauthConsent).where(eq(s.oauthConsent.id, "consent1"));
    expect(await grantFromClaims(t.db, claims)).toEqual({ refused: ACCESS_REMOVED });
  });

  it("is for the consented crew only: a token can't be pointed at another crew", async () => {
    const [other] = await t.db.insert(s.crews).values({ name: "Other", timezone: "America/Chicago" }).returning();
    if (!other) throw new Error("no crew");
    await t.db.insert(s.crewMembers).values({ crewId: other.id, userId: MAYA_USER, role: "owner" });
    expect(await grantFromClaims(t.db, { ...claims, crew_id: other.id })).toEqual({ refused: ACCESS_REMOVED });
  });

  it("is for the consenting account only", async () => {
    expect(await grantFromClaims(t.db, { ...claims, sub: ROBIN_USER })).toEqual({ refused: ACCESS_REMOVED });
  });

  it("stops once the organizer leaves or is removed from the crew", async () => {
    await t.db
      .delete(s.crewMembers)
      .where(and(eq(s.crewMembers.userId, MAYA_USER), eq(s.crewMembers.crewId, t.seeded.crewId)));
    expect(await grantFromClaims(t.db, claims)).toEqual({ refused: ACCESS_REMOVED });
  });

  it("names an unnamed client 'Agent'", async () => {
    await t.db.update(s.oauthClient).set({ name: "  " }).where(eq(s.oauthClient.clientId, CLIENT));
    expect(await grantFromClaims(t.db, claims)).toMatchObject({ clientName: "Agent" });
  });
});

describe("scopesFrom", () => {
  it("reads a space-separated string or a list, and drops scopes it doesn't know", () => {
    expect(scopesFrom("schedule openid money")).toEqual(["schedule", "money"]);
    expect(scopesFrom(["admin", "offline_access"])).toEqual(["admin"]);
    expect(scopesFrom(undefined)).toEqual([]);
    expect(scopesFrom(7)).toEqual([]);
  });
});
