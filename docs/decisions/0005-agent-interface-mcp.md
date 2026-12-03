# 0005: Agent control through a remote MCP server over a shared command layer

- Status: accepted (2026-12-03)
- Decided by: project owner (goal: full control from Claude Duet or similar), Claude (approach)

## Context

The owner wants to run ocaptain from an agent such as **Claude Duet**. Per its announcement (Oct 2026), Duet acts through apps connected to the user's Claude account (a marketplace of connectors), checks them every few hours, sends a morning brief, and asks for approval before sending messages, paying, signing or deleting. It also has its own browser. The announcement doesn't document how a custom app connects. Claude's connector ecosystem is built on MCP, and claude.ai supports custom remote MCP connectors.

## Options

1. **Browser only**: let the agent drive the web UI. Zero extra work, but fragile, slow, and there are no structured previews to approve.
2. **REST API + OpenAPI**: structured, but no standard way for Claude clients to discover and connect it.
3. **Remote MCP server over a shared command layer**: the agent gets typed tools with annotations, and the UI and the agent share one implementation.

## Decision

Option 3, with option 1 kept viable as a fallback (semantic, accessible UI).

- All reads and writes are **commands** in `src/core/commands`: Zod input, crew-scoped. Writes are audited to `activity`. Server actions and MCP tools are adapters. A parity test keeps them identical.
- `/mcp` (Streamable HTTP, `@modelcontextprotocol/sdk`), OAuth 2.1 with per-crew **scopes**.
- Consequential tools use **preview → confirm** with an HMAC `confirm_token` bound to tool, params, actor and target version (10-minute TTL). MCP elicitation is used when the client supports it.
- `get_attention` is the proactive surface, matching Duet's poll-and-brief model. `list_activity(since)` lets pollers see changes cheaply.
- ocaptain never sends messages or moves money. `draft_chat_update` returns text plus the chat link, and the agent sends it through its own connectors under its own approval.

## Consequences

- M1 builds the command layer first, and screens call commands. M1.5 exposes them over MCP.
- Every new feature is "done" only when its command, UI and tool all exist (parity test).
- Unknown: whether Duet (in preview) accepts custom connectors yet. If not, the same server works with Claude Code, Desktop and claude.ai today, and with Duet once custom connectors or a marketplace listing are available. Revisit when Anthropic publishes Duet developer docs.
- An OAuth provider is now in scope (Better Auth's OAuth/MCP plugin or equivalent). Its choice gets recorded when M1.5 starts.
