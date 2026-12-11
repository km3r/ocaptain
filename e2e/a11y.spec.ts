/**
 * DESIGN §6.1 on the screens people use most: touch targets at least 44px, and no serious axe
 * findings (WCAG 2.1 A/AA). Read-only, so it also runs on WebKit (E2E_WEBKIT).
 */
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { captain, openEvent, playerLink } from "./helpers";

/**
 * Visible controls smaller than 44×44 px. Exempt, as WCAG 2.5.8 allows: links inside running text,
 * and a checkbox or radio whose label is the target (the label is measured instead).
 */
async function smallTargets(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const MIN = 44 - 0.5;
    const out: string[] = [];
    const describe = (el: Element) =>
      `${el.tagName.toLowerCase()} "${(el.getAttribute("aria-label") ?? el.textContent ?? "").trim().slice(0, 40)}"`;
    for (const el of Array.from(
      document.querySelectorAll('button, a[href], select, summary, input:not([type="hidden"]), [role="button"]'),
    )) {
      const box = el.getBoundingClientRect();
      const style = getComputedStyle(el);
      if (!box.width || !box.height || style.visibility === "hidden" || el.closest("[hidden], [aria-hidden=true]"))
        continue;
      if (el.tagName === "A" && style.display === "inline" && el.closest("p")) continue;
      let target = box;
      if (el instanceof HTMLInputElement && (el.type === "checkbox" || el.type === "radio")) {
        const label = el.closest("label");
        if (label) target = label.getBoundingClientRect();
      }
      if (target.height < MIN || target.width < MIN)
        out.push(`${describe(el)} ${Math.round(target.width)}×${Math.round(target.height)}`);
    }
    return out;
  });
}

async function seriousAxe(page: Page): Promise<string[]> {
  const r = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  return r.violations
    .filter((v) => v.impact === "serious" || v.impact === "critical")
    .map(
      (v) =>
        `${v.id}: ${v.help} (${v.nodes
          .map((n) => n.target.join(" "))
          .slice(0, 3)
          .join(", ")})`,
    );
}

async function check(page: Page, what: string) {
  await page.waitForLoadState("networkidle").catch(() => {});
  expect(await smallTargets(page), `${what}: touch targets under 44px`).toEqual([]);
  expect(await seriousAxe(page), `${what}: axe`).toEqual([]);
}

test("the captain's Home and an event page", async ({ browser }) => {
  const maya = await captain(browser);
  await maya.goto("/");
  await check(maya, "Home");
  await openEvent(maya, "Week 4 vs Net Results");
  await check(maya, "event page");
});

test("a player link and a shared link", async ({ browser }) => {
  const maya = await captain(browser);
  const link = await playerLink(maya, "Ren");
  await openEvent(maya, "Lincoln HS open gym");
  const shared = await maya.getByLabel("RSVP link for Lincoln HS open gym").inputValue();
  const page = await (await browser.newContext()).newPage();
  await page.goto(link);
  await check(page, "player link");
  await page.goto(shared);
  await check(page, "shared link");
});
