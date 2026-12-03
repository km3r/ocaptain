# 0007: The MCP server: SDK v2, stateless, crew-bound grants checked on every call

- Status: accepted (2026-12-03)
- Decided by: Claude (implementing ADR 0005 and 0006 in M1.5)

## Context

ADR 0005 put agents on a remote MCP server over the command layer. ADR 0006 picked Better Auth's OAuth provider for agent sign-in, pending a check that it does what the MCP authorization spec needs. M1.5 builds it. Open questions were the SDK version, how a grant maps to one crew, how fast revoking takes effect, and what to offer clients that can't do OAuth.

## Decision

**Transport.** `@modelcontextprotocol/server` v2 (the 2026-07-28 spec), `createMcpHandler` at `/mcp`, stateless. Each request builds a fresh `McpServer` for the caller's grant (`src/core/mcp/server.ts`), so one caller's context can't leak into another's. The default legacy mode keeps 2025-era clients working; the Better Auth docs suggest `legacy: "reject"`, but today's clients still need the 2025 protocol.

**Tools.** Each registry command is a tool with the same name, description, annotations and input schema, plus `idempotencyKey` on writes and `confirmToken` on consequential tools. The SDK's validation passes arguments straight through, and `execute()` does the one real validation. That way agents and the UI get the same error wording. Results carry a readable text block and `structuredContent`. Errors set `isError` and carry `{code, message, hint, details}`. The server also ships instructions and a `weekly_plan` prompt.

**Auth: two bearer token types, one `Grant` shape** (`src/lib/mcp-auth.ts`):

- **OAuth** (`@better-auth/mcp` with the `jwt` plugin). Dynamic client registration is open, so Claude, Claude Code and MCP Inspector can register themselves. After signing in, an organizer with several crews picks one on `/connect/crew`. The choice is stored on the session, becomes the consent's `referenceId`, and goes into the access token as `crew_id`. `/connect` is the consent screen. It shows the agent, the crew and the host it returns to, with the scopes ticked by default (`read rsvp lineup schedule`); money and admin need ticking. The access token is a JWT bound to the `/mcp` resource.
- **Personal access tokens** (`ocp_…`, `agent_tokens` table, SHA-256 only) for header-based setups. They're created and revoked in Settings → Agents, with a copy-paste `claude mcp add` command.

**Revocation is immediate.** JWTs are valid for an hour, so `/mcp` doesn't rely on expiry. On every call it re-checks that the consent row still exists and that the organizer is still in the crew. Disconnecting deletes the consent and revokes that crew's refresh tokens.

**Discovery.** `/.well-known/oauth-protected-resource/mcp` (served by the plugin) and `/.well-known/oauth-authorization-server/api/auth` (RFC 8414). A 401 points at the former.

## Consequences

- Tested end to end with a real MCP client over HTTP (`npm run mcp:smoke`): token mode, the OAuth flow (registration, sign-in handoff, crew picker, narrowed consent, token exchange), and revocation of both kinds. The parity, scope, privacy and preview → confirm guarantees are unit-tested through an in-memory MCP client.
- Each call costs two extra queries (consent and membership). That's fine at our scale, and much cheaper than a revocation list.
- Open registration lets anyone create client rows. A grant still needs an organizer's sign-in and consent, but unused clients pile up (TECH_DEBT). CIMD (`@better-auth/cimd`) can replace open registration once the main clients support it.
- `BETTER_AUTH_URL` must be the public origin: the issuer, resource and redirects all come from it. The preview config pins the dev server to :3001 and sets it to match.
- Resources (`ocaptain://…`) from DESIGN §11.3 aren't served yet. Tools cover the same reads.
