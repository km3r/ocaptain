# ocaptain

Lineups, RSVPs and costs for a volleyball crew that plays everywhere: weekly leagues, tournaments, pickup and open gym.

- **Who's coming, and do we have a setter?** Position coverage per event.
- **If Sam's out, what's our lineup?** Multiple lineup options on a court diagram, with rotation and checks.
- **Who still owes?** Split a cost, then track who's paid.
- **Which chat is this in?** Every event links to its group chat, and "Copy update" writes the message for you.

Status: **M5, ready to deploy** (see [docs/DEPLOY.md](docs/DEPLOY.md)). Organizers sign in and run events, series, people, RSVPs, lineups (tap-to-place court, options, rotations, middle typewriting, checks) and money (split costs, lock shares, tick off who's paid, copy "who owes" for the chat). Optional player links give each person a private page with their games, what they owe and a calendar feed, and let them answer for themselves where the crew, series or event allows it. Agents such as Claude can do the same through the MCP server at `/mcp`: connect one in Settings → Agents. Every action goes through one command layer, so people and agents follow the same rules. See [docs/DESIGN.md](docs/DESIGN.md) and the milestones there.

## Getting started

Requires Node 24+.

```sh
npm install
cp .env.example .env.local   # then fill in the two secrets (see comments)
npm run db:seed        # creates ./data/dev.db with demo data and prints the demo login email
npm run dev            # http://localhost:3000
```

Sign in with the demo organizer (its password is `DEMO_LOGIN` in `src/db/seed.ts`), or create an account and start a fresh crew. `npm run db:seed -- --reset` starts over.

`npm run check` runs typecheck, lint and tests.

## Docs

- [Design](docs/DESIGN.md): problem, model, flows, screens, architecture
- [Decisions](docs/decisions/): ADRs
- [Design review](docs/reviews/2026-12-02-design-review.md)
- [Tech debt](docs/TECH_DEBT.md)
