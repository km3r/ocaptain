/**
 * The README's screenshots (docs/screenshots/), taken from a running app with the demo crew.
 *
 *   npm run db:seed -- --reset      fresh demo data, dated around today
 *   npm run dev                     (or any running ocaptain with the demo seed)
 *   npm run screenshots [-- http://localhost:3000]
 *
 * Phone size, light mode, with the Next dev badge hidden. Signs in as the demo captain (DEMO_LOGIN).
 */
import { mkdirSync } from "node:fs";
import { chromium, type Browser, type Page } from "@playwright/test";
import { DEMO_LOGIN } from "../src/db/seed";

const BASE = (process.argv[2] ?? process.env.BASE_URL ?? "http://localhost:3000").replace(/\/$/, "");
const OUT = "docs/screenshots";
const EVENT = "Week 4 vs Net Results";
const PLAYER = "Jordan";
const SHARED = "Saturday 4s";

const HIDE_DEV_BADGE = "nextjs-portal { display: none !important; }";

async function newPage(browser: Browser): Promise<Page> {
  const context = await browser.newContext({
    baseURL: BASE,
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    colorScheme: "light",
    isMobile: true,
    hasTouch: true,
  });
  await context.addInitScript((css) => {
    document.addEventListener("DOMContentLoaded", () => {
      const style = document.createElement("style");
      style.textContent = css;
      document.head.append(style);
    });
  }, HIDE_DEV_BADGE);
  return context.newPage();
}

/** One phone-sized screenshot of `path`; `scrollTo` puts that text at the top first. */
async function shot(page: Page, path: string, name: string, scrollTo?: string) {
  await page.goto(path);
  await page.waitForLoadState("networkidle");
  if (scrollTo) {
    await page
      .getByText(scrollTo, { exact: true })
      .first()
      .evaluate((el) => el.scrollIntoView({ block: "start" }));
    await page.waitForTimeout(300);
  }
  await page.screenshot({ path: `${OUT}/${name}.png` });
  console.log(`${OUT}/${name}.png  ←  ${path}`);
}

/** A record's page, found by its link text on a list page (ids change with every seed). */
async function hrefOf(page: Page, list: string, text: string): Promise<string> {
  await page.goto(list);
  const href = await page.locator(`a[href^="${list}/"]`, { hasText: text }).first().getAttribute("href");
  if (!href) throw new Error(`No link to "${text}" on ${list}`);
  return href;
}

async function main() {
  mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch();
  try {
    const captain = await newPage(browser);
    await captain.goto("/sign-in");
    await captain.getByLabel("Email").fill(DEMO_LOGIN.email);
    await captain.getByLabel("Password").fill(DEMO_LOGIN.password);
    await captain.getByRole("button", { name: "Sign in" }).click();
    await captain.waitForURL(`${BASE}/`);

    await shot(captain, "/", "home");
    const event = await hrefOf(captain, "/events", EVENT);
    await shot(captain, event, "event");
    await shot(captain, `${event}/lineups`, "lineup", "Starting rotation");
    await shot(captain, "/money", "money");

    // What a player sees on their private link.
    const person = await hrefOf(captain, "/people", PLAYER);
    await captain.goto(person);
    const playerLink = await captain.getByLabel(`${PLAYER}’s player link`).inputValue();

    // A game's shared RSVP link, as someone from the group chat opens it.
    await captain.goto(await hrefOf(captain, "/events", SHARED));
    const sharedLink = await captain.getByLabel(`RSVP link for ${SHARED}`).inputValue();

    const player = await newPage(browser);
    await shot(player, playerLink, "player-link");
    const guest = await newPage(browser);
    await shot(guest, sharedLink, "shared-link");
  } finally {
    await browser.close();
  }
}

await main();
