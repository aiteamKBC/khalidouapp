import { test, expect } from "@playwright/test";
import { seed } from "../fixtures/api.ts";
import { signInAs, watchPage } from "../fixtures/web.ts";
import { API_URL } from "../lib/env.ts";

test("employee details request a bounded assignment preview instead of the company task page", async ({ page }) => {
  await signInAs(page, "super");
  const calls: string[] = [];
  page.on("request", request => {
    if (request.url().startsWith(API_URL)) calls.push(new URL(request.url()).pathname);
  });
  await page.goto(`/employees/${seed().employees.day.id}`);
  await expect(page.getByRole("heading", { name: seed().employees.day.name, exact: true })).toBeVisible();
  await page.waitForLoadState("networkidle");
  expect(calls).toContain(`/api/v1/employees/${seed().employees.day.id}/task-preview`);
  expect(calls).not.toContain("/api/v1/tasks");
  for (const path of ["/api/v1/screenshots", "/api/v1/devices", "/api/v1/payroll/sheet"]) expect(calls).not.toContain(path);
});

test("changing the employee route never shows the previous person while the next profile loads", async ({ page }) => {
  await signInAs(page, "super");
  const watch = watchPage(page);
  await page.goto(`/employees/${seed().employees.day.id}`);
  const previous = page.getByRole("heading", { name: seed().employees.day.name, exact: true });
  await expect(previous).toBeVisible();
  let release = () => {};
  const gate = new Promise<void>(resolve => { release = resolve; });
  await page.route(`**/employees-overview?employee_id=${seed().employees.late.id}`, async route => {
    await gate;
    await route.continue();
  });
  try {
    await page.evaluate(next => {
      window.history.pushState(window.history.state, "", next);
      window.dispatchEvent(new PopStateEvent("popstate", { state: window.history.state }));
    }, `/employees/${seed().employees.late.id}`);
    await expect(page).toHaveURL(new RegExp(seed().employees.late.id));
    await expect(previous).toHaveCount(0, { timeout: 5000 });
  } finally { release(); }
  await expect(page.getByRole("heading", { name: seed().employees.late.name, exact: true })).toBeVisible();
  await watch.assertClean();
});

test("an unavailable employee profile displays an error and a way back", async ({ page }) => {
  await signInAs(page, "super");
  await page.goto("/employees/11111111-1111-4111-8111-111111111111");
  await expect(page.getByRole("alert")).toContainText("Employee profile could not be loaded");
  await expect(page.getByRole("button", { name: "Try again", exact: true })).toBeVisible();
});
