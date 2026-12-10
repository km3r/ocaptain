# ocaptain

Lineups, RSVPs and costs for a volleyball crew that plays everywhere: weekly leagues, tournaments, pickup and open gym.

A rec volleyball "team" usually isn't one team. It's a pool of people who form different line-ups for a Tuesday league, a one-day tournament, Sunday beach 2s and a drop-in open gym, and today that lives across group chats, notes apps and Venmo requests. ocaptain keeps it in one place for the captain, and answers four questions:

- **Who's coming Thursday, and do we have a setter?**
- **If Sam can't make it, what's our lineup?**
- **Who still owes for the league fee?**
- **Which chat is this game in again?**

It's a phone-first web app (installable), built for using courtside.

## What it does

### The week at a glance

<p>
  <img src="docs/screenshots/home.png" width="260" alt="Home: Needs attention, then this week's games with headcount and position coverage chips">
  <img src="docs/screenshots/event.png" width="260" alt="An event: who's coming, coverage by position, and the lineups">
</p>

Home lists the next games with how many are in against how many the format needs, and **coverage chips** per position (blue is covered, orange is short), so a full court with no setter still stands out. **Needs attention** says what to do next, most urgent first: a game soon that's short a middle, maybes to chase, money still owed.

On an event, tap anyone's status to set it, or paste a list of names from the group chat into **Add people**. A full game keeps a waitlist that moves up by itself while RSVPs are open. Games can stand alone or belong to a **series** (a league season, a tournament, a weekly open gym) that shares a format, venue, chat link and roster, and generates the weekly games for you.

### Lineups

<p>
  <img src="docs/screenshots/lineup.png" width="260" alt="The lineup builder: starting rotation, the court with players in serve order, the libero, the bench and checks">
</p>

Build several plans per game ("Plan A", "if Ren comes") on a court diagram: tap a player, then a spot. Pick the starting rotation and step through all six; the libero comes in for whichever middle is in the back row. **Suggest a lineup** fills the court with the best fit from who's in, and checks flag players who aren't confirmed, are off-position or break a coed rule. Formats cover 6s (5-1, 6-2, rec), 4s, 2s and open gym, plus an optional "middle typewriting" house rule for a team with one middle.

### Money

<p>
  <img src="docs/screenshots/money.png" width="260" alt="Money: total outstanding, who owes what, and estimates not locked yet">
</p>

Add a court rental or league fee to a game or a season. It's an estimate that follows the answers until you **lock the amounts**; locked shares never change on their own, and changing the split keeps what people already paid. Tick people off as they pay, and copy a "who owes" message for the chat. ocaptain records payments; it never moves money.

### Players answer for themselves, if you want

<p>
  <img src="docs/screenshots/shared-link.png" width="260" alt="A shared RSVP link for one game: pick your name or add it, then answer">
  <img src="docs/screenshots/player-link.png" width="260" alt="A player's private link: their games, In / Maybe / Can't, add to calendar, and what they owe">
</p>

Every game and series has a **shared RSVP link** to drop in the group chat: whoever opens it picks their name (or adds it) and taps In, Maybe or Can't. A **private link** per person shows just their games, what they owe and how to pay, with calendar files and opt-in push notifications. Players can keep their games on an account to see every crew they play in at once. All of it is optional: every screen works for a captain who never shares a link and copies answers from the chat themselves.

### Group chat, without a chat

ocaptain has no chat of its own and sends no messages (the one exception is push notifications people turn on for their own device). Each game links to its group chat, and **Copy update**, **Copy who owes** and **Copy recap** write ready-to-paste messages.

### Agents

