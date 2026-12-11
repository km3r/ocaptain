/**
 * The flows that matter most, in a real browser on a phone-sized screen,
 * against a fresh demo crew (scripts/e2e-server.mts). Rules are unit-tested;
 * these check the pages, forms, redirects and cookies around them.
 */
import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { DEMO_LOGIN, DEMO_SUB_LOGIN } from "../src/db/seed";

const run = Date.now().toString(36);
/** Throwaway test accounts on the e2e server only. */
const newAccount = (who: string) => ({
  name: `${who} E2E`,
  email: `${who.toLowerCase()}-${run}@ocaptain.test`,
  password: `e2e-${run}-${who}-pw`,
});

async function signIn(page: Page, email: string = DEMO_LOGIN.email, password: string = DEMO_LOGIN.password) {
  await page.goto("/sign-in");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
}

async function signUp(page: Page, a: ReturnType<typeof newAccount>) {
  await page.getByLabel("Your name").fill(a.name);
  await page.getByLabel("Email").fill(a.email);
  await page.getByLabel("Password").fill(a.password);
  await page.getByRole("button", { name: "Create account" }).click();
}

/**
 * Open a person's page by a fresh load. (After a client-side navigation Next
 * keeps the previous page in the DOM, hidden, so labels would match twice.)
 */
async function openPerson(page: Page, name: string) {
  await page.goto("/people");
  const href = await page.getByRole("link", { name: new RegExp(`^${name}`) }).getAttribute("href");
  await page.goto(href ?? "/people");
}

let captainSession: Awaited<ReturnType<BrowserContext["storageState"]>> | undefined;

/**
 * The demo captain, signed in, in a browser of their own. Signs in once per
 * worker and copies that session into later browsers: the server allows 8
 * sign-ins per email in 15 minutes (src/core/rate-limit.ts), which the suite
 * would otherwise use up, leaving a retry nothing but "Too many tries".
 */
async function captain(browser: Browser) {
  const page = await (await browser.newContext({ storageState: captainSession })).newPage();
  if (captainSession) await page.goto("/");
  else await signIn(page);
  await expect(page.getByRole("heading", { name: "This week" })).toBeVisible();
  captainSession ??= await page.context().storageState();
  return page;
}

test("the captain sees the week, including an unpaid season fee; Events has the full schedule", async ({ browser }) => {
  const page = await captain(browser);
  const attention = page.getByRole("region", { name: /Needs attention/ });
  await expect(attention).toContainText("season fee");
  await expect(page.getByRole("region", { name: /^(Next up|On now)$/ }).getByRole("article")).toHaveCount(1);
  // Home has no filter: the schedule, its filter and Share for every game this week are on Events.
  await expect(page.getByRole("navigation", { name: "Filter by kind" })).toHaveCount(0);
  await page.getByRole("link", { name: "Full schedule" }).click();
  await expect(page.getByRole("navigation", { name: "Filter by kind" }).getByRole("link")).toHaveCount(5);
  await page.getByRole("link", { name: "League", exact: true }).click();
  await expect(page).toHaveURL(/kind=league/);
});

test("signing up with an email that has an account doesn't say so outright", async ({ browser }) => {
  const page = await (await browser.newContext()).newPage();
  await page.goto("/sign-up");
  await signUp(page, { name: "Someone", email: DEMO_LOGIN.email, password: `e2e-${run}-taken-pw` });
  await expect(
    page.getByText(
      "Couldn't create an account with that email. If you already have one, sign in or reset your password.",
    ),
  ).toBeVisible();
  await expect(page.getByText(/already exists/)).toHaveCount(0);
});

test("opening an event from a scrolled Home starts at its title", async ({ browser }) => {
  const page = await captain(browser);
  await page.mouse.wheel(0, 600);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(100);
  await page
    .getByRole("link", { name: /Saturday 4s/ })
    .first()
    .click();
  await expect(page.getByRole("heading", { name: "Saturday 4s", level: 1 })).toBeInViewport();
});

test("names pasted from the chat that aren't in the crew yet: the rest save, one tap adds them", async ({
  browser,
}) => {
  const page = await captain(browser);
  await page.goto("/events");
  const href = await page
    .getByRole("article")
    .filter({ hasText: "Saturday 4s" })
    .getByRole("link")
    .first()
    .getAttribute("href");
  await page.goto(href ?? "/events");
  const add = page.locator("details").filter({ hasText: "Add people" });
  await add.locator("summary").click();
  const newbie = `Zed ${run}`;
  await add.getByLabel("Or paste names").fill(`Ren, ${newbie}`);
  await add.getByRole("button", { name: "Add", exact: true }).click();
  await expect(add.getByText(`${newbie} isn’t in the crew yet.`)).toBeVisible();
  await add.getByRole("button", { name: `Add ${newbie} and mark them In` }).click();
  await expect(add.getByText(`Added ${newbie} to the crew and marked them In.`)).toBeVisible();
  await page.reload();
  // The list folds under the chips: open while the game is short, closed once the lineup is full.
  const list = page.locator("details").filter({ has: page.locator("summary", { hasText: /^Everyone \(\d+\)$/ }) });
  const short = await page.getByText(/^Short /).isVisible();
  expect(await list.evaluate((d) => (d as HTMLDetailsElement).open)).toBe(short);
  if (!short) await list.locator("summary").first().click();
  await expect(page.getByRole("link", { name: newbie })).toBeVisible();
});

