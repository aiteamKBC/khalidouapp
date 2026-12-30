// Every auction screen of an employee opens inside the tracker's own window (spec 023): for somebody in a house, for
// somebody in none, and for a house manager without a dashboard account. Nothing opens the browser.
import { expect, test, type Page } from "@playwright/test";
import { seed, type EmployeeKey } from "../fixtures/api.ts";
import { launchDesktop, newDesktopProfile, signInInTurn, swal, type Desktop } from "../fixtures/desktop.ts";
import { dragPackedCard, houses, needsHouses, packedHouse, walkPackedColumn } from "../fixtures/houses.ts";

let desktop: Desktop | undefined;
test.beforeEach(() => needsHouses());
test.afterEach(async ({}, info) => {
  if (desktop && info.status !== info.expectedStatus) {
    await info.attach("desktop-state", { body: await desktop.window.locator("body").innerText().catch(() => "Renderer unavailable"), contentType: "text/plain" });
    await info.attach("desktop-console", { body: desktop.consoleLog.join("\n"), contentType: "text/plain" });
  }
  desktop?.kill();
  desktop = undefined;
});

/** The tracker of this person on the Work view. `browser` holds every address that was sent to the browser. */
async function openWork(key: EmployeeKey) {
  desktop = await launchDesktop(newDesktopProfile(`houses-${key}`));
  const { app, window } = desktop;
  await app.evaluate(({ shell }) => {
    const sent: string[] = ((globalThis as any).__sentToBrowser = []);
    shell.openExternal = async (address: string) => void sent.push(address);
  });
  await signInInTurn(window, seed().employees[key].email, seed().employeePassword);
  await swal(window).click("Not working");
  await window.getByRole("navigation", { name: "Primary navigation" }).getByRole("button", { name: "Work", exact: true }).click();
  const work = window.locator(".work-view");
  await expect(work.getByRole("heading", { level: 1, name: "My work" })).toBeVisible({ timeout: 30_000 });
  return {
    app, window, work,
    browser: () => app.evaluate(() => (globalThis as any).__sentToBrowser as string[]),
    view: (name: RegExp) => work.locator(".view-tabs:visible").getByRole("button", { name }).click(),
    title: (name: string | RegExp) => expect(work.getByRole("heading", { level: 1, name }).locator("visible=true")).toBeVisible(),
  };
}

test("tracker: an employee of a house opens every screen of their own", async () => {
  test.setTimeout(8 * 60_000);
  const studio = houses().design.name;

  // Nour holds shared work.
  let { work, window, view, title, browser } = await openWork("nour");
  await work.getByRole("group", { name: "Choose a house" }).getByRole("button", { name: studio }).click();
  await title(studio);
  await expect(work.locator(".board .column").first()).toBeVisible();
  await work.getByRole("button", { name: "Annual report" }).first().click();
  const task = work.getByRole("dialog", { name: "Annual report" });
  await task.getByRole("button", { name: /shares$/i }).click();
  await title("Share this work");
  await work.getByRole("button", { name: "Back to my work" }).click();
  // Back to the task the shares belong to.
  await expect(task).toBeVisible();
  await window.keyboard.press("Escape");
  await expect(task).toHaveCount(0);
  await work.getByRole("button", { name: "My points" }).click();
  await title("My points");
  await work.locator(".back:visible").click();
  await work.getByRole("button", { name: "Ask to do a task" }).click();
  await title("Ask to do a task");
  await work.locator(".back:visible").click();
  await view(/^Leaderboard/);
  await title(/Leaderboard/);
  await view(/tatistics$/);
  await title(/tatistics/);
  await view(/^Auctions/);
  await title("Auctions");
  await work.getByRole("button", { name: /^Prepare a bid/ }).first().click();
  await expect(work.getByRole("button", { name: "Review my bid" })).toBeVisible();
  await work.locator(".back:visible").click();
  await work.locator(".view-tabs:visible").getByRole("button", { name: /^Notices/ }).click();
  await expect(work.getByRole("dialog", { name: "Notices" })).toBeVisible();
  await window.keyboard.press("Escape");
  await work.getByRole("button", { name: "Help" }).locator("visible=true").click();
  await expect(work.getByRole("dialog")).toBeVisible();
  expect(await browser()).toEqual([]);
  desktop!.kill();

  // Karim asked for work; Salma was offered a share; Huda accepts work.
  ({ work, title, browser } = await openWork("karim"));
  await work.getByRole("button", { name: /^My requests/ }).click();
  await title("My requests");
  expect(await browser()).toEqual([]);
  desktop!.kill();
  ({ work, title, browser } = await openWork("salma"));
  await work.getByRole("button", { name: /offer/i }).first().click();
  await title("Shares offered to you");
  expect(await browser()).toEqual([]);
  desktop!.kill();
  ({ work, view, browser } = await openWork("huda"));
  await view(/^To review/);
  await expect(work.locator('[data-view="review"]')).toBeVisible();
  expect(await browser()).toEqual([]);
});

