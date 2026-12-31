// Every screen of auction houses opens in both languages without a console error, a failed request or
// anything sliding in from the side. Seeded work only, nothing is changed.
import { expect, test, type Page } from "@playwright/test";
import { seed, type AdminKey, type EmployeeKey } from "../fixtures/api.ts";
import { employee, houses, manager, needsHouses, type Lang } from "../fixtures/houses.ts";

test.beforeEach(() => needsHouses());

/** Name and address of each dashboard screen. */
function screens(): [string, string][] {
  const { design, ai } = houses();
  const T = design.tasks;
  const bids = (id: string) => `/auction-houses/task/${id}/bids`;
  const panel = (id: string) => `/auction-houses/${design.id}?task=${id}`;
  return [
    ["houses", "/auction-houses"],
    ["board", `/auction-houses/${design.id}`],
    ["board of the other house", `/auction-houses/${ai.id}`],
    ["new task", `/auction-houses/${design.id}/new`],
    ["task: held", panel(T.held)],
    ["task: blocked", panel(T.blocked)],
    ["task: shared", panel(T.shared)],
    ["task: with a ticket", panel(T.ticket)],
    ["task: came back", panel(T.returned)],
    ["bids: open", bids(T.open)],
    ["bids: closed", bids(T.waiting)],
    ["bids: cancelled", bids(T.cancelled)],
    ["bids: none", bids(T.no_bids)],
    ["bids: quantity", bids(T.bulk_waiting)],
    ["bids: rest of a quantity", bids(T.bulk)],
    ["bids: parts", bids(T.split_waiting)],
    ["bids: rest of the parts", bids(T.split)],
    ["routines", `/auction-houses/${design.id}/routines`],
    ["routine", `/auction-houses/routines/${T.routine}`],
    ["stopped routine", `/auction-houses/routines/${T.routine_stopped}`],
    ["next version", `/auction-houses/routines/${T.routine}/publish`],
    ["reviews", "/auction-houses/reviews"],
    ["one review", `/auction-houses/reviews?task=${T.submitted}`],
    ["requests", "/auction-houses/requests"],
    ["a request that waits", `/auction-houses/requests?task=${T.asked}`],
    ["a request sent back", `/auction-houses/requests?task=${T.offered}`],
    ["a declined request", `/auction-houses/requests?task=${T.declined}`],
    ["strikes", "/auction-houses/strikes"],
    ["leaderboard", "/auction-houses/leaderboard"],
    ["leaderboard of a house, all time", `/auction-houses/leaderboard?house=${design.id}&period=all`],
    ["statistics", "/auction-houses/statistics"],
    ["statistics of one person, all time", `/auction-houses/statistics?house=${design.id}&period=all&who=${seed().employees.yara.id}`],
    ["rules", "/auction-houses/settings"],
    ["rules of a house", `/auction-houses/settings?house=${design.id}`],
    ["crests", "/auction-houses/settings?view=crests"],
    ["house settings", "/auction-houses/settings?view=houses"],
  ];
}

const direction = (lang: Lang) => (lang === "ar" ? "rtl" : "ltr");

/** Drawn, loaded, in the right direction, and not the failure state. */
async function settled(page: Page, lang: Lang) {
  const root = page.locator(".ah").first();
  await expect(root).toBeVisible({ timeout: 60_000 });
  await expect(root).toHaveAttribute("dir", direction(lang));
  await expect(root.getByRole("heading", { level: 1 }).first()).toBeVisible({ timeout: 30_000 });
  // A view that has not been opened yet waits, hidden, until it is.
  await expect(root.locator('[aria-busy="true"]:visible')).toHaveCount(0);
  await expect(page.locator("body")).not.toContainText(/\bNaN\b|Invalid Date|undefined|\[object Object\]/);
  // Everything a screen lets in when it opens has finished by then. The digits of a running clock tick every
  // second for as long as it runs, and this looks once a second: in step with them it would never see an end.
  await expect.poll(() => page.evaluate(() => document.getAnimations().filter((one) => {
    const { iterations } = one.effect?.getTiming() ?? {};
    return one.playState === "running" && iterations !== Infinity && (one as CSSAnimation).animationName !== "tick";
  }).length)).toBe(0);
}