test("enough people: invites nobody answered come off the list in one tap, or one at a time; regulars stay", async ({
  browser,
}) => {
  const page = await captain(browser);
  await page.goto("/events");
  const href = await page
    .getByRole("article")
    .filter({ hasText: "Week 7" })
    .getByRole("link")
    .first()
    .getAttribute("href");
  await page.goto(href ?? "/events");
  const rsvps = page.getByRole("region", { name: "Who’s coming" });
  // The list folds once the lineup is full: open it before tapping people.
  const openList = async () => {
    const list = rsvps.locator("details").filter({ has: page.locator("summary", { hasText: /^Everyone \(\d+\)$/ }) });
    if (!(await list.evaluate((d) => (d as HTMLDetailsElement).open))) await list.locator("summary").first().click();
  };
  // Week 7's regulars show as no answer through the roster; ask three subs too.
  const add = page.locator("details").filter({ hasText: "Add people" });
  await add.locator("summary").click();
  await add.getByLabel("Or paste names").fill("Omar, Lena, Marcus");
  await add.locator('select[name="status"]').selectOption("invited");
  await add.getByRole("button", { name: "Add", exact: true }).click();
  await expect(add.getByText(/Week 7 vs Sideout: Omar invited/)).toBeVisible();

  // One at a time, from the status popover.
  await page.goto(href ?? "/events");
  await openList();
  await rsvps.getByLabel("Marcus: Not answered. Change").click();
  await rsvps.getByRole("button", { name: "Remove Marcus from this game" }).click();
  await expect(rsvps.getByRole("link", { name: "Marcus" })).toHaveCount(0);

  // The rest in one tap; the regulars (Diego among them) stay, with no Remove in their popover.
  await page.goto(href ?? "/events");
  await rsvps.getByRole("button", { name: "Remove the 2 with no answer" }).click();
  await expect(rsvps.getByText("Week 7 vs Sideout: removed Lena and Omar. Undo in Activity.")).toBeVisible();
  await page.goto(href ?? "/events");
  await openList();
  await expect(rsvps.getByRole("link", { name: "Omar" })).toHaveCount(0);
  await expect(rsvps.getByRole("button", { name: /with no answer/ })).toHaveCount(0);
  await rsvps.getByLabel("Diego: Not answered. Change").click();
  await expect(rsvps.getByRole("button", { name: /^Remove Diego/ })).toHaveCount(0);
});

test("the captain adds themselves and subscribes to their games from /me", async ({ browser, request }) => {
  const page = await captain(browser);
  await page.goto("/people");
  const card = page.getByRole("region", { name: "Playing too?" });
  await expect(card.getByLabel("Who are you on the list?")).toHaveValue(/.+/); // "I'm Maya" preselected
  await card.getByRole("button", { name: "Add me" }).click();
  await expect(page.getByText("Maya (you)")).toBeVisible();

  await page.goto("/me");
  await expect(page.getByRole("heading", { name: "Hey Maya" })).toBeVisible();
  await page.getByRole("button", { name: "Add my games to my calendar" }).click();
  const url = await page.getByLabel("Calendar link").inputValue();
  expect(url).toMatch(/\/cal\/.+\/games\.ics$/);
  // The phone project is a Pixel (Android): no webcal:// handler there, so Google Calendar's "Add calendar" leads.
  const google = await page.getByRole("link", { name: "Add to Google Calendar" }).getAttribute("href");
  expect(google).toMatch(/^https:\/\/calendar\.google\.com\/calendar\/render\?cid=webcal%3A%2F%2F/);
  expect(await page.getByRole("link", { name: "Open in another calendar app" }).getAttribute("href")).toMatch(
    /^webcal:/,
  );

  const feed = await request.get(url);
  expect(feed.status()).toBe(200);
  expect(feed.headers()["content-type"]).toContain("text/calendar");
  expect(await feed.text()).toContain("BEGIN:VEVENT");
});

test("account endpoints are closed to scripts (the sign-in form still works: every other test uses it)", async ({
  request,
}) => {
  // Mirrors CLOSED_AUTH_PATHS in src/lib/auth.ts (importing it here would start the auth module).
  for (const path of ["/sign-in/email", "/sign-up/email", "/request-password-reset", "/reset-password"]) {
    const r = await request.post(`/api/auth${path}`, { data: { email: "maya@example.test", password: "x" } });
    expect(r.status(), path).toBe(404);
  }
});

test("Settings is a short list of rows: each opens its page, Settings stays the tab, and Back returns", async ({
  browser,
}) => {
  const page = await captain(browser);
  await page.goto("/settings");
  const rows = page.getByRole("list", { name: "Crew settings" });
  await expect(rows.getByRole("link", { name: /^Captains/ })).toContainText(/\d+ captains?/);
  await expect(rows.getByRole("link", { name: /^Venues/ })).toContainText(/venue/);
  await rows.getByRole("link", { name: /^Venues/ }).click();
  await expect(page).toHaveURL(/\/settings\/venues$/);
  await expect(page.getByRole("heading", { name: "Venues", exact: true })).toBeVisible();
  const tab = page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Settings" });
  await expect(tab).toHaveAttribute("aria-current", "page");

  // Back to the list, then Your account: short notification labels, each with its detail underneath.
  await page.getByRole("main").getByRole("link", { name: "Settings", exact: true }).click();
  await expect(page).toHaveURL(/\/settings$/);
  await page
    .getByRole("list", { name: "More settings" })
    .getByRole("link", { name: /^Your account/ })
    .click();
  const toYou = page.getByRole("region", { name: "Notifications to you" });
  await expect(toYou.getByLabel(/^Urgent things/)).toBeVisible();
  await expect(toYou).toContainText("A game soon that’s short a position");

  // Help: topics folded, each opens in place.
  await page.goto("/settings");
  await page.getByRole("list", { name: "Help" }).getByRole("link", { name: /^Help/ }).click();
  await expect(page).toHaveURL(/\/settings\/help$/);
  const money = page.getByRole("list", { name: "Help topics" }).getByText("Money", { exact: true });
  await expect(page.getByText(/Until you Lock amounts/)).toBeHidden();
  await money.click();
  await expect(page.getByText(/Until you Lock amounts/)).toBeVisible();
});

