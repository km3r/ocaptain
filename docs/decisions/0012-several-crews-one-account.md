# 0012: One account in several crews: labels, record links and the page's crew on every write

- Status: accepted (2026-12-03); revised 2026-12-04 (records no longer switch crews; see Revision)
- Decided by: Claude (owner reported the bug: two captains made crews with the same name, one co-captains the other's)

## Context

ADR 0011 lets a captain co-captain other crews, so one account can organize several. The UI picks the crew from one cookie (`ocaptain_crew`, ADR 0006). With two crews called the same, three things went wrong:

1. **Indistinguishable.** The Home switcher, the agent crew picker and `/me` showed "Thursday Crew" twice. Only Home said which crew was open at all.
2. **Links broke across crews.** A link to an event, series or person in the other crew (from a co-captain, history or another tab) was "Not here", because commands report other crews' ids as not found.
3. **Writes landed in the wrong crew.** Server actions read the cookie at submit time, not the crew the page showed. After a switch in another tab, or Back to a page from before a switch, a form wrote into the crew switched to: "Save crew settings" overwrote the other crew's name, "Add player" and "New event" added to it, and an agent token was minted for it. With identical names, nobody would notice.

Also: memberships were ordered by name only, so with no cookie (it was a session cookie) the default crew could be either.

## Decision

- **Labels.** `listMemberships` returns `ownerName` and `label`: the name, plus "(yours)" or "(Alex’s)" when two of the account's crews share a name (case-insensitive), plus a number if that still repeats (`crewLabels`). Lists of crews show `label`. Pages of a captain with several crews name the crew they show (`CrewScope`).
- **Records open in their own crew.** Pages about one record call `requireCrewAt({ event | series | person })`, which returns the session of whichever of the account's crews holds the record. The page shows it there, named by `CrewScope`, and its forms act there. Records in crews the account doesn't organize stay "not found". "New event" from a series page (`/events/new?series=…`) uses the series' crew the same way.
- **Only the switcher switches.** The current crew (the cookie: Home, Events, People, Money, Settings) changes only through the Home switcher, starting a crew, or joining one. Opening a record or saving a form in another crew leaves it alone.
- **Writes act in the page's crew.** Crew pages wrap their content in `CrewScope` (`data-crew`). `CrewStamp`, mounted once in the app layout, adds `_crew` to every form's data on the `formdata` event, so plain forms, `ActionForm` and `ConfirmForm` all carry it without per-form code. `write(from, cmd, input)` takes the action's `FormData` (or a crew id from a client component) and runs in that crew via `actingCrew`, after checking the account still organizes it. Without a stamp (no JavaScript) it uses the current crew, as before.
- **Stable default.** Memberships order by name, then oldest membership. The crew cookie lasts 400 days.

## Alternatives

- **Crew in the URL** (`/c/<crew>/events/…`). The most explicit, but every route, link, redirect and revalidation changes, and shared links get longer. Kept in reserve if crews ever need to be open side by side by design.
- **Refuse writes on a mismatch** ("you switched crews, reload"). Safe but surprising: the person did exactly what the page showed. Acting in the page's crew is what they meant.
- **A hidden field per form.** Explicit, but easy to forget on the next form; the `formdata` listener covers every form inside a crew page.

## Consequences

- Every new crew page wraps its content in `CrewScope`; record pages use `requireCrewAt`. Every server action passes its `FormData` to `write()` (the parameter is required, so the compiler asks).
- The Home switcher's form is keyed by the current crew. Next keeps pages mounted across navigations, and an uncontrolled `<select>` keeps the last choice, so without the key it could name a crew other than the one on screen.
- Without JavaScript, a stale page can still write into the current crew. Recorded in TECH_DEBT.md.

## Revision (2026-12-04)

The first version switched crews whenever a record from another crew opened (a redirect through a `/switch-crew` route) and whenever a form acted in another crew. In production, with Kyle co-captaining Alex's crew of the same name, switching "didn't work" and Money always showed Kyle's own $0:

- **Back switched crews.** Going Back to a page of the other crew opened it through `requireCrewAt`, which silently switched. Home, Money and the rest then showed that crew.
- **The switcher lied.** Home stays mounted across navigations, so its `<select>` kept the crew last picked while the page showed the other one. Picking the crew that seemed current did nothing.
- **Stale tabs switched too.** Saving in a tab of the other crew made that crew current for every other tab.

Together these looked like a switcher that did nothing. Now a record page shows its own crew without switching, writes don't switch, and the switcher is keyed. The `/switch-crew` route is gone: it was also a GET with a side effect. The e2e test "a captain of two crews with one name" walks these paths with client-side navigation, the way people move around the app, instead of only full page loads.

The Money tab also said "all settled" when the only charges were drafts. It now says how many drafts are waiting to be finalized.
