import { describe, expect, it } from "vitest";
import { cronAuthorized } from "./cron-auth";

const call = (authorization?: string) =>
  new Request("https://ocaptain.test/api/push", authorization ? { headers: { authorization } } : {});

describe("cronAuthorized", () => {
  it("takes the scheduler's bearer secret", () => {
    expect(cronAuthorized(call("Bearer s3cret-value"), "s3cret-value")).toBe(true);
  });

  it("refuses no header, another scheme, a wrong or longer or shorter secret", () => {
    for (const h of [
      undefined,
      "s3cret-value",
      "Basic s3cret-value",
      "Bearer s3cret-valuX",
      "Bearer s3cret-value2",
      "Bearer s3cret",
    ])
      expect(cronAuthorized(call(h), "s3cret-value"), String(h)).toBe(false);
  });

  it("refuses everything while no secret is set, even an empty bearer", () => {
    expect(cronAuthorized(call("Bearer "), "")).toBe(false);
    expect(cronAuthorized(call("Bearer undefined"), undefined)).toBe(false);
  });
});
