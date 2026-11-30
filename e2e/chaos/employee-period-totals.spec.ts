import { test, expect } from "@playwright/test";
import { signInAs } from "../fixtures/web.ts";
import { seed } from "../fixtures/api.ts";

test("employee period cards keep authoritative zeroes and never replace them with larger live or other-period totals", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-11-26T12:00:00Z"));
  await signInAs(page, "super");
  const employeeId = seed().employees.day.id;
  await page.route("**/timesheets/employee/**", async route => {
    const response = await route.fetch(), body = await response.json();
    const row = (date: string, seconds: number) => ({ employee_id: employeeId, date,
      total_tracked_seconds: seconds, observed_tracked_seconds: seconds,
      active_seconds: seconds, idle_seconds: 0, observed_idle_seconds: 0,
      screenshot_count: 0, points: 0 });
    body.data = [row("2026-11-25", 300), row("2026-11-26", 0)];
    await route.fulfill({ response, json: body });
  });
  await page.route("**/activity/timeline?**", async route => {
    const response = await route.fetch(), body = await response.json();
    Object.assign(body.data, { worked_seconds: 36000, idle_seconds: 7200, intervals: [] });
    await route.fulfill({ response, json: body });
  });
  await page.goto(`/employees/${employeeId}`);
  await expect(page.getByRole("heading", { name: seed().employees.day.name, exact: true })).toBeVisible();
  await page.waitForLoadState("networkidle");
  for (const [title, expected] of [["Today", "0m"], ["This week", "5m"], ["This month", "0m"]]) {
    const cardTitle = page.getByText(title, { exact: true }).first().locator("..");
    await expect(cardTitle, title).toHaveText(new RegExp(`^${title}\\s*${expected}$`));
    await expect(cardTitle, title).not.toContainText("10h");
  }
  await expect(page.getByRole("group", { name: "Today time summary", exact: true }).getByText("0%", { exact: true })).toBeVisible();
});

test("employee periods add two thirty-second days before formatting a one-minute total", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-11-27T12:00:00Z"));
  await signInAs(page, "super");
  const employeeId = seed().employees.day.id;
  await page.route("**/timesheets/employee/**", async route => {
    const response = await route.fetch(), body = await response.json();
    body.data = ["2026-11-26", "2026-11-27"].map(date => ({ employee_id: employeeId, date,
      total_tracked_seconds: 30, observed_tracked_seconds: 30, active_seconds: 30,
      idle_seconds: 0, observed_idle_seconds: 0, screenshot_count: 0, points: 0 }));
    await route.fulfill({ response, json: body });
  });
  await page.goto(`/employees/${employeeId}`);
  for (const [title, expected] of [["Today", "30s"], ["This week", "1m"], ["This month", "1m"]]) {
    await expect(page.getByText(title, { exact: true }).first().locator("..")).toHaveText(new RegExp(`^${title}\\s*${expected}$`));
  }
});

test("failed employee period totals remain unavailable until a successful retry", async ({ page }) => {
  await signInAs(page, "super");
  await page.route("**/timesheets/employee/**", route => route.fulfill({ status: 503,
    json: { success: false, error: { code: "UNAVAILABLE", message: "Isolated time totals fault" } } }));
  await page.goto(`/employees/${seed().employees.day.id}`);
  await expect(page.getByRole("heading", { name: seed().employees.day.name, exact: true })).toBeVisible();
  const retry = page.getByRole("button", { name: "Retry time totals", exact: true });
  await expect(retry).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText("Today", { exact: true }).first().locator("..")).toContainText("—");
  await page.unroute("**/timesheets/employee/**");
  await retry.click();
  await expect(retry).toBeHidden();
  await expect(page.getByText("Today", { exact: true }).first().locator("..")).not.toContainText("—");
});
