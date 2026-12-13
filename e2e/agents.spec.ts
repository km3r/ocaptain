/**
 * Agents at /mcp over real HTTP (ADR 0007): a personal token and an OAuth connection, each
 * stopped at once from Settings → Advanced → Agents; and the scheduler's routes. Until these,
 * the HTTP side was checked by hand with `npm run mcp:smoke` (docs/TECH_DEBT.md).
 */
import {
  Client,
  discoverAuthorizationServerMetadata,
  discoverOAuthProtectedResourceMetadata,
  exchangeAuthorization,
  registerClient,
  startAuthorization,
  StreamableHTTPClientTransport,
  type CallToolResult,
} from "@modelcontextprotocol/client";
import { expect, test, type Page } from "@playwright/test";
import { captain, E2E_CRON_SECRET, run } from "./helpers";

async function connect(mcp: URL, token: string) {
  const client = new Client({ name: "ocaptain-e2e", version: "1.0.0" });
  await client.connect(
    new StreamableHTTPClientTransport(mcp, { requestInit: { headers: { Authorization: `Bearer ${token}` } } }),
  );
  const call = async (name: string, args: Record<string, unknown> = {}) =>
    (await client.callTool({ name, arguments: args })) as CallToolResult;
  return { client, call };
}

/** The row of a token or connected agent in Settings → Advanced → Agents. */
const agentRow = (page: Page, name: string) => page.getByRole("listitem").filter({ hasText: name });

test("a personal token: the agent's tools, a write in Activity under its name, and Revoke stops it at once", async ({
  browser,
  baseURL,
  request,
}) => {
  const maya = await captain(browser);
  const mcp = new URL("/mcp", baseURL);
  await maya.goto("/settings/agents");
  const name = `E2E agent ${run}`;
  await maya.getByLabel("Name", { exact: true }).fill(name);
  await maya.getByRole("button", { name: "Create token" }).click();
  const token = await maya.getByLabel("New token").inputValue();
  expect(token).toMatch(/^ocp_/);

  const { client, call } = await connect(mcp, token);
  const { tools } = await client.listTools();
  expect(tools.map((t) => t.name)).toEqual(expect.arrayContaining(["get_attention", "set_rsvps", "cancel_event"]));
  // Player-only and link-only commands are never agent tools.
  expect(tools.map((t) => t.name)).not.toContain("set_my_rsvp");

  // A write, logged as this agent, then undone through the agent.
  const crew = (await call("get_crew")).structuredContent as { result: { name: string } };
  expect(crew.result.name).toBe("Thursday Crew");
  const venue = `E2E venue ${run}`;
  const made = await call("create_venue", { name: venue });
  expect(made.isError).toBeFalsy();
  await maya.goto("/activity");
  await expect(maya.getByText(new RegExp(`${venue}`)).first()).toBeVisible();
  await expect(maya.getByText(name).first()).toBeVisible();

  // Revoke: the very next call is refused, and plain HTTP gets the challenge that points at sign-in.
  await maya.goto("/settings/agents");
  await agentRow(maya, name).getByRole("button", { name: "Revoke" }).click();
  await expect(agentRow(maya, name)).toHaveCount(0);
  await expect(call("list_venues")).rejects.toThrow();
  await client.close().catch(() => {});

  const refused = await request.post("/mcp", {
    headers: { Authorization: `Bearer ${token}`, Accept: "application/json, text/event-stream" },
    data: { jsonrpc: "2.0", id: 1, method: "tools/list" },
  });
  expect(refused.status()).toBe(401);
  expect(refused.headers()["www-authenticate"]).toMatch(/resource_metadata="[^"]+oauth-protected-resource/);
  expect(refused.headers()["access-control-allow-origin"]).toBe("*");
  expect((await request.post("/mcp", { headers: { Authorization: "Bearer ocp_made-up" } })).status()).toBe(401);
  expect((await request.post("/mcp")).status()).toBe(401);
});

test("/mcp answers a browser's CORS preflight", async ({ request }) => {
  const r = await request.fetch("/mcp", { method: "OPTIONS" });
  expect(r.status()).toBe(204);
  expect(r.headers()["access-control-allow-headers"]).toMatch(/Authorization/);
  expect(r.headers()["access-control-expose-headers"]).toMatch(/WWW-Authenticate/);
});

