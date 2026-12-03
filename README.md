# ocaptain

Lineups, RSVPs and costs for a volleyball crew that plays everywhere: weekly leagues, tournaments, pickup and open gym.

- **Who's coming, and do we have a setter?** Position coverage per event.
- **If Sam's out, what's our lineup?** Multiple lineup options on a court diagram, with rotation and checks.
- **Who still owes?** Split a cost, then track who's paid.
- **Which chat is this in?** Every event links to its group chat, and "Copy update" writes the message for you.

Status: **M0**. Domain model, schema and seed are done; screens are next. See [docs/DESIGN.md](docs/DESIGN.md) and the milestones there.

## Getting started

Requires Node 24+.

```sh
npm install
cp .env.example .env.local
npm run db:seed        # creates ./data/dev.db with demo data
npm run dev            # http://localhost:3000
```

`npm run check` runs typecheck, lint and tests.

## Docs

- [Design](docs/DESIGN.md): problem, model, flows, screens, architecture
- [Decisions](docs/decisions/): ADRs
- [Design review](docs/reviews/2026-12-02-design-review.md)
- [Tech debt](docs/TECH_DEBT.md)