test("a co-captain joins with an invite link, signing up on the way", async ({ browser }) => {
  const maya = await captain(browser);
  await maya.goto("/settings/captains");
  await maya.getByRole("button", { name: "Invite a co-captain…" }).click();
  await maya.getByRole("button", { name: "Make invite link" }).click();
  const link = await maya.getByLabel("Co-captain invite link").inputValue();
  expect(link).toMatch(/\/join\/[A-Za-z0-9_-]{32}$/);

  const casey = newAccount("Casey");
  const page = await (await browser.newContext()).newPage();
  await page.goto(link);
  await expect(page.getByRole("heading", { name: "Join Thursday Crew as co-captain" })).toBeVisible();
  await page.getByRole("link", { name: "Create an account" }).click();
  await expect(page.getByText("After that, you'll join the crew as a co-captain.")).toBeVisible();
  await signUp(page, casey);
  await page.getByRole("button", { name: `Join as ${casey.name}` }).click();
  await expect(page.getByRole("heading", { name: "This week" })).toBeVisible();
  await page.goto("/settings/captains");
  await expect(page.getByRole("region", { name: "Captains" })).toContainText("you're a co-captain");

  // The link is spent.
  const late = await (await browser.newContext()).newPage();
  await late.goto(link);
  await expect(late.getByRole("heading", { name: "Invite not working" })).toBeVisible();

  // The owner can manage the new co-captain.
  await maya.reload();
  await expect(maya.getByText(`Manage ${casey.name}`)).toBeVisible();
});

test("a player answers on their link, then keeps it on an account", async ({ browser }) => {
  const maya = await captain(browser);
  await openPerson(maya, "Jordan");
  const link = await maya.getByLabel("Jordan’s player link").inputValue();

  const page = await (await browser.newContext()).newPage();
  await page.goto(link);
  await expect(page.getByRole("heading", { name: "Hey Jordan" })).toBeVisible();
  // Open gym repeats weekly: answer for the first one.
  const openGym = page.getByRole("group", { name: "Your RSVP for Lincoln HS open gym" }).first();
  await openGym.getByRole("button", { name: "In" }).click();
  await expect(page.getByText("See you there.")).toBeVisible();
  await expect(openGym.getByRole("button", { name: "In" })).toHaveAttribute("aria-pressed", "true");
  // Installed, it's the one ocaptain app, which opens this link while Jordan has no account (ADR 0016).
  const href = (await page.locator('link[rel="manifest"]').getAttribute("href")) ?? "";
  const manifest = await (await page.request.get(new URL(href, link).href)).json();
  expect(manifest.id).toBe("/");
  const start = new URL(manifest.start_url, link).href;
  expect((await page.request.get(start, { maxRedirects: 0 })).headers().location).toBe(link);
  const icon = await page.request.get(new URL(manifest.icons[0].src, link).href);
  expect(icon.headers()["content-type"]).toBe("image/png");

  await page.getByRole("link", { name: "Keep this on an account (optional)" }).click();
  await page.getByRole("link", { name: "Create an account" }).click();
  await signUp(page, newAccount("Jordan"));
  await page.getByRole("button", { name: "Save to my account" }).click();
  await expect(page).toHaveURL(/\/me$/);
  // With an account, the same app opens My games.
  expect((await page.request.get(start, { maxRedirects: 0 })).headers().location).toMatch(/\/me$/);
  await expect(page.getByText("Thursday Crew").first()).toBeVisible();
  await expect(
    page.getByRole("group", { name: "Your RSVP for Lincoln HS open gym" }).first().getByRole("button", { name: "In" }),
  ).toHaveAttribute("aria-pressed", "true");

  // The organizer sees that Jordan has an account, not which one.
  await maya.reload();
  await expect(maya.getByRole("region", { name: "Private link" })).toContainText("Account linked");
  await expect(maya.getByRole("region", { name: "Private link" })).not.toContainText("@ocaptain.test");
});

