import { test, expect } from "@playwright/test";
import { signInAs } from "../fixtures/web.ts";
import { seed } from "../fixtures/api.ts";
import { API_URL } from "../lib/env.ts";

test("report duration keeps thirteen minutes instead of rounding to zero hours", async ({
  page,
}) => {
  await signInAs(page, "super");
  const rows = [
    {
      employee_id: seed().employees.day.id,
      name: seed().employees.day.name,
      email: seed().employees.day.email,
      active_seconds: 600,
      idle_seconds: 180,
      total_seconds: 780,
    },
  ];
  const paths = new Set<string>();
  await page.route(API_URL + "/reports/**", (route) => {
    const url = new URL(route.request().url());
    paths.add(url.pathname);
    if (url.pathname.endsWith("/employee-options"))
      return route.fulfill({
        json: {
          success: true,
          data: rows.map((row) => ({ id: row.employee_id, name: row.name })),
          meta: { total_pages: 1 },
        },
      });
    return route.fulfill({
      json: {
        success: true,
        data: url.pathname.endsWith("/summary")
          ? { total_tracked_seconds: 780, screenshots: 0, employees: rows }
          : rows,
      },
    });
  });
  await page.goto("/reports");
  await expect(
    page.getByText(/^(Total hours|Tracked time)$/).locator(".."),
  ).toContainText("13m");
  await expect(
    page.getByText("Active", { exact: true }).first().locator(".."),
  ).toContainText("10m");
  await expect(
    page.getByText("Idle", { exact: true }).first().locator(".."),
  ).toContainText("3m");
  expect([...paths].some((path) => path.endsWith("/reports/employees"))).toBe(
    false,
  );
});

test("failed report snapshots stay unavailable and cannot export an incomplete report", async ({
  page,
}) => {
  await signInAs(page, "super");
  await page.route(API_URL + "/reports/**", (route) =>
    route.fulfill({
      status: 503,
      json: {
        success: false,
        error: { code: "UNAVAILABLE", message: "Isolated report failure" },
      },
    }),
  );
  await page.goto("/reports");
  await expect(
    page.getByText("Reports could not be loaded", { exact: true }),
  ).toBeVisible({ timeout: 30_000 });
  await expect(
    page.getByRole("button", { name: "Export CSV", exact: true }),
  ).toBeDisabled();
  await page.unroute(API_URL + "/reports/**");
  await page
    .getByRole("button", { name: "Retry reports", exact: true })
    .click();
  await expect(
    page.getByText("Reports could not be loaded", { exact: true }),
  ).toBeHidden();
  await expect(
    page.getByRole("button", { name: "Export CSV", exact: true }),
  ).toBeEnabled();
});

test("report viewing permission does not expose the export action", async ({
  page,
}) => {
  await signInAs(page, "super");
  let employeeDirectoryReads = 0;
  await page.route(API_URL + "/employees?**", (route) => {
    employeeDirectoryReads += 1;
    return route.fulfill({
      status: 403,
      json: {
        success: false,
        error: { code: "FORBIDDEN", message: "No People access" },
      },
    });
  });
  await page.route("**/auth/me", async (route) => {
    const response = await route.fetch(),
      body = await response.json();
    Object.assign(body.data, {
      is_super_admin: false,
      permission_mode: "custom",
      permissions: ["reports.view"],
    });
    await route.fulfill({ response, json: body });
  });
  await page.goto("/reports");
  await expect(
    page.getByRole("heading", { name: "Reports", exact: true }),
  ).toBeVisible();
  await page.waitForLoadState("networkidle");
  await expect(
    page.getByRole("button", { name: "Export CSV", exact: true }),
  ).toBeHidden();
  expect(employeeDirectoryReads).toBe(0);
  await expect(
    page.getByText("Employee filter options could not be loaded.", {
      exact: true,
    }),
  ).toBeHidden();
});
