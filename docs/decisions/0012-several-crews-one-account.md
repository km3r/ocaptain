# 0012: One account in several crews: labels, record links and the page's crew on every write

- Status: accepted (2026-12-03)
- Decided by: Claude (owner reported the bug: two captains made crews with the same name, one co-captains the other's)

## Context

ADR 0011 lets a captain co-captain other crews, so one account can organize several. The UI picks the crew from one cookie (`ocaptain_crew`, ADR 0006). With two crews called the same, three things went wrong:

1. **Indistinguishable.** The Home switcher, the agent crew picker and `/me` showed "Thursday Crew" twice. Only Home said which crew was open at all.
2. **Links broke across crews.** A link to an event, series or person in the other crew (from a co-captain, history or another tab) was "Not here", because commands report other crews' ids as not found.
3. **Writes landed in the wrong crew.** Server actions read the cookie at submit time, not the crew the page showed. After a switch in another tab, or Back to a page from before a switch, a form wrote into the crew switched to: "Save crew settings" overwrote the other crew's name, "Add player" and "New event" added to it, and an agent token was minted for it. With identical names, nobody would notice.

Also: memberships were ordered by name only, so with no cookie (it was a session cookie) the default crew could be either.

## Decision

- **Labels.** `listMemberships` returns `ownerName` and `label`: the name, plus "(yours)" or "(Alex’s)" when two of the account's crews share a name (case-insensitive), plus a number if that still repeats (`crewLabels`). Lists of crews show `label`. Pages of a captain with several crews name the crew they show (`CrewScope`).
- **Records switch crews.** Pages about one record call `requireCrewAt({ event | series | person }, path)`. If the record is in another of the account's crews, it redirects through `/switch-crew?to=…&next=…` (a route handler: rendering can't set cookies), which remembers that crew and returns. Records in crews the account doesn't organize stay "not found".
- **Writes act in the page's crew.** Crew pages wrap their content in `CrewScope` (`data-crew`). `CrewStamp`, mounted once in the app layout, adds `_crew` to every form's data on the `formdata` event, so plain forms, `ActionForm` and `ConfirmForm` all carry it without per-form code. `write(from, cmd, input)` takes the action's `FormData` (or a crew id from a client component) and runs in that crew via `actingCrew`, after checking the account still organizes it, and makes it the current crew. Without a stamp (no JavaScript) it uses the current crew, as before.
- **Stable default.** Memberships order by name, then oldest membership. The crew cookie lasts 400 days.

## Alternatives

- **Crew in the URL** (`/c/<crew>/events/…`). The most explicit, but every route, link, redirect and revalidation changes, and shared links get longer. Kept in reserve if crews ever need to be open side by side by design.
- **Refuse writes on a mismatch** ("you switched crews, reload"). Safe but surprising: the person did exactly what the page showed. Acting in the page's crew is what they meant.
- **A hidden field per form.** Explicit, but easy to forget on the next form; the `formdata` listener covers every form inside a crew page.

## Consequences

- Every new crew page wraps its content in `CrewScope`; record pages use `requireCrewAt`. Every server action passes its `FormData` to `write()` (the parameter is required, so the compiler asks).
- `/switch-crew` is a GET that changes which crew opens. A third-party page could trigger it, but only between the account's own crews, and writes still go to the crew each page shows.
- Without JavaScript, a stale page can still write into the current crew. Recorded in TECH_DEBT.md.