test("a series RSVP link for the chat: someone adds their name and answers", async ({ browser }) => {
  const maya = await captain(browser);
  await maya.goto("/events");
  const series = maya.locator('a[href^="/series/"]', { hasText: "Lincoln HS open gym" }).first();
  await maya.goto((await series.getAttribute("href")) ?? "/events");
  // Links are always on (ADR 0018): nothing to make, and the URL says which link it is.
  const card = maya.getByRole("region", { name: "Share" });
  await expect(card.getByRole("button", { name: /Make/ })).toHaveCount(0);
  await expect(card.getByRole("button", { name: /Turn off/ })).toHaveCount(0);
  const link = await card.getByLabel("RSVP link for Lincoln HS open gym").inputValue();
  expect(link).toMatch(/\/r\/lincoln-hs-open-gym\/[\w-]+\.[\w-]+$/);

  const page = await (await browser.newContext()).newPage();
  // Links pasted before they had a name (/r/<token>) still open the same page.
  await page.goto(link.replace(/\/r\/[a-z0-9-]+\//, "/r/"));
  await expect(page.getByRole("heading", { name: "Lincoln HS open gym", level: 1 })).toBeVisible();
  await page.goto(link);
  await expect(page.getByRole("heading", { name: "Who are you?" })).toBeVisible();
  const name = `Kai ${run}`;
  await page.getByLabel("Not on the list? Add your name").fill(name);
  await page.getByRole("button", { name: "Add me" }).click();
  await expect(page.getByText(`Answering as ${name}`)).toBeVisible();
  // The name picker folds away, so the games come straight after.
  await expect(page.getByRole("heading", { name: "Who are you?" })).toBeHidden();

  // Every open gym night is on the link; answer the second one.
  const second = page.getByRole("group", { name: "Your RSVP for Lincoln HS open gym" }).nth(1);
  await second.getByRole("button", { name: "Maybe" }).click();
  await expect(page.getByText("Noted. Change it once you know.")).toBeVisible();
  await page.reload();
  await expect(
    page
      .getByRole("group", { name: "Your RSVP for Lincoln HS open gym" })
      .nth(1)
      .getByRole("button", { name: "Maybe" }),
  ).toHaveAttribute("aria-pressed", "true");

  // A series link answers every game in one tap.
  await page.getByRole("button", { name: "In for all" }).click();
  await expect(page.getByText(/^In for \d+ games\. See you there\./)).toBeVisible();
  await expect(
    page.getByRole("group", { name: "Your RSVP for Lincoln HS open gym" }).nth(1).getByRole("button", { name: "In" }),
  ).toHaveAttribute("aria-pressed", "true");

  // Someone else on the same phone: switch names without losing the add box.
  await page.getByText("Not Kai? Switch or add your name").click();
  await expect(page.getByLabel("Not on the list? Add your name")).toBeVisible();
  await page.getByRole("button", { name: "Jordan", exact: true }).click();
  await expect(page.getByText("Answering as Jordan")).toBeVisible();

  // The captain sees who answered, through the link.
  await maya.goto("/activity");
  await expect(maya.getByText(`${name} added their name on the series link for Lincoln HS open gym`)).toBeVisible();
});

test("one share card on an event: game details or a short line, names optional, Replace under More", async ({
  browser,
}) => {
  const maya = await captain(browser);
  await maya.goto("/events");
  const pickup = maya.locator('a[href^="/events/"]', { hasText: "Saturday 4s" }).first();
  await maya.goto((await pickup.getAttribute("href")) ?? "/events");
  const card = maya.getByRole("region", { name: "Share" });
  // The two old cards are one now.
  await expect(maya.getByRole("region", { name: /Update for|RSVP link for the chat/ })).toHaveCount(0);
  const link = await card.getByLabel("RSVP link for Saturday 4s").inputValue();
  const message = card.getByLabel("Message for the chat");
  // The game details end with this event's link.
  expect((await message.inputValue()).endsWith(`RSVP: ${link}`)).toBe(true);
  await expect(card.getByRole("button", { name: "Copy", exact: true })).toBeVisible();
  await expect(card.getByRole("link", { name: "Open WhatsApp" })).toBeVisible();

  // Off: one short line and the link; the names box goes with the details.
  const details = card.getByLabel("Include game details");
  await details.uncheck();
  await expect(card.getByLabel("Name who hasn’t answered")).toHaveCount(0);
  await expect(message).toHaveValue(/In or out\? Tap your name: /);
  const short = (await message.inputValue()).split("\n");
  expect(short).toEqual([expect.stringMatching(/^Saturday 4s · /), `In or out? Tap your name: ${link}`]);
  await details.check();
  await expect(card.getByLabel("Name who hasn’t answered")).toBeVisible();

  // "More" holds Replace link, with a preview first; the old link stops working.
  await card.getByText("More", { exact: true }).click();
  await card.getByRole("button", { name: "Replace link…" }).click();
  await card.getByRole("button", { name: "Replace link", exact: true }).click();
  await expect(maya.getByText("Replaced the RSVP link for Saturday 4s")).toBeVisible();
  const page = await (await browser.newContext()).newPage();
  await page.goto(link);
  await expect(page.getByRole("heading", { name: "Link not working" })).toBeVisible();
  await maya.reload();
  const fresh = await maya.getByRole("region", { name: "Share" }).getByLabel("RSVP link for Saturday 4s").inputValue();
  expect(fresh).not.toBe(link);
  await page.goto(fresh);
  await expect(page.getByRole("heading", { name: "Saturday 4s" })).toBeVisible();
});

test("editing a person: a clashing second save is refused, not lost; unsaved edits survive switching tabs", async ({
  browser,
}) => {
  const a = await captain(browser);
  const b = await captain(browser);
  for (const p of [a, b]) {
    await openPerson(p, "Diego");
    // View first: the form is folded under "Edit details".
    await expect(p.getByLabel("Nickname")).toBeHidden();
    await p.getByText("Edit details", { exact: true }).click();
  }
  // New each attempt: a retry finds Diego as the last attempt left him, and saving the same nickname changes nothing.
  const nickname = `D-Train ${Date.now().toString(36)}`;
  await a.getByLabel("Nickname").fill(nickname);
  await a.getByRole("button", { name: "Save", exact: true }).click();
  await expect(a.getByText("Saved.")).toBeVisible();

  await b.getByLabel("Nickname").fill("Big D");
  await b.getByRole("button", { name: "Save", exact: true }).click();
  await expect(b.getByText(/Diego changed since you opened it/)).toBeVisible();
  // B's unsaved "Big D" is kept as a draft, but doesn't come back over A's newer save.
  await b.reload();
  await expect(b.getByLabel("Nickname")).toHaveValue(nickname);
  await expect(b.getByText(/Someone saved this since you started editing/)).toBeVisible();

  // Unsaved edits survive switching tabs (no sign-in of its own: sign-ins are rate limited per email).
  await openPerson(a, "Ben");
  await a.getByText("Edit details", { exact: true }).click();
  await a.getByLabel("Nickname").fill("Benny");
  await a.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Money", exact: true }).click();
  await expect(a.getByRole("heading", { name: "Money" })).toBeVisible();
  await openPerson(a, "Ben");
  // The fold opens by itself to show them.
  await expect(a.getByLabel("Nickname")).toBeVisible();
  await expect(a.getByLabel("Nickname")).toHaveValue("Benny");
  await expect(a.getByText("Your unsaved changes are back.", { exact: false })).toBeVisible();
  // "Discard changes" drops them, for good.
  await a.getByRole("button", { name: "Discard changes", exact: true }).click();
  await expect(a.getByLabel("Nickname")).toHaveValue("");
  await a.reload();
  await expect(a.getByLabel("Nickname")).toHaveValue("");
});

test("a captain of two crews with one name: labelled, records open in their crew, only the switcher switches", async ({
  browser,
}) => {
  // Another captain starts a crew called the same as Maya's and makes her a co-captain.
  // Named per attempt: a retry finds Maya still in the last attempt's crew, which must not share this label.
  const alexAccount = { ...newAccount("Alex"), name: `Alex ${run.slice(-3)}` };
  const alexLabel = `Thursday Crew (${alexAccount.name}’s)`;
  const alex = await (await browser.newContext()).newPage();
  await alex.goto("/sign-up");
  await signUp(alex, alexAccount);
  await alex.getByLabel("Crew name").fill("Thursday Crew");
  await alex.getByRole("button", { name: "Start crew" }).click();
  await expect(alex.getByRole("heading", { name: "This week" })).toBeVisible();
  await alex.goto("/settings/captains");
  await alex.getByRole("button", { name: "Invite a co-captain…" }).click();
  await alex.getByRole("button", { name: "Make invite link" }).click();
  const invite = await alex.getByLabel("Co-captain invite link").inputValue();

  const maya = await captain(browser);
  await maya.goto("/events");
  const mine = await maya
    .getByRole("link", { name: /Saturday 4s/ })
    .first()
    .getAttribute("href");
  expect(mine).toMatch(/^\/events\//);
  await maya.goto(invite);
  await maya.getByRole("button", { name: /^Join as / }).click();
  await expect(maya.getByRole("heading", { name: "This week" })).toBeVisible();

  // The switcher tells the two apart; she's in Alex's now.
  const crew = maya.getByLabel("Crew");
  for (const label of ["Thursday Crew (yours)", alexLabel]) {
    await expect(crew.getByRole("option", { name: label, exact: true })).toHaveCount(1);
  }
  await expect(crew.locator("option:checked")).toHaveText(alexLabel);

  // Pages within the app: the bottom bar (client-side navigation, as people use it).
  const tab = async (page: Page, name: string) => {
    await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name, exact: true }).click();
    await expect(page.getByRole("link", { name, exact: true })).toHaveAttribute("aria-current", "page");
  };
  const outstanding = maya.getByRole("region", { name: "Outstanding" });
  /** The home page's switcher; done once its action has answered. */
  const switchTo = async (page: Page, label: string) => {
    // Picking a crew switches to it: no button.
    const answered = page.waitForResponse((r) => r.request().method() === "POST");
    await page.getByLabel("Crew").selectOption({ label });
    await answered;
    await expect(page.getByLabel("Crew").locator("option:checked")).toHaveText(label);
  };
  /** The crew a page names (CrewScope); Next keeps earlier pages in the DOM, hidden. */
  const crewTag = (page: Page, label: string) =>
    page.getByRole("paragraph").filter({ hasText: label }).locator("visible=true");

  // A link to her own crew's event shows it in her crew, and switches nothing: Money is still Alex's.
  await maya.goto(mine ?? "/");
  await expect(maya.getByRole("heading", { name: "Saturday 4s" })).toBeVisible();
  await expect(crewTag(maya, "Thursday Crew (yours)")).toBeVisible();
  await tab(maya, "Money");
  await expect(crewTag(maya, alexLabel)).toBeVisible();
  await expect(outstanding).toContainText("all settled");

  // The switcher switches, and says so; Money follows.
  await tab(maya, "Home");
  await switchTo(maya, "Thursday Crew (yours)");
  await expect(maya.getByRole("heading", { name: "Needs attention" })).toBeVisible();
  await expect(crew.locator("option:checked")).toHaveText("Thursday Crew (yours)");
  await tab(maya, "Money");
  await expect(outstanding).toContainText("owed by");

  // Back to Alex's: Back to Money shows Alex's money, and Home's switcher names the crew it shows.
  await tab(maya, "Home");
  await switchTo(maya, alexLabel);
  await maya.goBack();
  await expect(maya).toHaveURL(/\/money$/);
  await expect(crewTag(maya, alexLabel)).toBeVisible();
  await expect(outstanding).toContainText("all settled");
  await tab(maya, "Home");
  await expect(crew.locator("option:checked")).toHaveText(alexLabel);
  await expect(maya.getByRole("heading", { name: "Needs attention" })).toHaveCount(0);

  // A page of her crew left open (another tab) writes to her crew, and leaves Alex's current.
  const stale = await maya.context().newPage();
  await stale.goto("/people");
  await expect(crewTag(stale, alexLabel)).toBeVisible();
  await maya.bringToFront();
  await switchTo(maya, "Thursday Crew (yours)");
  await expect(crew.locator("option:checked")).toHaveText("Thursday Crew (yours)");
  await stale.goto("/people");
  await expect(crewTag(stale, "Thursday Crew (yours)")).toBeVisible();
  await maya.goto("/");
  await switchTo(maya, alexLabel);
  const name = `Stale Tab ${run}`;
  await stale.getByLabel("Name", { exact: true }).fill(name);
  await stale.getByRole("button", { name: "Add player" }).click();
  await expect(stale.getByText(`Added ${name}`)).toBeVisible();
  await maya.goto("/");
  await expect(crew.locator("option:checked")).toHaveText(alexLabel);
  await maya.goto("/people");
  await expect(crewTag(maya, alexLabel)).toBeVisible();
  // Not on Alex's list (it may show under "From your other crews", ADR 0017: Maya runs both).
  await expect(maya.getByRole("link", { name: new RegExp(name) })).toHaveCount(0);
  await alex.goto("/people");
  await expect(alex.getByRole("heading", { name: "People" })).toBeVisible();
  await expect(alex.getByText(name)).toHaveCount(0);
  await stale.goto("/people");
  await expect(crewTag(stale, "Thursday Crew (yours)")).toHaveCount(0);
  await maya.goto("/");
  await switchTo(maya, "Thursday Crew (yours)");
  await expect(crew.locator("option:checked")).toHaveText("Thursday Crew (yours)");
  await maya.goto("/people");
  await expect(maya.getByRole("link", { name: new RegExp(name) })).toBeVisible();
});

test("archiving a series hides it from Events, keeps its weeks, and Restore brings it back", async ({ browser }) => {
  const maya = await captain(browser);
  await maya.goto("/events");
  const href = await maya.locator('a[href^="/series/"]', { hasText: "Coed 6s Winter" }).first().getAttribute("href");
  await maya.goto(href ?? "/events");
  await maya.getByRole("button", { name: "Archive series" }).click();
  await expect(maya.getByRole("status").filter({ hasText: "Archived." })).toContainText("still scheduled");
  await expect(maya.getByRole("button", { name: "Restore series" })).toBeVisible();

  await maya.goto("/events");
  // Only under the closed "Archived" list now.
  await expect(maya.locator('a[href^="/series/"]:visible', { hasText: "Coed 6s Winter" })).toHaveCount(0);
  await maya.getByText("Archived (1)").click();
  await maya.getByRole("link", { name: "Coed 6s Winter", exact: true }).click();
  await maya.getByRole("button", { name: "Restore series" }).click();
  await expect(maya.getByRole("button", { name: "Archive series" })).toBeVisible();
  await maya.goto("/events");
  await expect(maya.locator('a[href^="/series/"]', { hasText: "Coed 6s Winter" }).first()).toBeVisible();
  await expect(maya.getByText(/^Archived \(/)).toHaveCount(0);
});

test("the crew link: pick a name once for every link of the crew, answer, add to calendar; hidden games stay off it", async ({
  browser,
}) => {
  const maya = await captain(browser);
  await maya.goto("/settings/links");
  const crewLink = await maya.getByLabel("RSVP link for Thursday Crew").inputValue();
  expect(crewLink).toMatch(/\/r\/thursday-crew\//);

  // An open gym night's own link, on its event page.
  await maya.goto("/events");
  const night = maya.locator('a[href^="/events/"]', { hasText: "Lincoln HS open gym" }).first();
  await maya.goto((await night.getAttribute("href")) ?? "/events");
  const nightLink = await maya.getByLabel("RSVP link for Lincoln HS open gym").inputValue();
  expect(nightLink).toMatch(/\/r\/lincoln-hs-open-gym-[a-z]{3}-\d{1,2}\//);

  const page = await (await browser.newContext()).newPage();
  await page.goto(crewLink);
  await expect(page.getByRole("heading", { name: "Our games" })).toBeVisible();
  await page.getByRole("button", { name: "Ren", exact: true }).click();
  await expect(page.getByText("Answering as Ren")).toBeVisible();
  const first = page.getByRole("group", { name: "Your RSVP for Lincoln HS open gym" }).first();
  await first.getByRole("button", { name: "In" }).click();
  await expect(page.getByText("See you there.")).toBeVisible();
  await expect(page.getByText("You’re in · Add to calendar").first()).toBeVisible();
  const ics = await page.getByRole("link", { name: "Apple / Outlook" }).first().getAttribute("href");
  const file = await page.request.get(ics ?? "");
  expect(file.headers()["content-type"]).toContain("text/calendar");
  expect(await file.text()).toContain("TRIGGER:-PT60M");

  // The event's own link already knows who this is (ADR 0014).
  await page.goto(nightLink);
  await expect(page.getByText("Answering as Ren")).toBeVisible();

  // Keep the open gym series off the crew link: gone there, still on its own link.
  await maya.goto("/events");
  const series = maya.locator('a[href^="/series/"]', { hasText: "Lincoln HS open gym" }).first();
  await maya.goto((await series.getAttribute("href")) ?? "/events");
  await maya.getByText("Series settings", { exact: true }).click();
  await maya.getByText("More options", { exact: true }).click();
  await maya.getByLabel(/Keep off the crew link/).check();
  await maya.getByRole("button", { name: "Save series settings" }).click();
  await expect(maya.getByText(/Updated Lincoln HS open gym \(crew link\)/)).toBeVisible();
  await page.goto(crewLink);
  await expect(page.getByRole("group", { name: "Your RSVP for Lincoln HS open gym" })).toHaveCount(0);
  await page.goto(nightLink);
  await expect(page.getByRole("group", { name: "Your RSVP for Lincoln HS open gym" })).toHaveCount(1);

  await maya.reload();
  await maya.getByText("Series settings", { exact: true }).click();
  // Closed, "More options" says what's set inside.
  await expect(maya.locator("summary", { hasText: "off the crew link" })).toBeVisible();
  await maya.getByText("More options", { exact: true }).click();
  await maya.getByLabel(/Keep off the crew link/).uncheck();
  await maya.getByRole("button", { name: "Save series settings" }).click();
  await expect(maya.getByText(/Updated Lincoln HS open gym \(crew link\)/)).toBeVisible();
});

test("a new event asks the essentials: a series fills them in, a venue is added inline, the rest waits in More options", async ({
  browser,
}) => {
  const maya = await captain(browser);
  await maya.goto("/events/new");
  const series = maya.getByLabel("Series");
  const venue = maya.getByLabel("Venue");
  // A series fills in its kind, format and venue.
  await series.selectOption({ label: "Coed 6s Winter" });
  await expect(maya.getByLabel("Kind")).toHaveValue("league");
  await expect(maya.getByLabel("Format")).toHaveValue("6s_5-1");
  await expect(venue.locator("option:checked")).toHaveText("Rec Center");
  // Its single-middle rule shows under Format, as the series has it.
  await expect(maya.getByLabel(/Allow middle typewriting/)).toBeChecked();
  // A changed kind outlives leaving the form: the restored series doesn't overwrite it.
  await maya.getByLabel("Kind").selectOption({ label: "Tournament" });
  await maya.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Money", exact: true }).click();
  await expect(maya.getByRole("heading", { name: "Money" })).toBeVisible();
  await maya.goto("/events/new");
  await expect(maya.getByText("Your unsaved changes are back.", { exact: false })).toBeVisible();
  await expect(maya.getByLabel("Series").locator("option:checked")).toHaveText("Coed 6s Winter");
  await expect(maya.getByLabel("Kind")).toHaveValue("tournament");
  await expect(maya.getByLabel("Format")).toHaveValue("6s_5-1");

  // A one-off starts as Pickup, and its format is asked.
  await maya.getByLabel("Series").selectOption({ label: "None (one-off)" });
  await expect(maya.getByLabel("Kind")).toHaveValue("pickup");
  await expect(maya.getByLabel("Format")).toHaveValue("");
  const title = `Pier pickup ${run}`;
  await maya.getByLabel("Title", { exact: true }).fill(title);
  await maya.getByLabel("Format").selectOption({ label: "6s · 6-2" });
  await expect(maya.getByLabel(/Allow middle typewriting/)).not.toBeChecked();
  await maya.getByLabel("Format").selectOption({ label: "Beach 2s" });
  await expect(maya.getByLabel(/Allow middle typewriting/)).toHaveCount(0);
  await maya.getByLabel("Date", { exact: true }).fill("2027-01-16");

  // "+ New venue…": add it without leaving, and it's picked.
  const place = `Pier ${run}`;
  await maya.getByLabel("Venue").selectOption({ label: "+ New venue…" });
  await maya.getByLabel("Name", { exact: true }).fill(place);
  await maya.getByLabel("Address", { exact: true }).fill("1 Pier Rd");
  await maya.getByRole("button", { name: "Add venue" }).click();
  await expect(maya.getByLabel("Venue").locator("option:checked")).toHaveText(place);
  await expect(maya.getByLabel("Title", { exact: true })).toHaveValue(title);

  // The rest is folded away; closed, the fold says what's set.
  await expect(maya.getByLabel("Court")).toBeHidden();
  await maya.getByText("More options", { exact: true }).click();
  await maya.getByLabel("Court").fill("Court 4");
  await maya.getByLabel("Capacity").fill("4");
  await maya.getByText("More options", { exact: true }).click();
  await expect(maya.getByText("Court 4 · cap 4", { exact: true })).toBeVisible();
  await maya.getByRole("button", { name: "Create event" }).click();
  await expect(maya.getByRole("heading", { name: title })).toBeVisible();
  await expect(maya.getByText(place).first()).toBeVisible();

  // Editing starts folded too, with the summary.
  await maya.goto(`${maya.url()}/edit`);
  await expect(maya.getByLabel("Venue").locator("option:checked")).toHaveText(place);
  await expect(maya.getByText("Court 4 · cap 4", { exact: true })).toBeVisible();
  await expect(maya.getByLabel("Court")).toBeHidden();
});

test("a sub the captain played with: asked from a short game, joins at My games, sees the overlap; no no", async ({
  browser,
}) => {
  // Seeded (src/db/seed.ts, seedDemoCommunity): Maya and Noa played together in Tuesday coed; Noa is
  // happy to sub as a middle, and Week 4 has one MB in.
  const maya = await captain(browser);
  await maya.goto("/");
  await maya.goto(
    (await maya
      .getByRole("link", { name: /Net Results/ })
      .first()
      .getAttribute("href")) ?? "/",
  );
  // The league allows a single middle, so one middle in is covered. Tonight plays standard: short a middle.
  const game = maya.url().split("#")[0] ?? maya.url();
  await maya.goto(`${game}/edit`);
  await maya.getByLabel(/Allow middle typewriting/).uncheck();
  await maya.getByRole("button", { name: "Save changes" }).click();
  await maya.waitForURL(game);
  await maya.goto(game);
  await expect(maya.getByText("Short a middle.", { exact: false })).toBeVisible();
  // Under the short line, "Ask a sub" opens the subs.
  await maya.getByText(/Ask a sub \(1\)/).click();
  const subs = maya.getByRole("region", { name: "Subs you’ve played with" });
  await expect(subs).toContainText("Noa Brooks");
  await expect(subs).toContainText("Played together 3 times");
  await expect(subs).toContainText("Tuesday coed");
  await subs.getByRole("button", { name: "Ask to sub" }).click();
  await expect(subs.getByText("Invited · waiting")).toBeVisible();

  // Noa signs in: the invite is on top of My games, with the game.
  const noa = await (await browser.newContext()).newPage();
  await signIn(noa, DEMO_SUB_LOGIN.email, DEMO_SUB_LOGIN.password);
  // Plays in a crew, runs none: signing in lands on My games.
  await expect(noa).toHaveURL(/\/me$/);
  const invite = noa.getByRole("region", { name: "Invite to Thursday Crew" });
  await expect(invite).toContainText("Maya invited you to Thursday Crew for a game.");
  await expect(invite).toContainText("Week 4 vs Net Results");
  await invite.getByRole("button", { name: "Join · I’m in" }).click();
  // Answered: the card goes, and the crew's games join the timeline.
  await expect(invite).toHaveCount(0);

  // One timeline: both crews, with a quiet note where two games overlap.
  await noa.goto("/me");
  await expect(
    noa.getByRole("navigation", { name: "Crews" }).getByRole("link", { name: "Thursday Crew" }),
  ).toBeVisible();
  await expect(noa.getByText("Also 6:30 pm: Tuesday coed · Make-up game")).toBeVisible();
  await expect(noa.getByText(/Also 7:00 pm: Thursday Crew · Week 4 vs Net Results/)).toBeVisible();
  await noa.getByRole("navigation", { name: "Crews" }).getByRole("link", { name: "Tuesday coed" }).click();
  await expect(noa.getByRole("heading", { name: "Week 4 vs Net Results" })).toHaveCount(0);

  // The captain sees Noa on the list, linked to their account; never a "no".
  await openPerson(maya, "Noa Brooks");
  await expect(maya.getByRole("region", { name: "Private link" })).toContainText("Account linked");
  await expect(maya.getByRole("region", { name: "Noa Brooks’s profile" })).toContainText("Happy to sub");

  // Noa's profile: turning "find me" off takes them out of suggestions at once.
  await noa.goto("/me/profile");
  await noa.getByLabel(/Let people I’ve played with find me/).uncheck();
  await noa.getByRole("button", { name: "Save" }).click();
  await expect(noa.getByText("Saved. Your crews see the change.")).toBeVisible();
});

test("on the list twice: merge the extra Sam into Sam after a preview; their answer comes along", async ({
  browser,
}) => {
  const page = await captain(browser);
  // The extra row, as a shared link's "Not on the list?" or a co-captain would make it: with an answer of its own.
  await page.goto("/events");
  const href = await page
    .getByRole("article")
    .filter({ hasText: "Week 5" })
    .getByRole("link")
    .first()
    .getAttribute("href");
  await page.goto(href ?? "/events");
  const add = page.locator("details").filter({ hasText: "Add people" });
  await add.locator("summary").click();
  const extra = `Sam R ${run}`;
  await add.getByLabel("Or paste names").fill(extra);
  await add.getByRole("button", { name: "Add", exact: true }).click();
  await add.getByRole("button", { name: `Add ${extra} and mark them In` }).click();
  await expect(add.getByText(`Added ${extra} to the crew and marked them In.`)).toBeVisible();

  // Not openPerson: "Sam" would match the extra row too.
  await page.goto("/people");
  const sam = await page.getByRole("link", { name: /^Sam(?! R )/ }).getAttribute("href");
  await page.goto(sam ?? "/people");
  // Folded away: nothing about merging shows until More options opens.
  await expect(page.getByLabel("Same person as Sam")).toBeHidden();
  await page.getByText("More options", { exact: true }).click();
  await page.getByLabel("Same person as Sam").selectOption({ label: extra });
  await page.getByRole("button", { name: "Merge…" }).click();
  const preview = page.getByRole("alert").filter({ hasText: `Merge ${extra} into Sam` });
  await expect(preview).toContainText(`Merge ${extra} into Sam`);
  await expect(preview).toContainText("A merge can’t be undone.");
  await page.getByRole("button", { name: "Merge into Sam" }).click();
  await expect(page.getByText(`Merged ${extra} into Sam`)).toBeVisible();

  await page.reload();
  await expect(
    page.getByRole("region", { name: /Games and money/ }).getByRole("link", { name: /Week 5/ }),
  ).toContainText("In");
  await page.goto("/people");
  await expect(page.getByRole("link", { name: new RegExp(extra) })).toHaveCount(0);
});
