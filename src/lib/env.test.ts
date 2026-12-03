import { describe, expect, it } from "vitest";
import { checkEnv } from "./env";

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
});
