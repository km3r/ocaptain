import { describe, expect, it } from "vitest";
import { invalidTokenResponse } from "./challenge";

describe("invalidTokenResponse", () => {
  it("is a 401 with an ASCII challenge pointing at the resource metadata, and keeps the wording in the body", async () => {
    const msg = "This token was revoked. Make a new one in ocaptain → Settings → Agents (it's “quick”).";
    const r = invalidTokenResponse(msg, "http://localhost:3001/.well-known/oauth-protected-resource/mcp");
    expect(r.status).toBe(401);
    const header = r.headers.get("www-authenticate") ?? "";
    expect(header).toMatch(/^Bearer error="invalid_token", error_description="[\x20-\x7e]+", resource_metadata="http/);
    expect(header).toContain("ocaptain Settings Agents (it's quick )");
    expect(await r.json()).toEqual({ error: "invalid_token", error_description: msg });
  });
});