test("an agent connects with OAuth: picks a crew, allowed scopes only, and Disconnect stops it at once", async ({
  browser,
  baseURL,
}) => {
  const maya = await captain(browser);
  const mcp = new URL("/mcp", baseURL);
  // The redirect never reaches a server: the browser's request to it is caught below.
  const redirect = "http://127.0.0.1:8976/callback";
  const prm = await discoverOAuthProtectedResourceMetadata(mcp);
  const issuer = prm.authorization_servers?.[0];
  if (!issuer) throw new Error("no authorization server in the resource metadata");
  const metadata = await discoverAuthorizationServerMetadata(issuer);
  const clientName = `E2E OAuth ${run}`;
  const registered = await registerClient(issuer, {
    metadata,
    clientMetadata: {
      client_name: clientName,
      redirect_uris: [redirect],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    },
  });
  const { authorizationUrl, codeVerifier } = await startAuthorization(issuer, {
    metadata,
    clientInformation: registered,
    redirectUrl: redirect,
    scope: (prm.scopes_supported ?? []).concat("offline_access").join(" "),
    resource: mcp,
  });

  let back: URL | undefined;
  await maya.route("http://127.0.0.1:8976/**", async (route) => {
    back = new URL(route.request().url());
    await route.fulfill({ status: 200, contentType: "text/plain", body: "done" });
  });
  await maya.goto(authorizationUrl.href);
  // A captain of several crews picks one first (another test may have added Maya to a second crew).
  const consent = maya.getByRole("heading", { name: `Connect ${clientName}?` });
  await expect(maya.getByRole("heading", { name: "Which crew?" }).or(consent)).toBeVisible();
  if (await maya.getByRole("heading", { name: "Which crew?" }).isVisible()) {
    await maya
      .getByLabel(/Thursday Crew/)
      .first()
      .check();
    await maya.getByRole("button", { name: "Continue" }).click();
  }
  await expect(consent).toBeVisible();
  // Leave money out: the agent gets only what's ticked.
  const money = maya.getByRole("checkbox", { name: /^Money/ });
  if (await money.isChecked()) await money.uncheck();
  await maya.getByRole("button", { name: "Allow" }).click();
  await expect.poll(() => back?.searchParams.get("code") ?? null).not.toBeNull();

  const tokens = await exchangeAuthorization(issuer, {
    metadata,
    clientInformation: registered,
    authorizationCode: back?.searchParams.get("code") ?? "",
    iss: back?.searchParams.get("iss") ?? undefined,
    codeVerifier,
    redirectUri: redirect,
    resource: mcp,
  });
  expect(tokens.scope?.split(" ")).not.toContain("money");

  const { client, call } = await connect(mcp, tokens.access_token);
  expect(((await call("get_crew")).structuredContent as { result: { name: string } }).result.name).toBe(
    "Thursday Crew",
  );
  // Money wasn't granted: a money write is refused, naming the scope it needs.
  const charge = await call("add_charge", { eventId: "any", label: "Balls", totalCents: 3000 });
  expect(charge.isError).toBe(true);
  expect(charge.content.map((c) => (c.type === "text" ? c.text : "")).join()).toMatch(/needs the "money" scope/);

  // Disconnect in Settings: the same token stops working at once, not when it expires.
  await maya.goto("/settings/agents");
  await agentRow(maya, clientName).getByRole("button", { name: "Disconnect" }).click();
  await expect(agentRow(maya, clientName)).toHaveCount(0);
  await expect(call("get_crew")).rejects.toThrow();
  await client.close().catch(() => {});
});

test("the scheduler's routes answer only with its secret", async ({ request }) => {
  for (const path of ["/api/push", "/api/maintenance"]) {
    expect((await request.get(path)).status(), path).toBe(404);
    expect((await request.get(path, { headers: { Authorization: "Bearer wrong" } })).status(), path).toBe(404);
    expect((await request.get(path, { headers: { Authorization: E2E_CRON_SECRET } })).status(), path).toBe(404);
    const ok = await request.get(path, { headers: { Authorization: `Bearer ${E2E_CRON_SECRET}` } });
    expect(ok.status(), path).toBe(200);
    expect(ok.headers()["cache-control"]).toContain("no-store");
  }
  // No VAPID keys on the e2e server, so push says it's off rather than failing.
  const push = await request.post("/api/push", { headers: { Authorization: `Bearer ${E2E_CRON_SECRET}` } });
  expect(await push.json()).toEqual({ off: "VAPID keys are not set" });
  const prune = await request.get("/api/maintenance", { headers: { Authorization: `Bearer ${E2E_CRON_SECRET}` } });
  const { crossCrew, ...counts } = (await prune.json()) as Record<string, unknown>;
  expect(Object.values(counts).every((n) => typeof n === "number")).toBe(true);
  // After every other spec's flows, no row joins two crews (src/core/integrity.ts).
  expect(crossCrew).toEqual([]);
});
