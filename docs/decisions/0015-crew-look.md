# 0015: A little personality: crew emoji, decorative crew colour, covers

- Status: accepted (2026-12-05)
- Decided by: the owner (level, where it shows, what colour may touch, cover levels, palette, no cover tiles in the app) and Claude (the rest)

## Context

The ideation review (B4, [2026-12-05](../reviews/2026-12-05-ideation-review.md)) compared ocaptain with Partiful, whose themed links feel worth opening. A link in the group chat is where a crew meets ocaptain, so a link that looks like _their_ crew's gets more taps. But ocaptain is a tool captains use courtside, and its colours already mean something: blue = in/covered, orange = short/owes (DESIGN §6, mockups). Personality must not blur that.

The owner compared three directions on real screens ([canvas](https://claude.ai/artifact/5dQk7nfUoaxUVH6JjSbRU4)): Subtle (emoji and a colour tile), Warm (a coloured header on links, cover tiles, a spots meter, kinder copy) and Playful (full-bleed colour, big emoji, chattier copy).

## Decision

**Warm, strong on links, light in the app** (owner's choice).

- **Links** (`/p`, `/r`): a full-width header band in the crew colour with the crew emoji and name; the event's cover in a big tile on an event link; a cover tile on each game card; a spots meter when there's a cap; a check on the chosen answer.
- **App**: Home's header takes the crew colour, with the emoji by the crew name. Nothing else. Cover tiles on captain cards were tried and dropped (owner, 2026-12-05): with no cover of its own, every card repeated the crew emoji.
- **Installed player links** get the crew's icon (`/p/<token>/icon/<size>`): its emoji on its colour. Superseded 2026-12-08: one generic ocaptain app for everyone ([ADR 0016](0016-web-push.md), last addendum).
- **Link previews**: `CoverMark` (`src/app/_ui/brand.tsx`) and `CREW_PALETTE` are there for the Open Graph card (ideation Q1, built on its own branch).

**The crew colour is decorative only** (owner's choice). It paints header bands, emoji tiles, preview cards and icons. Never buttons, chips, links, or anything that shows status. Four light shades, owner-approved: **Sand** (default, the court colour), **Sky**, **Clay**, **Chalk**. All keep ink and secondary text at 4.5:1 or better, and none repeats a status shade; `src/domain/look.test.ts` checks both. Sky sits near the "covered" blue, but tiles are squares with an emoji and never carry text, while status chips are pills with text and an icon (owner kept Sky).

**Covers at three levels** (owner's choice): the event's own, else its series', else the crew emoji, else 🏐 (`resolveCover`). A league sets its cover once for the season; one night can still have its own.

**One emoji, validated.** `parseEmoji` accepts exactly one grapheme that is an emoji (skin tones, ZWJ sequences, flags and keycaps count); text, two emoji or an emoji with words are refused. Empty clears. Inputs stay plain strings so MCP schemas stay simple; commands parse.

**Voice: warm, never guilt.** After answering: "See you there." / "Noted. Change it once you know." / "Thanks for saying." (`src/app/_ui/voice.ts`). No "sorry you can't make it", no sad faces, no streaks.

### Data and parity (DESIGN §11, ADR 0005)

- Columns, all nullable (migration `crew_look`, backward compatible): `crews.emoji`, `crews.color`, `series.cover_emoji`, `events.cover_emoji`. Null means "default" or "inherit".
- Commands: `update_crew` takes `emoji` and `color` (admin, undoable); `create_series` / `update_series` and `create_event` / `update_event` take `coverEmoji` (schedule, undoable, version-bumped like any edit).
- Reads: `get_crew` returns `emoji` (raw) and `color`; event summaries and player/link events carry a resolved `cover`, event details `coverOverride`, series `coverEmoji`; player and RSVP link views carry `look`.
- UI: Settings (emoji field with suggestions, colour swatches with names), and a Cover field on event and series forms.
- Tokens: `--color-crew-band` and `--color-crew-tile` follow `data-crew-color` on a subtree (CrewScope on captain pages, the page wrapper on links). `src/app/look-tokens.test.ts` keeps them equal to `CREW_PALETTE`, which generated images use.

## Consequences

- Generated images draw emoji with Twemoji, which `next/og` fetches from jsDelivr when it renders. If that fetch fails, the image fails; icons fall back to the browser's default. Accepted: it's an icon, and the page itself uses the system emoji font.
- Emoji look different per platform on pages (system font) and in icons (Twemoji). Accepted.
- A colour a later release adds and then drops reads as the default (`crewLook`), so a rollback can't break pages.
- Merging with the ideation branch: both added migration 0013. Whoever merges second drops theirs, merges, and runs `npm run db:generate -- --name <name>` again. The OG card should take the crew band as its background and `CoverMark` for the event's cover.