test("tracker: 150 cards in one column", async () => {
  test.setTimeout(8 * 60_000);
  const { column } = await packedHouse();
  const { window, work, browser } = await openWork("other");
  const root = work.locator('[data-view="work"]');
  await root.getByRole("group", { name: "Choose a house" }).getByRole("button", { name: "Packing house" }).click();
  // Omar Other is in this one house only, and its board opens.
  await expect(root.getByRole("group", { name: "Choose a house" }).getByRole("button")).toHaveCount(2);
  await expect(root.getByRole("heading", { level: 1, name: "Packing house" })).toBeVisible();
  await dragPackedCard(root, window);
  await walkPackedColumn(root, window);
  expect(await window.evaluate(() => new URLSearchParams(location.hash.slice(1)).get("column"))).toBe(column);
  await root.getByRole("button", { name: "Back to board" }).click();
  await expect(root.getByRole("button", { name: /^See more/ })).toBeFocused();
  // Fits the smallest window without scrolling sideways.
  expect(await work.evaluate((view) => view.scrollWidth - view.clientWidth)).toBeLessThan(2);
  expect(await browser()).toEqual([]);
});

test("tracker: an employee in no house has the Work view and is told what to do", async () => {
  test.setTimeout(4 * 60_000);
  const { work, view, title, browser } = await openWork("day");
  await expect(work.getByText("You are not in an auction house yet").locator("visible=true")).toBeVisible();
  await expect(work.getByRole("button", { name: "Manage houses" })).toHaveCount(0);
  await view(/^Auctions/);
  await title("Auctions");
  await view(/^My work/);
  await work.getByRole("button", { name: "My points" }).click();
  await title("My points");
  await work.locator(".back:visible").click();
  await work.getByRole("button", { name: "Help" }).locator("visible=true").click();
  await expect(work.getByRole("dialog")).toBeVisible();
  expect(await browser()).toEqual([]);
});

test("tracker: a house manager without a dashboard account manages the houses in the same window", async () => {
  test.setTimeout(6 * 60_000);
  const { app, work, browser } = await openWork("laila");
  await expect(work.getByText("You manage houses and work in none")).toBeVisible();
  const enter = async (): Promise<Page> => {
    await work.getByRole("button", { name: /^Manage houses/ }).click();
    await expect(work.locator('.manage-houses[data-state="open"]')).toBeVisible({ timeout: 60_000 });
    return app.windows().find((one) => one.url().includes("/auction-houses"))!;
  };
  let inside = await enter();
  const menu = inside.getByRole("navigation", { name: "Manage houses" });
  for (const name of [/^Requests/, /^Work to review/, /^Strikes/, /^Leaderboard/, /^Statistics/, /^Settings/, /^Houses/]) {
    await menu.getByRole("link", { name }).click();
    await expect(menu.getByRole("link", { name })).toHaveAttribute("aria-current", /page|true/);
    await expect(inside.getByRole("heading", { level: 1 }).first()).toBeVisible({ timeout: 30_000 });
  }
  await inside.goto(`${new URL(inside.url()).origin}/auction-houses/${houses().design.id}`).catch(() => undefined);
  await expect(inside.locator(".board")).toBeVisible({ timeout: 30_000 });
  // The rest of the dashboard and other addresses stay shut, and the page has nothing of the tracker's.
  expect(await inside.evaluate(() => [typeof (window as any).khaliduo, typeof (window as any).require])).toEqual(["undefined", "undefined"]);
  await inside.evaluate(() => void setTimeout(() => { location.href = "/payroll"; }));
  await inside.waitForTimeout(500);
  await expect.poll(() => inside.url()).toContain("/auction-houses");
  // The page goes away with its own click, so nothing in there can report back.
  // Asked of the page itself: for a locator, the refused address above still counts as on its way.
  await inside.evaluate(() => {
    const back = Array.from(document.querySelectorAll("a")).find((link) => link.textContent!.includes("Back to my portal"))!;
    setTimeout(() => back.click());
  });
  await expect(work.locator("webview")).toHaveCount(0);
  await expect(work.getByRole("heading", { level: 1, name: "My work" })).toBeVisible();
  inside = await enter();
  await expect(inside.getByRole("navigation", { name: "Manage houses" })).toBeVisible();
  expect(await browser()).toEqual([]);
});
