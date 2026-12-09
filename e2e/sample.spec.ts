/**
 * The sample crew (ADR 0019): a new captain looks around a made-up crew, then deletes it.
 */
import { expect, test } from "@playwright/test";

const run = Date.now().toString(36);

test("a new captain looks around a sample crew, then deletes it", async ({ browser }) => {
  // Its own client address (a documentation one): the server allows 5 sign-ups per address an hour, and
  // flows.spec.ts signs up several accounts already.
  const context = await browser.newContext({ extraHTTPHeaders: { "x-forwarded-for": "203.0.113.19" } });
  const page = await context.newPage();
  await page.goto("/sign-up");
  await page.getByLabel("Your name").fill("Rae E2E");
  await page.getByLabel("Email").fill(`rae-${run}@ocaptain.test`);
  await page.getByLabel("Password").fill(`e2e-${run}-rae-pw`);
  await page.getByRole("button", { name: "Create account" }).click();

  await page.getByRole("button", { name: "Look around a sample crew first" }).click();
  await expect(page.getByRole("heading", { name: "This week" })).toBeVisible();
  const banner = page.getByRole("region", { name: "Sample crew" });
  await expect(banner).toContainText("This is a sample crew. Try anything; nothing here is real.");
  await expect(page.getByRole("link", { name: /Saturday 4s/ }).first()).toBeVisible();
  await expect(page.getByRole("link", { name: /Week 4 vs Net Results/ }).first()).toBeVisible();

  // Every crew page says so, and the crew is labelled a sample wherever crews are named.
  await page.goto("/people");
  await expect(page.getByRole("region", { name: "Sample crew" })).toBeVisible();
  await expect(page.getByText("Thursday Crew (sample)")).toBeVisible();

  // Back on /welcome it opens the same sample rather than making another.
  await page.goto("/welcome");
  await page.getByRole("button", { name: "Open your sample crew" }).click();
  await expect(page.getByRole("heading", { name: "This week" })).toBeVisible();

  const here = page.getByRole("region", { name: "Sample crew" });
  await here.locator("summary").click();
  await here.getByRole("button", { name: "Delete sample" }).click();
  await expect(page).toHaveURL(/\/welcome$/);
  await expect(page.getByRole("button", { name: "Look around a sample crew first" })).toBeVisible();
  await page.goto("/");
  await expect(page).toHaveURL(/\/welcome$/);
  await context.close();
});
