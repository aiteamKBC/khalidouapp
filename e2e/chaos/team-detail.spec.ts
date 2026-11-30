import { test, expect } from "@playwright/test";
import { seed } from "../fixtures/api.ts";
import { signInAs, watchPage } from "../fixtures/web.ts";
import { API_URL } from "../lib/env.ts";

test("team overview does not duplicate member enrichment or load hidden work and images", async ({ page }) => {
  await signInAs(page, "super");
  const calls: string[] = [];
  // The development StrictMode probe aborts its first mount. Count completed
  // reads, while the second test still checks every attempted roster's scope.
  page.on("requestfinished", request => {
    if (request.method() === "GET" && request.url().startsWith(API_URL)) calls.push(new URL(request.url()).pathname);
  });
  await page.goto(`/teams/${seed().teams.a.id}`);
  await expect(page.getByRole("heading", { name: seed().teams.a.name, exact: true })).toBeVisible();
  await page.waitForLoadState("networkidle");
  expect(calls).not.toContain(`/api/v1/teams/${seed().teams.a.id}/members`);
  expect(calls.filter(path => path === `/api/v1/teams/${seed().teams.a.id}/owners`)).toHaveLength(1);
  for (const path of ["/api/v1/tasks", "/api/v1/task-metrics", "/api/v1/screenshots"]) expect(calls).not.toContain(path);
});

test("team device and timesheet tabs reuse their own roster and never fetch the company roster", async ({ page }) => {
  await signInAs(page, "super");
  const watch = watchPage(page);
  const rosters: string[] = [];
  page.on("request", request => {
    if (request.method() === "GET" && request.url().includes("/employees-overview")) rosters.push(request.url());
  });
  await page.goto(`/teams/${seed().teams.a.id}`);
  await expect(page.getByRole("heading", { name: seed().teams.a.name, exact: true })).toBeVisible();
  await page.getByRole("tab", { name: "Devices", exact: true }).click();
  await page.waitForLoadState("networkidle");
  await page.getByRole("tab", { name: "Timesheets", exact: true }).click();
  await page.waitForLoadState("networkidle");
  expect(rosters.length).toBeGreaterThan(0);
  for (const url of rosters) expect(new URL(url).searchParams.get("team_id")).toBe(seed().teams.a.id);
  await watch.assertClean();
});