for (const lang of ["en", "ar"] as const) {
  test(`houses: every dashboard screen opens clean in ${lang}`, async ({ browser }) => {
    test.setTimeout(10 * 60_000);
    const { page, problems, assertClean } = await manager(browser, "super" satisfies AdminKey, lang);
    for (const [name, address] of screens()) {
      await test.step(name, async () => {
        problems.length = 0;
        await page.goto(address);
        await settled(page, lang);
        assertClean(`${name} (${lang})`);
      });
    }
  });

  test(`houses: every portal screen opens clean in ${lang}`, async ({ browser }) => {
    test.setTimeout(5 * 60_000);
    // Someone with work of every kind, someone banned, and someone who accepts work before the manager.
    for (const key of ["yara", "tarek", "huda"] satisfies EmployeeKey[]) {
      const { context, page, assertClean } = await employee(browser, key, lang);
      await page.goto("/employee");
      const tab = page.getByRole("tab", { name: /^My work/ });
      await tab.click({ timeout: 60_000 });
      await settled(page, lang);
      const work = page.locator(".ah").first();
      const cards = work.getByRole("article").getByRole("button").first();
      if (await cards.count()) {
        await cards.click();
        const dialog = work.getByRole("dialog");
        await expect(dialog).toBeVisible();
        await settled(page, lang);
        await page.keyboard.press("Escape");
        await expect(dialog).toHaveCount(0);
      }
      const views = work.getByRole("group", { name: lang === "ar" ? "اختيار القسم" : "Choose a view" });
      const count = await views.getByRole("button").count();
      expect(count, "my work, auctions, leaderboard, my statistics, and reviews for who accepts").toBe(key === "huda" ? 5 : 4);
      for (let i = 0; i < count; i += 1) {
        await work.getByRole("group", { name: lang === "ar" ? "اختيار القسم" : "Choose a view" }).getByRole("button").nth(i).click();
        await settled(page, lang);
      }
      assertClean(`portal of ${key} (${lang})`);
      await context.close();
    }
  });
}

test("houses: the old request-a-task address opens the request form", async ({ browser }) => {
  const { context, page, assertClean } = await employee(browser, "karim", "en");
  await page.goto("/employee?view=request-task");
  await expect(page.locator(".ask-form")).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText("Choose a project for this task")).toHaveCount(0);
  await page.getByRole("button", { name: /^Send the request/ }).click();
  await expect(page.getByText("Choose the house this work belongs to.")).toBeVisible();
  await expect(page.getByText("Give the task a title.")).toBeVisible();
  assertClean("the old request-a-task address");
  await context.close();
});

test("houses: a manager without a dashboard account opens Manage houses from the portal, and nothing else", async ({ browser }) => {
  const { context, page, assertClean } = await employee(browser, "laila", "en");
  await page.goto("/employee");
  await page.getByRole("tab", { name: /^My work/ }).click({ timeout: 60_000 });
  await page.getByRole("button", { name: /^Manage houses/ }).click();
  await expect(page).toHaveURL(/\/auction-houses$/);
  const menu = page.getByRole("navigation", { name: "Manage houses" });
  await expect(menu).toBeVisible({ timeout: 30_000 });
  await expect(page.locator(".ah").getByText(houses().design.name).first()).toBeVisible();
  await expect(page.locator(".ah").getByText(houses().ai.name)).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Attendance" })).toHaveCount(0);
  await page.getByRole("link", { name: "Back to my portal" }).click();
  await expect(page.getByRole("tab", { name: /^My work/ })).toBeVisible({ timeout: 30_000 });
  assertClean("Manage houses from the portal");
  // The portal's sign-in opens no other page of the dashboard.
  await page.goto("/payroll");
  await expect(page).toHaveURL(/login/, { timeout: 30_000 });
  await context.close();
});
