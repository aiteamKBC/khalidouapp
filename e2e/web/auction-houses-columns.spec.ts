// A column with 150 tasks (spec 023): the board draws ten, its page lists all of them, in the dashboard and the portal.
import { expect, test } from "@playwright/test";
import { employee, manager, needsHouses, packedHouse, walkPackedColumn } from "../fixtures/houses.ts";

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
  await page.goto(address);
  await expect(root.locator(".column-rows tbody tr")).toHaveCount(50, { timeout: 60_000 });
  await root.getByRole("button", { name: "Back to board" }).click();
  await expect(root.getByRole("button", { name: /^See more/ })).toBeFocused();
  expect(new URL(page.url()).searchParams.has("column")).toBe(false);
  assertClean("a column in the portal");
  await context.close();
});
