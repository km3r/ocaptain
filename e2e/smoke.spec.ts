/**
 * Every page opens: as nobody, as the captain, on a player link and on shared links. No 500s, no
 * script errors. Cheap, and it catches a page that breaks after a refactor even where no flow
 * goes. Read-only (answers on links are set and set back), so it also runs on WebKit
 * (playwright.config.ts, E2E_WEBKIT).
 */
import { expect, test, type Page } from "@playwright/test";
import { captain, openEvent, playerLink } from "./helpers";

/** Opens a page and fails on a server error or a script error in the browser. */
async function opens(page: Page, path: string, ok: (status: number) => boolean = (s) => s < 400) {
  // Leave the previous page first: navigating away cancels its prefetches and refreshes, and WebKit logs each
  // cancelled fetch as an error ("… due to access control checks", "Load failed"). Those belong to the old page.
  await page.goto("about:blank");
  const errors: string[] = [];
  const onConsole = (m: { type(): string; text(): string }) => {
    if (m.type() === "error") errors.push(m.text());
  };
  const onError = (e: Error) => errors.push(e.message);
  page.on("console", onConsole);
  page.on("pageerror", onError);
  const res = await page.goto(path);
  await page.waitForLoadState("networkidle").catch(() => {});
  page.off("console", onConsole);
  page.off("pageerror", onError);
  const status = res?.status() ?? 0;
  expect(ok(status), `${path} answered ${status}`).toBe(true);
  // A 404 page logs the 404 itself; anything else is a real error.
  expect(
    errors.filter((e) => !/status of 404/.test(e)),
    `${path}: script errors`,
  ).toEqual([]);
}

test("pages for anyone open, and unknown ones say so", async ({ page }) => {
  for (const path of ["/sign-in", "/sign-up", "/forgot-password", "/reset-password", "/offline"])
    await opens(page, path);
  await opens(page, "/no-such-page", (s) => s === 404);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  // Captain pages send someone signed out to sign in.
  await opens(page, "/people");
  await expect(page).toHaveURL(/\/sign-in/);
});

test("every captain page opens", async ({ browser }) => {
  const maya = await captain(browser);
  for (const path of [
    "/",
    "/events",
    "/events/new",
    "/series/new",
    "/people",
    "/money",
    "/activity",
    "/me",
    "/me/profile",
    "/settings",
    "/settings/crew",
    "/settings/captains",
    "/settings/venues",
    "/settings/links",
    "/settings/account",
    "/settings/advanced",
    "/settings/agents",
    "/settings/help",
  ])
    await opens(maya, path);

  const event = await openEvent(maya, "Week 4 vs Net Results");
  for (const sub of ["", "/edit", "/money", "/lineups"]) await opens(maya, `${event}${sub}`);
  const plan = await maya
    .getByRole("link", { name: /^Plan A/ })
    .first()
    .getAttribute("href");
  if (plan) await opens(maya, plan);

  await opens(maya, "/events");
  const series = await maya.locator('a[href^="/series/"]', { hasText: "Coed 6s Winter" }).first().getAttribute("href");
  if (!series) throw new Error("no series link on Events");
  for (const sub of ["", "/money"]) await opens(maya, `${series}${sub}`);

  await opens(maya, "/people");
  const person = await maya.getByRole("link", { name: /^Diego/ }).getAttribute("href");
  if (!person) throw new Error("no person link");
  await opens(maya, person);
});

test("a player link opens, answers, and its calendar and account pages work", async ({ browser }) => {
  const maya = await captain(browser);
  const link = await playerLink(maya, "Ren");
  const page = await (await browser.newContext()).newPage();
  await opens(page, link);
  await expect(page.getByRole("heading", { name: "Hey Ren" })).toBeVisible();
  // Answer, then put it back: this test may run in more than one browser.
  const game = page.getByRole("group", { name: /^Your RSVP for / }).first();
  const pressed = game.getByRole("button", { pressed: true });
  const was = (await pressed.count()) ? await pressed.first().textContent() : null;
  await game.getByRole("button", { name: "Maybe" }).click();
  await expect(game.getByRole("button", { name: "Maybe" })).toHaveAttribute("aria-pressed", "true");
  if (was && was !== "Maybe") await game.getByRole("button", { name: was }).click();
  await opens(page, `${link}/account`);
  const feed = await page.request.get(`${link}/calendar.ics`);
  // The private feed is off until the player turns it on: either way it never errors.
  expect(feed.status()).toBeLessThan(500);
});

test("shared links open: an event's and the crew's, with their preview image", async ({ browser }) => {
  const maya = await captain(browser);
  await openEvent(maya, "Lincoln HS open gym");
  const eventLink = await maya.getByLabel("RSVP link for Lincoln HS open gym").inputValue();
  await maya.goto("/settings/links");
  const crewLink = await maya.getByLabel("RSVP link for Thursday Crew").inputValue();

  const page = await (await browser.newContext()).newPage();
  for (const link of [eventLink, crewLink]) {
    await opens(page, link);
    // Chat apps show this image under the link.
    const image = await page.locator('meta[property="og:image"]').getAttribute("content");
    expect(image, `${link}: og:image`).toBeTruthy();
    const png = await page.request.get(image ?? "");
    expect(png.status()).toBe(200);
    expect(png.headers()["content-type"]).toContain("image/png");
  }
  // A link that was never issued shows the dead-link page, not an error.
  await opens(page, "/r/made-up-token", (s) => s < 500);
  await expect(page.getByRole("heading", { name: "Link not working" })).toBeVisible();
});
