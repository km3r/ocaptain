/**
 * Money from start to paid (DESIGN §7, ADR 0003): a cost added as an estimate, locked after a
 * preview, "I sent it" on the player's link, then marked paid. Uses the Snowball Classic, which no
 * other spec changes, and a cost named per run.
 */
import { expect, test } from "@playwright/test";
import { captain, openEvent, playerLink, run } from "./helpers";

test("a cost: added as an estimate, locked after a preview, the player says they sent it, the captain marks it paid", async ({
  browser,
}) => {
  const maya = await captain(browser);
  const diegoLink = await playerLink(maya, "Diego");
  const eventPath = await openEvent(maya, "Snowball Classic");
  await maya.goto(`${eventPath}/money`);

  // Added: an estimate that follows who's in. Amounts are typed the way people type them.
  const label = `Parking ${run}`;
  await maya.getByLabel("What for").fill(label);
  await maya.getByLabel("Amount", { exact: true }).fill("$1,000.00");
  await maya.getByRole("button", { name: "Add charge" }).click();
  const card = maya.getByRole("region", { name: new RegExp(`^${label}`) });
  await expect(card).toContainText("$1,000");
  await expect(card).toContainText("Estimate");
  await expect(card).toContainText("Nothing is owed yet.");

  // Locked: a preview of every share first, then the amounts stay put.
  await card.getByRole("button", { name: "Lock amounts…" }).click();
  const preview = card.getByRole("alert");
  await expect(preview).toContainText("Diego");
  await expect(card).toContainText("Estimate"); // nothing changed yet
  await card.getByRole("button", { name: "Lock these amounts" }).click();
  await expect(card).toContainText("Locked");
  const diegoRow = card.getByRole("listitem").filter({ hasText: "Diego" });
  await expect(diegoRow).toContainText(/Owes \$\d+/);

  // Diego, on his link: "I sent it" is a claim, not a payment.
  const diego = await (await browser.newContext()).newPage();
  await diego.goto(diegoLink);
  const owed = diego.getByRole("region", { name: "You owe" }).filter({ hasText: label });
  await owed.getByRole("button", { name: "I sent it" }).click();
  await expect(owed).toContainText("You said you sent it.");
  await expect(owed.getByRole("button", { name: "Take back “I sent it”" })).toBeVisible();

  // The captain sees it on Home and on the charge, then marks it paid.
  await maya.goto("/");
  await expect(maya.getByRole("region", { name: /Needs attention/ })).toContainText("Diego says they paid");
  await maya.goto(`${eventPath}/money`);
  await expect(diegoRow).toContainText("says they paid");
  await diegoRow.getByLabel("How Diego paid").selectOption("Venmo");
  await diegoRow.getByRole("button", { name: "Mark paid" }).click();
  await expect(diegoRow).toContainText(/Paid \$\d+ · Venmo .*marked by Maya/);

  // Paid: it's off Diego's link.
  await diego.reload();
  await expect(diego.getByRole("region", { name: "You owe" }).filter({ hasText: label })).toHaveCount(0);
});
