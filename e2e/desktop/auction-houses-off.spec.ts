// The tracker of a company without auction houses: no Work screen, time is tracked with no task.
import { expect, test } from "@playwright/test";
import { seed } from "../fixtures/api.ts";
import { launchDesktop, newDesktopProfile, signIn, swal, type Desktop } from "../fixtures/desktop.ts";
import { needsHouses } from "../fixtures/houses.ts";

let desktop: Desktop | undefined;
test.beforeEach(() => needsHouses(false));
test.afterEach(() => desktop?.kill());

test("houses off: the tracker has no Work screen and no tasks", async () => {
  desktop = await launchDesktop(newDesktopProfile("houses-off"));
  const { window } = desktop;
  await signIn(window, seed().employees.karim.email, seed().employeePassword);
  await swal(window).click("Not working");
  const nav = window.getByRole("navigation", { name: "Primary navigation" });
  await expect(nav.getByRole("button", { name: "Tracker", exact: true })).toBeVisible();
  await expect(nav.getByRole("button", { name: "Tasks", exact: true })).toHaveCount(0);
  expect(await window.evaluate(() => localStorage.getItem("khaliduo-theme"))).toBe("light");
  expect(Boolean((await desktop.status()).auctionHouses)).toBe(false);
  await expect(nav.getByRole("button", { name: "Work", exact: true })).toHaveCount(0);
  expect(desktop.pageErrors).toEqual([]);
});
