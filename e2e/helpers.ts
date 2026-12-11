/**
 * Shared by the e2e specs. They run in one worker against one server and database
 * (playwright.config.ts), so the captain's session is signed in once and reused.
 */
import { expect, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { DEMO_LOGIN } from "../src/db/seed";

/** Different on every run, so a retry or a second run never meets the last one's records. */
export const run = Date.now().toString(36);

/** Throwaway test accounts on the e2e server only. */
export const newAccount = (who: string) => ({
  name: `${who} E2E`,
  email: `${who.toLowerCase()}-${run}@ocaptain.test`,
  password: `e2e-${run}-${who}-pw`,
});

/** The cron secret scripts/e2e-server.mts gives the server. */
export const E2E_CRON_SECRET = "e2e-cron-secret-0004";

export async function signIn(page: Page, email: string = DEMO_LOGIN.email, password: string = DEMO_LOGIN.password) {
  await page.goto("/sign-in");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
}

export async function signUp(page: Page, a: ReturnType<typeof newAccount>) {
  await page.getByLabel("Your name").fill(a.name);
  await page.getByLabel("Email").fill(a.email);
  await page.getByLabel("Password").fill(a.password);
  await page.getByRole("button", { name: "Create account" }).click();
}

/**
 * Open a person's page by a fresh load. (After a client-side navigation Next
 * keeps the previous page in the DOM, hidden, so labels would match twice.)
 */
export async function openPerson(page: Page, name: string) {
  await page.goto("/people");
  const href = await page.getByRole("link", { name: new RegExp(`^${name}`) }).getAttribute("href");
  await page.goto(href ?? "/people");
}

/** Open an event's page by a fresh load, from its card on Events. Returns its path. */
export async function openEvent(page: Page, title: string | RegExp): Promise<string> {
  await page.goto("/events");
  const href = await page
    .getByRole("article")
    .filter({ hasText: title })
    .getByRole("link")
    .first()
    .getAttribute("href");
  if (!href) throw new Error(`No event card for ${String(title)}`);
  await page.goto(href);
  return href;
}

let captainSession: Awaited<ReturnType<BrowserContext["storageState"]>> | undefined;

/**
 * The demo captain, signed in, in a browser of their own. Signs in once per
 * worker and copies that session into later browsers: the server allows 8
 * sign-ins per email in 15 minutes (src/core/rate-limit.ts), which the suite
 * would otherwise use up, leaving a retry nothing but "Too many tries".
 */
export async function captain(browser: Browser) {
  const page = await (await browser.newContext({ storageState: captainSession })).newPage();
  if (captainSession) await page.goto("/");
  else await signIn(page);
  await expect(page.getByRole("heading", { name: "This week" })).toBeVisible();
  captainSession ??= await page.context().storageState();
  return page;
}

/** A player's private link, as the captain sees it on the person's page. */
export async function playerLink(page: Page, name: string): Promise<string> {
  await openPerson(page, name);
  return page.getByLabel(`${name}’s player link`).inputValue();
}
