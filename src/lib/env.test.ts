import { describe, expect, it } from "vitest";
import { generateVapidKeys } from "@/core/webpush";
import { checkEnv } from "./env";

const vapid = generateVapidKeys();

const good = {
  BETTER_AUTH_SECRET: "a".repeat(32),
  CONFIRM_SECRET: "b".repeat(32),
  PLAYER_LINK_SECRET: "c".repeat(32),
  BETTER_AUTH_URL: "https://ocaptain.example.com",
  DATABASE_URL: "libsql://ocaptain-crew.turso.io",
  DATABASE_AUTH_TOKEN: "token",
  RESEND_API_KEY: "re_x",
  EMAIL_FROM: "ocaptain <hi@example.com>",
  CRON_SECRET: "d".repeat(32),
  VAPID_PUBLIC_KEY: vapid.publicKey,
  VAPID_PRIVATE_KEY: vapid.privateKey,
};

describe("checkEnv", () => {
  it("accepts a complete production setup", () => {
    expect(checkEnv(good, true)).toEqual({ errors: [], warnings: [] });
  });

  it("stops production on missing, short or reused secrets", () => {
    const { errors } = checkEnv({ ...good, CONFIRM_SECRET: undefined, PLAYER_LINK_SECRET: "short" }, true);
    expect(errors.join("\n")).toMatch(/CONFIRM_SECRET is not set/);
    expect(errors.join("\n")).toMatch(/PLAYER_LINK_SECRET is shorter/);
    expect(checkEnv({ ...good, CONFIRM_SECRET: good.BETTER_AUTH_SECRET }, true).errors).toEqual([
      expect.stringMatching(/must all be different/),
    ]);
  });

  it("only warns in development", () => {
    const r = checkEnv({}, false);
    expect(r.errors).toEqual([]);
    expect(r.warnings.length).toBeGreaterThan(3);
  });

  it("wants an https origin with no path in production, but allows localhost", () => {
    expect(checkEnv({ ...good, BETTER_AUTH_URL: "http://ocaptain.example.com" }, true).errors).toEqual([
      expect.stringMatching(/https/),
    ]);
    expect(checkEnv({ ...good, BETTER_AUTH_URL: "https://x.example.com/app" }, true).errors).toEqual([
      expect.stringMatching(/origin only/),
    ]);
    expect(checkEnv({ ...good, BETTER_AUTH_URL: "http://localhost:3000" }, true).errors).toEqual([]);
  });

  it("flags a remote database without a token, and half an email setup", () => {
    expect(checkEnv({ ...good, DATABASE_AUTH_TOKEN: undefined }, true).warnings).toEqual([
      expect.stringMatching(/Turso needs a token/),
    ]);
    expect(checkEnv({ ...good, EMAIL_FROM: undefined }, true).errors).toEqual([expect.stringMatching(/both/)]);
    expect(checkEnv({ ...good, EMAIL_FROM: undefined, RESEND_API_KEY: undefined }, true).warnings).toEqual([
      expect.stringMatching(/password reset/),
    ]);
  });

  it("checks the web push keys: both or neither, real P-256 keys, and the scheduler's secret (ADR 0015)", () => {
    expect(checkEnv({ ...good, VAPID_PRIVATE_KEY: undefined }, true).errors).toEqual([expect.stringMatching(/both/)]);
    expect(checkEnv({ ...good, VAPID_PUBLIC_KEY: "abc" }, true).errors).toEqual([
      expect.stringMatching(/isn't a P-256 key/),
    ]);
    expect(checkEnv({ ...good, VAPID_PUBLIC_KEY: undefined, VAPID_PRIVATE_KEY: undefined }, true).warnings).toEqual([
      expect.stringMatching(/push notifications to players are off/),
    ]);
    expect(checkEnv({ ...good, CRON_SECRET: undefined }, true).warnings).toEqual([
      expect.stringMatching(/housekeeping/),
      expect.stringMatching(/game reminders/),
    ]);
  });
});
