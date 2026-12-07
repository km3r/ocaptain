/**
 * Confirm tokens for consequential commands (DESIGN §11.4).
 *
 * A dry run returns a token bound to: the command, its exact params, the
 * actor, the crew, and the target's version. The commit call must present it. Any
 * drift (someone else edited, params changed, a different actor, too late)
 * fails, so the user approved exactly what happens.
 */
import { createHash, createHmac, timingSafeEqual } from "node:crypto";

export const CONFIRM_TTL_MS = 10 * 60_000;

export interface ConfirmBinding {
  command: string;
  params: unknown;
  actorId: string;
  /** The crew the preview ran in: a token from one crew never confirms in another. */
  crewId: string;
  /** Version of the thing being changed (e.g. charge.updatedAt or a counter). */
  targetVersion: string | number;
}

type Payload = { c: string; p: string; a: string; k: string; v: string; exp: number };

export type ConfirmResult =
  { ok: true } | { ok: false; reason: "malformed" | "bad_signature" | "expired" | "mismatch" };

/** Deterministic JSON: object keys sorted at every level; undefined dropped. */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(value, (_k, v: unknown) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(
          Object.entries(v as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
        )
      : v,
  );
}

const b64 = (s: string | Buffer) => Buffer.from(s).toString("base64url");
const sign = (secret: string, body: string) => createHmac("sha256", secret).update(body).digest();
const digest = (params: unknown) => createHash("sha256").update(canonicalJson(params)).digest("base64url");

function assertSecret(secret: string) {
  if (secret.length < 32) throw new Error("Confirm secret must be at least 32 characters");
}

export function createConfirmToken(
  secret: string,
  b: ConfirmBinding,
  now = Date.now(),
  ttlMs = CONFIRM_TTL_MS,
): string {
  assertSecret(secret);
  const payload: Payload = {
    c: b.command,
    p: digest(b.params),
    a: b.actorId,
    k: b.crewId,
    v: String(b.targetVersion),
    exp: now + ttlMs,
  };
  const body = b64(JSON.stringify(payload));
  return `${body}.${b64(sign(secret, body))}`;
}

export function verifyConfirmToken(secret: string, token: string, b: ConfirmBinding, now = Date.now()): ConfirmResult {
  assertSecret(secret);
  const [body, sig, extra] = token.split(".");
  if (!body || !sig || extra !== undefined) return { ok: false, reason: "malformed" };

  const expected = sign(secret, body);
  const given = Buffer.from(sig, "base64url");
  if (given.length !== expected.length || !timingSafeEqual(given, expected))
    return { ok: false, reason: "bad_signature" };

  let payload: Payload;
  try {
    payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as Payload;
  } catch {
    return { ok: false, reason: "malformed" };
  }
  if (typeof payload.exp !== "number" || now > payload.exp) return { ok: false, reason: "expired" };
  const matches =
    payload.c === b.command &&
    payload.p === digest(b.params) &&
    payload.a === b.actorId &&
    payload.k === b.crewId &&
    payload.v === String(b.targetVersion);
  return matches ? { ok: true } : { ok: false, reason: "mismatch" };
}
