import { describe, expect, it } from "vitest";
import { canonicalJson, CONFIRM_TTL_MS, createConfirmToken, verifyConfirmToken, type ConfirmBinding } from "./confirm";

const SECRET = "test-secret-test-secret-test-secret!";
const now = 1_800_000_000_000;
const binding: ConfirmBinding = {
  command: "finalize_charge",
  params: { chargeId: "c1", splitOver: "roster" },
  actorId: "user:maya/agent:claude",
  crewId: "crew-1",
  targetVersion: 7,
};

describe("confirm tokens", () => {
  const token = createConfirmToken(SECRET, binding, now);

  it("verifies the exact same action within the TTL", () => {
    expect(verifyConfirmToken(SECRET, token, binding, now + 60_000)).toEqual({ ok: true });
  });

  it("ignores param key order (canonical params)", () => {
    const reordered = { ...binding, params: { splitOver: "roster", chargeId: "c1" } };
    expect(verifyConfirmToken(SECRET, token, reordered, now)).toEqual({ ok: true });
  });

  it.each([
    ["params", { ...binding, params: { chargeId: "c2", splitOver: "roster" } }],
    ["command", { ...binding, command: "resplit_charge" }],
    ["actor", { ...binding, actorId: "user:jordan" }],
    ["crew", { ...binding, crewId: "crew-2" }],
    ["version (someone edited meanwhile)", { ...binding, targetVersion: 8 }],
  ])("rejects a different %s", (_label, other) => {
    expect(verifyConfirmToken(SECRET, token, other, now)).toEqual({ ok: false, reason: "mismatch" });
  });

  it("expires", () => {
    expect(verifyConfirmToken(SECRET, token, binding, now + CONFIRM_TTL_MS + 1)).toEqual({
      ok: false,
      reason: "expired",
    });
  });

  it("rejects tampering and other secrets", () => {
    const [body, sig] = token.split(".");
    const forged = Buffer.from(JSON.stringify({ c: "finalize_charge", p: "x", a: "x", v: "7", exp: now * 2 })).toString(
      "base64url",
    );
    expect(verifyConfirmToken(SECRET, `${forged}.${sig}`, binding, now).ok).toBe(false);
    expect(verifyConfirmToken("another-secret-another-secret-123456", token, binding, now)).toEqual({
      ok: false,
      reason: "bad_signature",
    });
    expect(verifyConfirmToken(SECRET, `${body}`, binding, now)).toEqual({ ok: false, reason: "malformed" });
    expect(verifyConfirmToken(SECRET, `${token}.x`, binding, now)).toEqual({ ok: false, reason: "malformed" });
  });

  it("refuses weak secrets", () => {
    expect(() => createConfirmToken("short", binding, now)).toThrow();
  });
});

describe("canonicalJson", () => {
  it("sorts keys at every level and keeps array order", () => {
    expect(canonicalJson({ b: 1, a: { d: [3, 1], c: null } })).toBe('{"a":{"c":null,"d":[3,1]},"b":1}');
  });
});
