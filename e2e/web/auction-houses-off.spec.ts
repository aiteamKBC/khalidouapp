// With AUCTION_HOUSES_ENABLED off again, after houses, work and points were made: nothing of the feature is
// left to see or to call. There is no other task system, so there are no tasks at all then.
import { expect, test } from "@playwright/test";
import { asAdmin, employeeLogin, request, seed } from "../fixtures/api.ts";
import { employee, houses, manager, needsHouses } from "../fixtures/houses.ts";

test.beforeEach(() => needsHouses(false));

test("houses off: the dashboard has no entry and its addresses do not exist", async ({ browser }) => {
  const { page, assertClean } = await manager(browser, "super");
  await page.goto("/dashboard");
  await expect(page.getByRole("link", { name: "Screenshot library", exact: true })).toBeVisible({ timeout: 60_000 });
  for (const name of ["Auction houses", "Strikes", "Projects & Tasks"]) await expect(page.getByRole("link", { name, exact: true })).toHaveCount(0);
  const { design } = houses();
  for (const address of ["", `/${design.id}`, `/${design.id}/new`, `/task/${design.tasks.waiting}/bids`, "/reviews", "/strikes", "/leaderboard", "/statistics", "/settings"]) {
    await page.goto(`/auction-houses${address}`);
    await expect(page.getByRole("heading", { name: "404" }), address).toBeVisible();
    await expect(page.locator(".ah").getByRole("heading", { level: 1 })).toHaveCount(0);
  }
  assertClean("dashboard without houses");
});

test("houses off: every route is closed to managers, employees and admins", async () => {
  const { design } = houses();
  const T = design.tasks;
  for (const key of ["super", "mona"] as const) {
    const admin = await asAdmin(key);
    expect((await admin.get("/auction-houses/status")).enabled).toBe(false);
    for (const [method, path, body] of [
      ["GET", ""], ["GET", `/${design.id}/board`], ["GET", `/tasks/${T.held}`], ["GET", `/tasks/${T.waiting}/bids`],
      ["GET", "/reviews"], ["GET", "/strikes"], ["GET", "/settings"], ["GET", `/routines/${T.routine}`], ["GET", "/leaderboard"], ["GET", "/statistics"],
      ["GET", "/accounts"], ["GET", "/notices"],
      ["POST", `/tasks/${T.open}/auction/close`, {}], ["POST", `/bans/${seed().employees.tarek.id}/lift`, {}],
    ] as [string, string, unknown?][]) {
      expect(await admin.status(method, `/auction-houses${path}`, body), `${key} ${method} ${path}`).toBe(404);
    }
  }
  const token = await employeeLogin("karim");
  for (const path of ["/auctions", `/auctions/${T.open}`, "/work", "/points", "/points/history", "/leaderboard", "/statistics", "/focus"]) {
    const answer = await request<Response>("GET", `/employee-portal/auction-houses${path}`, { token, raw: true });
    expect(answer.status, path).toBe(404);
  }
});

test("houses off: the portal has no tab for work", async ({ browser }) => {
  const { page, assertClean } = await employee(browser, "yara");
  await page.goto("/employee");
  const overview = page.getByRole("tab", { name: "Overview", exact: true });
  await expect(overview).toBeVisible({ timeout: 60_000 });
  await expect(page.getByRole("tab", { name: /^My (work|tasks)/ })).toHaveCount(0);
  // Addresses that trackers installed earlier still open.
  for (const view of ["tasks", "auctions", "task-history", "request-task"]) {
    await page.goto(`/employee?view=${view}`);
    await expect(overview, view).toHaveAttribute("aria-selected", "true");
    await expect(page.locator(".ah"), view).toHaveCount(0);
  }
  assertClean("portal without houses");
});
