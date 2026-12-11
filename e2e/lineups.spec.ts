/**
 * The lineup builder (ADR 0020): place, save, undo, a second plan made the one in use, a starting
 * lineup saved for the season and used on another week. Weeks 6 and 8 of the league, which no
 * other spec uses; the plan is named per run.
 */
import { expect, test } from "@playwright/test";
import { captain, openEvent, run } from "./helpers";

test("a lineup: place someone, save, undo, use a second plan, then start another week from a saved starting lineup", async ({
  browser,
}) => {
  const maya = await captain(browser);
  await openEvent(maya, "Week 6 vs Bump Set Spike");
  // Nobody has answered yet, so the court starts empty and the regulars wait on the bench.
  await maya.getByRole("button", { name: /^(Suggest a lineup|\+ Another plan)$/ }).click();
  await expect(maya).toHaveURL(/\/lineups\/[\w-]+$/);
  const court = maya.getByRole("region", { name: "Court" });
  const bench = maya.getByRole("region", { name: "Bench & available" });
  const setter = (who: string) => court.getByRole("button", { name: new RegExp(`, S, ${who}\\b`) });

  const plan = `Base ${run}`;
  await maya.getByLabel("Name", { exact: true }).fill(plan);
  await bench.getByRole("button", { name: /^Maya\b/ }).click();
  await setter("empty").click();
  await expect(setter("Maya")).toBeVisible();
  await maya.getByRole("button", { name: "Save lineup" }).click();

  // "Saved · Undo": undo puts the court back as it was.
  const saved = maya.getByRole("status").filter({ hasText: "Saved" });
  await saved.getByRole("button", { name: "Undo" }).click();
  await expect(setter("empty")).toBeVisible();
  await maya.reload();
  await expect(setter("empty")).toBeVisible();

  // Place her again and keep it.
  await maya.getByLabel("Name", { exact: true }).fill(plan);
  await bench.getByRole("button", { name: /^Maya\b/ }).click();
  await setter("empty").click();
  await maya.getByRole("button", { name: "Save lineup" }).click();
  await expect(maya.getByRole("status").filter({ hasText: "Saved" })).toBeVisible();
  await maya.reload();
  await expect(setter("Maya")).toBeVisible();
  await expect(maya.getByRole("navigation", { name: "Plans" })).toContainText(plan);

  // Saved as the season's starting lineup.
  const starting = maya.locator("details").filter({ hasText: "Starting lineups for Coed 6s Winter" });
  await starting.locator("summary").click();
  await starting.getByRole("button", { name: "Save as a starting lineup for the season" }).click();
  await expect(starting.getByRole("button", { name: new RegExp(`^${plan}`) })).toBeVisible();

  // A second plan, made the one in use.
  const first = maya.url();
  await maya.getByRole("button", { name: "Another plan, suggested from who's in" }).click();
  await expect(maya).not.toHaveURL(first);
  await maya.getByRole("button", { name: "Use this plan" }).click();
  // (Next keeps the page it came from in the DOM, hidden.)
  await expect(maya.getByText("★ Using this plan").filter({ visible: true })).toBeVisible();

  // Week 8 starts from the starting lineup: Maya is already at setter.
  const week8 = await openEvent(maya, "Week 8 vs Kill Bill");
  await maya.goto(`${week8}/lineups`);
  await maya.getByRole("button", { name: new RegExp(`^${plan}.*1 placed`) }).click();
  await expect(maya).toHaveURL(/\/lineups\/[\w-]+$/);
  await expect(setter("Maya")).toBeVisible();

  // Deleting the plan leaves Week 8 as it was, so a rerun starts the same way.
  await maya.getByRole("button", { name: "Delete this plan" }).click();
  await maya.goto(`${week8}/lineups`);
  await expect(maya.getByRole("button", { name: "Suggest a lineup" })).toBeVisible();
});
