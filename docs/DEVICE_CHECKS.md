# Real-device checks

Things the code and unit tests cover but nobody has tried on a real phone, app or client yet (TECH_DEBT, "Not yet tried for real"). Work through them against production with your own crew before telling other crews about ocaptain. Tick a box, date it, and then update or delete the matching TECH_DEBT row. If something fails, note the device, OS and app version.

You need an iPhone and, ideally, an Android phone, each with a player link for a person in your crew (People → the person → Private link).

## Push notifications (ADR 0016)

Needs `VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY` set in Vercel (`npm run push:keys`) and the `push.yml` workflow enabled.

- [ ] **iPhone**: open a player link in Safari, Share → Add to Home Screen, open it from the home screen (iOS only allows web push for installed apps), turn notifications on. Get a "moved up": with a capacity set and RSVPs open, put that person on the waitlist, then set someone who is in to Can't.
- [ ] **Android (Chrome)**: same, without installing.
- [ ] **Scheduled**: a game reminder arrives about a day before a game the person is in, and "RSVPs close soon" about 2 hours before a deadline for someone who hasn't answered. Check timing against the 15-minute Actions schedule.
- [ ] **Captain**: turn on push on your own account and get a "Needs attention" item.
- [ ] Tapping a notification opens the right page.

## Offline page (service worker)

- [ ] Install the app, open it once online, then turn on airplane mode and navigate: you get `/offline`, and Retry works when you're back online.

## Venmo pay links

- [ ] On a phone with Venmo installed, open a player link with a finalised charge and tap Pay on Venmo: Venmo opens to the right person, with the amount and the game in the note.
- [ ] Same on a phone without Venmo (should open the web profile).
- [ ] Tap to copy next to it copies the handle.

## Calendar feed and alarms

Subscribe from a player link (Calendar) or `/me`, and also download a single game's `.ics`.

- [ ] **iOS Calendar**: the feed shows the games; the alarm 1 hour before fires (subscribed feed and downloaded file, separately).
- [ ] **macOS Calendar**: same.
- [ ] **Android + Google Calendar**: "Add to Google Calendar" (shown on Android instead of webcal://, which Android can't open) opens Google's "Add calendar?" prompt, in the app or the browser, and the games show on the phone.
- [ ] **Google Calendar** (add by URL): games show; note whether the alarm survives (Google often drops them from subscribed feeds) and how long a change takes to appear.

## Link previews in chat apps

Paste an event's shared RSVP link, and the crew link, into each:

- [ ] **GroupMe**: the card shows the title and counts (GroupMe isn't on Next's `htmlLimitedBots` list, so this is the one most likely to show a bare link).
- [ ] iMessage, WhatsApp, and whatever else your crew uses.

## Agent connect (OAuth)

`e2e/agents.spec.ts` runs the whole connect flow and Disconnect on the e2e server; these check the real hosts.

- [ ] `npm run mcp:smoke -- --oauth` against production, after any change to agent connect.
- [ ] Connect from claude.ai as a custom connector, then Disconnect in Settings → Advanced → Agents, and check the next tool call fails.