Everything a captain can do, an AI agent such as Claude can do too, through an [MCP](https://modelcontextprotocol.io) server at `/mcp`: check who's coming, set answers from the chat, build lineups, draft messages. Connect one in Settings → Advanced → Agents, with OAuth and scopes you choose (or a personal access token). Consequential actions, like cancelling a game or locking amounts, return a preview and a confirm token first, and every change an agent makes shows in Activity with Undo.

## How it's built

- **Next.js** (App Router, server components and server actions) with **TypeScript** in strict mode, **Tailwind CSS** v4 and a small set of in-house components.
- **Drizzle ORM on libSQL**: a SQLite file in development, in-memory in tests, [Turso](https://turso.tech) in production. Times are stored in UTC; money is integer cents.
- **Better Auth** for captain accounts and for OAuth 2.1 for agents. Player and shared RSVP links are signed tokens with no session.
- **One command layer.** Every read and write is a typed, crew-scoped command in `src/core/commands`, with Zod input, a scope and an activity log entry with undo data. Server actions (the UI) and MCP tools (agents) are thin adapters over the same commands, and a parity test checks that every command is a tool.
- **Pure domain rules** in `src/domain`: formats, coverage, lineup checks and rotations, cost splits, recurrence, time zones. No database or React there, and every rule has unit tests.
- **Web push** on `node:crypto` (RFC 8291/8292), opt-in per device, sent by a scheduled job.
- **Tests**: Vitest for domain rules and commands (against in-memory libSQL), and Playwright end-to-end tests that gate every deploy.
- **Deploys** from GitHub Actions to Vercel, migrating the database before the new code goes live.

```
src/
  domain/      volleyball and money rules (pure)
  core/        commands, preview → confirm tokens, the MCP server, push, accounts
  db/          Drizzle schema, client, migrations runner, demo seed
  lib/         auth, sessions and links (who is acting in which crew), rate limits
  app/         pages, server actions, /mcp, /p (player links), /r (shared links)
drizzle/       generated SQL migrations
e2e/           Playwright tests
docs/          design, decisions (ADRs), reviews, deploy guide
```

## Run it locally

Requires Node 24.

```sh
npm install
cp .env.example .env.local
```

In `.env.local`, set `BETTER_AUTH_SECRET`, `CONFIRM_SECRET` and `PLAYER_LINK_SECRET` to three different random values of 32+ characters, for example from:

```sh
node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"
```

Then:

```sh
npm run db:seed        # ./data/dev.db with a demo crew; prints the demo login, a player link and an RSVP link
npm run dev            # http://localhost:3000
```

Sign in as the demo captain (the password is `DEMO_LOGIN` in `src/db/seed.ts`), or create an account and start your own crew, or try a sample crew from the welcome screen. `npm run db:seed -- --reset` starts over with games dated around today.

| Command                          | What it does                                             |
| -------------------------------- | -------------------------------------------------------- |
| `npm run check`                  | Typecheck, lint and unit tests                           |
| `npm run e2e`                    | Playwright end-to-end tests against a fresh demo crew    |
| `npm run db:generate`            | A new migration after editing `src/db/schema.ts`         |
| `npm run db:migrate`             | Apply migrations to `DATABASE_URL`                       |
| `npm run push:keys`              | VAPID keys, to try push notifications                    |
| `npm run mcp:smoke`              | Drive a running `/mcp` as an MCP client                  |
| `npm run screenshots [-- <url>]` | Retake the screenshots in this README from a running app |

To connect Claude Code to your local server, make a personal access token in Settings → Advanced → Agents, then:

```sh
claude mcp add --transport http ocaptain http://localhost:3000/mcp --header "Authorization: Bearer ocp_…"
```

## Docs

- [Design](docs/DESIGN.md): the problem, domain model, flows, screens, architecture and the agent interface. The source of truth for behaviour.
- [Decisions](docs/decisions/): ADRs for choices with trade-offs.
- [Deploying](docs/DEPLOY.md): Vercel, Turso and GitHub Actions.
- [Reviews](docs/reviews/): design, security, UX and complexity reviews.
- [Tech debt](docs/TECH_DEBT.md) and [device checks](docs/DEVICE_CHECKS.md): known shortcuts, and what still needs trying on a real phone.
- [CLAUDE.md](CLAUDE.md): working notes for contributors and coding agents.
