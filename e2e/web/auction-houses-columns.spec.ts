// A column with 150 tasks (spec 023): the board draws ten, its page lists all of them, in the dashboard and the portal.
import { expect, test } from "@playwright/test";
import { employeeLogin, request } from "../fixtures/api.ts";
import { dragByHand, dragPackedCard, employee, hardToRead, manager, needsHouses, packedHouse, walkPackedColumn } from "../fixtures/houses.ts";

test.beforeEach(() => needsHouses());

test("houses: 150 cards in one column in the dashboard", async ({ browser }) => {
  test.setTimeout(6 * 60_000);
  const { id, column } = await packedHouse();
  const { context, page, assertClean } = await manager(browser, "super");
  await page.goto(`/auction-houses/${id}`);
  const root = page.locator(".ah").first();
  await expect(root.locator(".board")).toBeVisible({ timeout: 60_000 });
  await walkPackedColumn(root, page);

  // The address opens the same page again, and the last view is remembered.
  await root.getByRole("searchbox").fill("order 14");
  await expect(root.locator(".column-count")).toContainText("10 of 150 tasks");
  await expect(page).toHaveURL(new RegExp(`/auction-houses/${id}/column/${column}\\?.*q=order`));
  await page.reload();
  await expect(root.locator(".column-rows tbody tr")).toHaveCount(10, { timeout: 60_000 });
  await expect(root.getByRole("searchbox")).toHaveValue("order 14");
  await root.getByRole("link", { name: "Back to board" }).click();
  await root.getByRole("button", { name: /^See more/ }).click();
  await expect(root.locator(".column-rows tbody tr")).toHaveCount(50);
  assertClean("a column in the dashboard");
  await context.close();
});

test("houses: 150 cards in one column in the portal", async ({ browser }) => {
  test.setTimeout(6 * 60_000);
  const { id, column } = await packedHouse();
  const { context, page, assertClean } = await employee(browser, "other");
  await page.goto("/employee");
  await page.getByRole("tab", { name: /^My work/ }).click({ timeout: 60_000 });
  const root = page.locator(".ah").first().locator('[data-view="work"]');
  // Somebody in one house can open its board too.
  await root.getByRole("group", { name: "Choose a house" }).getByRole("button", { name: "Packing house" }).click();
  await walkPackedColumn(root, page);
  const address = page.url();
  expect(new URL(address).searchParams.get("column")).toBe(column);
  expect(new URL(address).searchParams.get("house")).toBe(id);
  // Force the slower-board order seen on a direct link. The column is
  // independently usable while the house-specific board has not arrived.
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  let held = false;
  await page.route((url) => url.pathname.endsWith("/auction-houses/work") && url.searchParams.get("house_id") === id, async (route) => {
    if (route.request().method() === "GET") {
      held = true;
      await gate;
    }
    await route.continue();
  });
  try {
    await page.goto(address);
    await expect(root.locator(".column-rows tbody tr")).toHaveCount(50, { timeout: 60_000 });
    await expect.poll(() => held).toBe(true);
    await root.getByRole("button", { name: "Back to board" }).click();
    await expect(root.locator(".page-column")).toHaveCount(0);
  } finally {
    release();
  }
  await expect(root.getByRole("button", { name: /^See more/ })).toBeFocused();
  expect(new URL(page.url()).searchParams.has("column")).toBe(false);
  assertClean("a column in the portal");
  await context.close();
});

test("houses: a card dropped on a capped column stays there, in the portal", async ({ browser }) => {
  test.setTimeout(5 * 60_000);
  await packedHouse();
  const { context, page, assertClean } = await employee(browser, "other");
  await page.goto("/employee");
  await page.getByRole("tab", { name: /^My work/ }).click({ timeout: 60_000 });
  const root = page.locator(".ah").first().locator('[data-view="work"]');
  await root.getByRole("group", { name: "Choose a house" }).getByRole("button", { name: "Packing house" }).click();
  await dragPackedCard(root, page);
  assertClean("dragging in the portal");
  await context.close();
});

