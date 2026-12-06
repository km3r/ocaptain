/**
 * The MCP endpoint (DESIGN §11.2): Streamable HTTP, stateless, one server per
 * request built for the caller's grant. Serves the 2026-07-28 protocol and,
 * for older clients, the 2025 stateless fallback.
 */
import { createMcpHandler } from "@modelcontextprotocol/server";
import { buildMcpServer } from "@/core/mcp/server";
import { contextFrom, toAuthInfo, withGrant } from "@/lib/mcp-auth";
import { flushPushSoon } from "@/lib/push";
import { ipFrom, limitResponse } from "@/lib/rate-limit";

const handler = createMcpHandler(({ authInfo }) => buildMcpServer(contextFrom(authInfo)), {
  onerror: (e) => console.error("[mcp]", e),
});

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "Authorization, Content-Type, Mcp-Protocol-Version, Mcp-Session-Id, Last-Event-ID",
  "Access-Control-Expose-Headers": "WWW-Authenticate, Mcp-Session-Id, Mcp-Protocol-Version",
  "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
};

function withCors(res: Response): Response {
  const headers = new Headers(res.headers);
  for (const [k, v] of Object.entries(CORS)) headers.set(k, v);
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}

async function serve(request: Request): Promise<Response> {
  const limited = await limitResponse("mcpIp", ipFrom(request.headers));
  if (limited) return withCors(limited);
  const res = await withGrant(request, async (grant) => {
    const token = /^Bearer\s+(.+)$/i.exec(request.headers.get("authorization") ?? "")?.[1] ?? "";
    // An agent's set_rsvps may have queued "you moved up" (ADR 0015); a quick no-op otherwise.
    if (request.method === "POST") flushPushSoon(grant.crewId);
    return handler.fetch(request, { authInfo: toAuthInfo(grant, token) });
  });
  return withCors(res);
}

export const POST = serve;
export const GET = serve;
export const DELETE = serve;
export const OPTIONS = () => new Response(null, { status: 204, headers: CORS });
