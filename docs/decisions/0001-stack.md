# 0001: Next.js + Drizzle + Tailwind, TypeScript throughout

- Status: accepted (2026-12-02)
- Decided by: project owner (stack choice), Claude (details)

## Context

A small team tool, phone-first, a handful of organizers per crew, low traffic. It needs forms, lists, one interactive builder (lineups), and simple auth. One maintainer.

## Decision

- **Next.js (App Router)**, with server components and server actions. One deployable, no separate API.
- **Drizzle ORM** for a typed schema, SQL migrations checked into `drizzle/`.
- **Tailwind CSS v4** with the "Courtside" tokens in `globals.css`. No component kit. A small set of our own components.
- **Zod** for input validation at the action boundary.
- **Vitest** for unit tests of `src/domain`, plus DB tests against in-memory libSQL. Playwright for smoke flows when screens land.
- Business rules live in **`src/domain` as pure functions**, so they're testable without a DB or a browser.

## Consequences

- The App Router is opinionated and changes fast (see `AGENTS.md`). Read `node_modules/next/dist/docs/` before using unfamiliar APIs.
- No client state library. The lineup builder holds its own state and saves via a server action.
