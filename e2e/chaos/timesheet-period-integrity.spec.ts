import { test, expect } from "@playwright/test";
import { signInAs } from "../fixtures/web.ts";
import { seed } from "../fixtures/api.ts";
import fs from "node:fs";

const response = (seconds = 30) => ({
  success: true,
  data: [seed().employees.day, seed().employees.late].map((employee) => ({
    employee_id: employee.id,
    employee_name: employee.name,
    team_id: seed().teams.a.id,
    date: "2026-11-30",
    start_time: "2026-11-30T09:00:00Z",
    end_time: "2026-11-30T09:00:30Z",
    total_tracked_seconds: seconds,
    observed_tracked_seconds: seconds,
    active_seconds: seconds,
    idle_seconds: 0,
    recorded_overtime_seconds: 0,
    screenshot_count: 0,
  })),
});
const metric = (page: import("@playwright/test").Page, label: string) =>
  page.getByText(label, { exact: true }).first().locator("..");

test("timesheet totals add raw seconds before rounding across employees", async ({
  page,
}) => {
  await signInAs(page, "super");
  await page.route("**/timesheets/daily?**", (route) =>
    route.fulfill({ json: response() }),
  );
  await page.goto("/timesheets");
  await expect(metric(page, "Regular work")).toContainText("1m");
  await expect(metric(page, "Regular work")).not.toContainText("2m");
  const downloading = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export CSV", exact: true }).click();
  const download = await downloading;
  const contents = fs
    .readFileSync((await download.path())!, "utf8")
    .split("\n")
    .map((line) => line.split(","));
  const column = contents[0].indexOf("regular_work_minutes");
  expect(column).toBeGreaterThanOrEqual(0);
  expect(contents.slice(1).map((row) => Number(row[column]))).toEqual([
    0.5, 0.5,
  ]);
  const totalColumn = contents[0].indexOf("total_minutes");
  expect(contents.slice(1).map((row) => Number(row[totalColumn]))).toEqual([0.5, 0.5]);
});

test("timesheet date changes hide previous period totals and prevent stale exports", async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date("2026-11-30T00:00:00Z"));
  await signInAs(page, "super");
  let release!: () => void;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/timesheets/daily?**", async (route) => {
    if (
      new URL(route.request().url()).searchParams.get("day") === "2026-11-30"
    ) {
      await route.fulfill({ json: response(3600) });
      return;
    }
    await pending;
    await route.fulfill({ json: { success: true, data: [] } });
  });
  await page.goto("/timesheets");
  await expect(metric(page, "Regular work")).toContainText("2h");
  await page.locator("input").first().fill("29/11/2026");
  try {
    await expect(metric(page, "Regular work")).not.toContainText("2h");
    await expect(
      page.getByRole("button", { name: "Export CSV", exact: true }),
    ).toBeDisabled();
  } finally {
    release();
  }
  await expect(metric(page, "Regular work")).toContainText("0m");
  await expect(
    page.getByRole("button", { name: "Export CSV", exact: true }),
  ).toBeEnabled();
});

test("unavailable timesheet totals never masquerade as zero work", async ({
  page,
}) => {
  await signInAs(page, "super");
  await page.route("**/timesheets/daily?**", (route) =>
    route.fulfill({
      status: 503,
      json: {
        success: false,
        error: { code: "UNAVAILABLE", message: "Isolated timesheet failure" },
      },
    }),
  );
  await page.goto("/timesheets");
  await expect(
    page.getByText("Timesheets could not be loaded", { exact: true }),
  ).toBeVisible({ timeout: 30_000 });
  await expect(metric(page, "Regular work")).not.toContainText("0m");
  await expect(
    page.getByRole("button", { name: "Export CSV", exact: true }),
  ).toBeDisabled();
  await page.unroute("**/timesheets/daily?**");
  await page.getByRole("button", { name: "Retry", exact: true }).click();
  await expect(
    page.getByText("Timesheets could not be loaded", { exact: true }),
  ).toBeHidden();
  await expect(
    page.getByRole("button", { name: "Export CSV", exact: true }),
  ).toBeEnabled();
});
