/**
 * Talk to a running ocaptain /mcp as a real MCP client (Streamable HTTP).
 *
 *   With a personal access token (Settings → Agents):
 *     OCAPTAIN_TOKEN=ocp_… npm run mcp:smoke [-- --url http://localhost:3001/mcp]
 *
 *   With OAuth (registers a client, prints a URL to open, waits for the redirect):
 *     npm run mcp:smoke -- --oauth
 *
 * It lists tools, reads get_attention, sets one RSVP and undoes it, previews
 * (never confirms) a cancel and a co-captain invite, and reads the crew and a
 * series. Dev data only: refuses non-local URLs.
 */
import { createServer } from "node:http";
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

const arg = (name: string) => {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const url = new URL(arg("--url") ?? "http://localhost:3001/mcp");
if (!["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) throw new Error("Local dev servers only.");

const PORT = 8976;
const REDIRECT = `http://127.0.0.1:${PORT}/callback`;

/** Wait for the browser to come back to REDIRECT; resolve with that URL. */
function awaitRedirect(): Promise<URL> {
  return new Promise((resolve, reject) => {
    const server = createServer((req, res) => {
      const back = new URL(req.url ?? "/", REDIRECT);
      if (back.pathname !== "/callback") return void res.writeHead(404).end();
      res.writeHead(200, { "content-type": "text/plain" }).end("ocaptain smoke test: done, you can close this tab.");
      server.close();
      resolve(back);
    });
    server.on("error", reject);
    server.listen(PORT, "127.0.0.1");
  });
}

async function oauth(): Promise<string> {
  const prm = await discoverOAuthProtectedResourceMetadata(url);
  const issuer = prm.authorization_servers?.[0];
  if (!issuer) throw new Error("No authorization server in resource metadata");
  const metadata = await discoverAuthorizationServerMetadata(issuer);
  const client = await registerClient(issuer, {
    metadata,
    clientMetadata: {
      client_name: "ocaptain smoke test",
      redirect_uris: [REDIRECT],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    },
  });
  const scope = (prm.scopes_supported ?? []).concat("offline_access").join(" ");
  const { authorizationUrl, codeVerifier } = await startAuthorization(issuer, {
    metadata,
    clientInformation: client,
    redirectUrl: REDIRECT,
    scope,
    resource: url,
  });
  const back = awaitRedirect();
  console.log(`Registered client ${client.client_id}. Open:\n${authorizationUrl.href}`);
  const returned = await back;
  const code = returned.searchParams.get("code");
  if (!code) throw new Error(`Not authorized: ${returned.searchParams.get("error_description") ?? returned.href}`);
  const tokens = await exchangeAuthorization(issuer, {
    metadata,
    clientInformation: client,
    authorizationCode: code,
    iss: returned.searchParams.get("iss") ?? undefined,
    codeVerifier,
    redirectUri: REDIRECT,
    resource: url,
  });
  console.log(`Got tokens: scope="${tokens.scope}", refresh=${Boolean(tokens.refresh_token)}`);
  return tokens.access_token;
}

function show(label: string, r: CallToolResult) {
  const text = r.content.map((c) => (c.type === "text" ? c.text : `[${c.type}]`)).join("\n");
  console.log(`\n── ${label}${r.isError ? " (error)" : ""}\n${text.length > 600 ? `${text.slice(0, 600)}…` : text}`);
  return r;
}

async function smoke(token: string) {
  const client = new Client({ name: "ocaptain-smoke", version: "1.0.0" });
  await client.connect(
    new StreamableHTTPClientTransport(url, { requestInit: { headers: { Authorization: `Bearer ${token}` } } }),
  );
  const { tools } = await client.listTools();
  console.log(`Connected. ${tools.length} tools: ${tools.map((t) => t.name).join(", ")}`);
  console.log(`Instructions: ${client.getInstructions()?.slice(0, 80)}…`);

  const call = async (name: string, args: Record<string, unknown> = {}) =>
    (await client.callTool({ name, arguments: args })) as CallToolResult;

  show("get_attention", await call("get_attention"));
  const events = (await call("list_events")).structuredContent as { result: { id: string; title: string }[] };
  const ev = events.result[0];
  if (!ev) {
    show("list_venues (no events in this crew, so no writes)", await call("list_venues"));
    return client.close().catch(() => {});
  }

  const set = show(
    `set_rsvps on ${ev.title}`,
    await call("set_rsvps", { eventId: ev.id, rsvps: [{ person: "Maya", status: "maybe", note: "smoke test" }] }),
  );
  const activityId = (set.structuredContent as { activityId?: string } | undefined)?.activityId;
  if (activityId) show("undo", await call("undo", { activityId }));

  show("cancel_event (preview only)", await call("cancel_event", { eventId: ev.id }));
  show("update_person contact without admin", await call("update_person", { person: "Maya", phone: "555-0100" }));

  // M6+: captains, templates. Reads and previews only; nothing is confirmed.
  show("get_crew", await call("get_crew"));
  show("invite_co_captain (preview only; needs admin)", await call("invite_co_captain"));
  const series = (await call("list_series")).structuredContent as { result: { id: string; name: string }[] };
  const first = series.result[0];
  if (first) show(`get_series ${first.name} (lineupTemplates)`, await call("get_series", { seriesId: first.id }));

  // --recheck N: wait N seconds (e.g. while you disconnect the agent in Settings → Agents), then call again.
  const recheck = Number(arg("--recheck") ?? 0);
  if (recheck > 0) {
    console.log(`\nWaiting ${recheck}s, then calling again with the same token…`);
    await new Promise((r) => setTimeout(r, recheck * 1000));
    try {
      show("list_venues after the wait", await call("list_venues"));
    } catch (e) {
      console.log(`\n── list_venues after the wait: refused\n${e instanceof Error ? e.message : String(e)}`);
    }
  }
  await client.close().catch(() => {});
}

const token = process.argv.includes("--oauth") ? await oauth() : process.env.OCAPTAIN_TOKEN;
if (!token) throw new Error("Set OCAPTAIN_TOKEN, or pass --oauth.");
await smoke(token);
