import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import * as s from "@/db/schema";
import { createAgentToken, listAgentTokens, resolveAgentToken, revokeAgentToken } from "./agent-tokens";
import { MAYA_USER, setup } from "./commands/testing";

let t: Awaited<ReturnType<typeof setup>>;
let owner: { crewId: string; userId: string };
beforeEach(async () => {
  t = await setup();
  owner = { crewId: t.seeded.crewId, userId: MAYA_USER };
});

describe("agent tokens", () => {
  it("issues a token once, stores only its hash, and resolves it to the grant", async () => {
    const { token, view } = await createAgentToken(t.db, owner, { name: "Claude Code", scopes: ["rsvp"] });
    expect(token).toMatch(/^ocp_[\w-]{40,}$/);
    expect(view.scopes).toEqual(["read", "rsvp"]); // read is always included
    const [row] = await t.db.select().from(s.agentTokens);
    expect(JSON.stringify(row)).not.toContain(token);

    expect(await resolveAgentToken(t.db, token)).toEqual({
      userId: MAYA_USER,
      crewId: t.seeded.crewId,
      scopes: ["read", "rsvp"],
      clientName: "Claude Code",
    });
    expect((await listAgentTokens(t.db, owner.crewId, owner.userId))[0]?.lastUsedAt).not.toBeNull();
  });

  it("rejects unknown and malformed tokens", async () => {
    expect(await resolveAgentToken(t.db, "ocp_nope")).toBeNull();
    expect(await resolveAgentToken(t.db, "eyJhbGciOi.jwt.token")).toBeNull();
  });

  it("stops working when revoked, or when the organizer leaves the crew", async () => {
    const a = await createAgentToken(t.db, owner, { name: "A", scopes: ["read"] });
    const b = await createAgentToken(t.db, owner, { name: "B", scopes: ["read"] });

    expect(await revokeAgentToken(t.db, { ...owner, userId: "someone-else" }, a.view.id)).toBe(false);
    expect(await revokeAgentToken(t.db, owner, a.view.id)).toBe(true);
    expect(await resolveAgentToken(t.db, a.token)).toBeNull();
    expect((await listAgentTokens(t.db, owner.crewId, owner.userId)).map((x) => x.name)).toEqual(["B"]);

    await t.db.delete(s.crewMembers).where(eq(s.crewMembers.userId, MAYA_USER));
    expect(await resolveAgentToken(t.db, b.token)).toBeNull();
  });

  it("validates the name and scopes", async () => {
    await expect(createAgentToken(t.db, owner, { name: " ", scopes: ["read"] })).rejects.toThrow(/name/);
    await expect(createAgentToken(t.db, owner, { name: "X", scopes: [] })).rejects.toThrow(/scope/);
  });
});