test("houses: a manager who drops a card on a capped column is told whose move it is", async ({ browser }) => {
  test.setTimeout(5 * 60_000);
  const { id, column } = await packedHouse();
  const token = await employeeLogin("other");
  const portal = "/employee-portal/auction-houses";
  const work = await request<any>("GET", `${portal}/work?house_id=${id}`, { token });
  const card = work.cards.find((one: any) => one.title === "Pack order 030");
  const to = (columnId: string) => request("POST", `${portal}/tasks/${card.id}/move`, { token, body: { column_id: columnId } });
  await to(work.columns.find((one: any) => one.meaning === "working").id);
  try {
    const { context, page, assertClean } = await manager(browser, "super");
    await page.goto(`/auction-houses/${id}`);
    const board = page.locator(".ah").first().locator(".board");
    const taken = board.getByRole("group", { name: /^Taken / });
    await expect(taken.locator("h2 .num")).toHaveText("149", { timeout: 60_000 });
    await expect(taken.locator("[data-card]")).toHaveCount(10);
    await dragByHand(page, board.getByRole("group", { name: /^In progress / }).locator("[data-card]"), taken.locator("[data-card]").nth(2));
    await expect(page.getByText("Only the person doing the work can move it").first()).toBeVisible();
    await expect(taken.locator("h2 .num")).toHaveText("149");
    assertClean("dragging in the dashboard");
    await context.close();
  } finally {
    await to(column);
  }
});

test("houses: the page of a column can be read in the dark, in the dashboard", async ({ browser }, info) => {
  test.setTimeout(5 * 60_000);
  const { id, column } = await packedHouse();
  for (const lang of ["en", "ar"] as const) {
    const { context, page, assertClean } = await manager(browser, "super", lang);
    await page.addInitScript(() => {
      localStorage.setItem("khaliduo-light-default-applied", "1");
      localStorage.setItem("khaliduo-theme-v2", "dark");
    });
    for (const show of ["cards", "list"]) {
      await page.goto(`/auction-houses/${id}/column/${column}?show=${show}`);
      const root = page.locator(".ah").first();
      await expect(root.locator(".column-cards [data-card], .column-rows tbody tr")).toHaveCount(50, { timeout: 60_000 });
      await expect(page.locator("html")).toHaveClass(/(^| )dark( |$)/);
      await page.waitForTimeout(500);
      await info.attach(`${lang}-${show}`, { body: await page.screenshot(), contentType: "image/png" });
      expect(await hardToRead(root), `${show} ${lang}`).toEqual([]);
    }
    await page.goto(`/auction-houses/${id}/column/${column}?show=list&q=nothing-like-this`);
    await expect(page.locator(".ah .empty").first()).toBeVisible({ timeout: 60_000 });
    expect(await hardToRead(page.locator(".ah").first()), `nothing found ${lang}`).toEqual([]);
    await page.goto(`/auction-houses/${id}`);
    await expect(page.locator(".see-more")).toBeVisible({ timeout: 60_000 });
    expect(await hardToRead(page.locator(".ah .board").first()), `the board ${lang}`).toEqual([]);
    assertClean(`a column in the dark (${lang})`);
    await context.close();
  }
});

test("houses: somebody in exactly one house opens its board, in the portal", async ({ browser }) => {
  await packedHouse();
  const { context, page, token, assertClean } = await employee(browser, "other");
  expect((await request<any>("GET", "/employee-portal/auction-houses/status", { token })).house_count).toBe(1);
  await page.goto("/employee");
  await page.getByRole("tab", { name: /^My work/ }).click({ timeout: 60_000 });
  const root = page.locator(".ah").first().locator('[data-view="work"]');
  await expect(root.getByRole("group", { name: "Choose a house" }).getByRole("button")).toHaveCount(2);
  await root.getByRole("group", { name: "Choose a house" }).getByRole("button", { name: "Packing house" }).click();
  await expect(root.getByRole("heading", { level: 1, name: "Packing house" })).toBeVisible();
  await expect(root.locator(".board .column")).toHaveCount(5);
  assertClean("the board of one house");
  await context.close();
});
