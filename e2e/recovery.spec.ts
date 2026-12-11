/**
 * Getting out of a mistake, and staying in your lane: cancelling asks first and Undo brings the
 * game back (DESIGN §11.4, §11.6); a co-captain removed while a page is open can't write to the
 * crew from it (ADR 0012, src/lib/crew-choice.ts).
 */
import { expect, test } from "@playwright/test";
import { captain, newAccount, run, signUp } from "./helpers";

/** A local date a couple of weeks out, as the date field takes it. */
const inTwoWeeks = () => new Date(Date.now() + 14 * 86_400_000).toISOString().slice(0, 10);

test("cancelling a game asks first, and Undo in Activity brings it back", async ({ browser }) => {
  const maya = await captain(browser);
  // A game of its own, so no other test depends on it.
  const title = `Cancel me ${run}`;
  await maya.goto("/events/new");
  await maya.getByLabel("Series").selectOption({ label: "None (one-off)" });
  await maya.getByLabel("Title", { exact: true }).fill(title);
  await maya.getByLabel("Format").selectOption({ label: "Beach 2s" });
  await maya.getByLabel("Date", { exact: true }).fill(inTwoWeeks());
  await maya.getByRole("button", { name: "Create event" }).click();
  await expect(maya.getByRole("heading", { name: title })).toBeVisible();
  const eventUrl = maya.url();

  await maya.goto(`${eventUrl}/edit`);
  await maya.getByLabel("Reason (optional)").fill("Gym closed");
  await maya.getByRole("button", { name: "Cancel event…" }).click();
  // The preview says what will happen, and nothing has yet. (Next's route announcer is an alert too.)
  const preview = maya.getByRole("alert").filter({ hasText: `Cancel ${title}` });
  await expect(preview).toContainText("ocaptain won't message anyone.");
  await maya.getByRole("button", { name: "Yes, cancel event" }).click();
  await maya.goto(eventUrl);
  await expect(maya.getByText(/^Cancelled\./)).toBeVisible();

  await maya.goto("/activity");
  // The cancel's own line (Undo adds one of its own, "Undid …", which mentions it too).
  const row = maya.getByText(new RegExp(`^Maya: Cancelled ${title}`)).locator("xpath=ancestor::div[1]");
  await row.getByRole("button", { name: "Undo" }).click();
  await expect(row).toContainText("Undone");
  await maya.goto(eventUrl);
  await expect(maya.getByRole("heading", { name: title })).toBeVisible();
  await expect(maya.getByText(/^Cancelled\./)).toHaveCount(0);
});

test("a co-captain removed while a page is open: saving from it is refused, and nothing lands in either crew", async ({
  browser,
}) => {
  const maya = await captain(browser);
  // Rory runs a crew of their own, then co-captains Maya's. Their own client address: sign-ups are limited per address.
  const rory = newAccount("Rory");
  const page = await (await browser.newContext({ extraHTTPHeaders: { "x-forwarded-for": "203.0.113.31" } })).newPage();
  await page.goto("/sign-up");
  await signUp(page, rory);
  await page.getByLabel("Crew name").fill(`Rory’s crew ${run}`);
  await page.getByRole("button", { name: "Start crew" }).click();
  await expect(page.getByRole("heading", { name: "This week" })).toBeVisible();

  await maya.goto("/settings/captains");
  await maya.getByRole("button", { name: "Invite a co-captain…" }).click();
  await maya.getByRole("button", { name: "Make invite link" }).click();
  const invite = await maya.getByLabel("Co-captain invite link").inputValue();
  await page.goto(invite);
  await page.getByRole("button", { name: /^Join as / }).click();
  await expect(page.getByRole("heading", { name: "This week" })).toBeVisible();
  // Joining opens Maya's crew: People is hers.
  await page.goto("/people");
  await expect(page.getByRole("link", { name: /^Diego/ })).toBeVisible();

  // Maya removes Rory, after a preview.
  await maya.reload();
  const manage = maya.locator("details").filter({ has: maya.locator("summary", { hasText: `Manage ${rory.name}` }) });
  await manage.locator("summary").click();
  await manage.getByRole("button", { name: "Remove…" }).click();
  await manage.getByRole("button", { name: `Remove ${rory.name}` }).click();
  await maya.reload();
  await expect(maya.getByText(`Manage ${rory.name}`)).toHaveCount(0);

  // Rory's open page still shows Maya's people; adding someone there is refused, not written to Rory's own crew.
  const name = `Removed ${run}`;
  await page.getByLabel("Name", { exact: true }).fill(name);
  await page.getByRole("button", { name: "Add player" }).click();
  await expect(page.getByText("You're not a captain of that crew anymore. Reload to see your crews.")).toBeVisible();
  await maya.goto("/people");
  await expect(maya.getByRole("link", { name: new RegExp(name) })).toHaveCount(0);
  await page.goto("/people");
  await expect(page.getByRole("heading", { name: "People" })).toBeVisible();
  await expect(page.getByText(name)).toHaveCount(0);
});
