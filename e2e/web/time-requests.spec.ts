import { expect, test } from "@playwright/test";
import { companyToday, seed } from "../fixtures/api.ts";
import { signInAs } from "../fixtures/web.ts";

// Exclude the navigation badge's separate request-count query.
const requestsPath = (url: URL) =>
  url.pathname.endsWith("/api/v1/time-adjustment-requests") &&
  url.searchParams.get("request_group") === "time";

function idleRequest() {
  return {
    id: "83c3e25b-e441-4e18-9a04-47bdb129f339",
    employee_id: seed().employees.day.id,
    employee_name: seed().employees.day.name,
    request_type: "idle_time",
    requested_date: companyToday(),
    requested_minutes: 12,
    reason: "Completed an offline client meeting (refresh regression)",
    status: "pending",
    created_at: new Date().toISOString(),
  };
}

test("an idle explanation arriving after the review page opens appears without reloading", async ({ page }) => {
  let submitted = false;
  let reads = 0;
  const row = idleRequest();
  await page.route(requestsPath, async (route) => {
    reads += 1;
    await route.fulfill({ json: { success: true, data: submitted ? [row] : [], meta: {} } });
  });
  await signInAs(page, "hr");
  await page.goto("/time-adjustments");
  await expect(page.getByRole("heading", { name: "Time Requests", exact: true })).toBeVisible();
  await expect.poll(() => reads).toBeGreaterThan(0);
  await page.waitForLoadState("networkidle");
  const initialReads = reads;

  // A separate desktop has submitted successfully; the already-open admin
  // page must discover it without navigation or a browser reload.
  submitted = true;
  await expect(page.getByRole("row").filter({ hasText: row.reason })).toBeVisible({ timeout: 25_000 });
  expect(reads).toBeGreaterThan(initialReads);
  expect(reads).toBeLessThanOrEqual(initialReads + 3);
});

test("a failed request list is visible and can be retried instead of looking empty", async ({ page }) => {
  let failed = true;
  await page.route(requestsPath, async (route) => {
    await route.fulfill(failed
      ? { status: 403, json: { success: false, error: { code: "FORBIDDEN", message: "Temporary fixture refusal" } } }
      : { json: { success: true, data: [], meta: {} } });
  });
  await signInAs(page, "hr");
  await page.goto("/time-adjustments");
  await expect(page.getByRole("alert")).toContainText("Could not load time requests");
  await expect(page.getByText("No time requests match these filters.")).toHaveCount(0);
  failed = false;
  await page.getByRole("button", { name: "Refresh requests" }).click();
  await expect(page.getByText("No time requests match these filters.")).toBeVisible();
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("a refresh failure keeps the last loaded requests and identifies them as stale", async ({ page }) => {
  let failed = false;
  const row = idleRequest();
  await page.route(requestsPath, async (route) => {
    await route.fulfill(failed
      ? { status: 403, json: { success: false, error: { code: "FORBIDDEN", message: "Temporary fixture refusal" } } }
      : { json: { success: true, data: [row], meta: {} } });
  });
  await signInAs(page, "hr");
  await page.goto("/time-adjustments");
  const requestRow = page.getByRole("row").filter({ hasText: row.reason });
  await expect(requestRow).toBeVisible();
  failed = true;
  await page.getByRole("button", { name: "Refresh requests" }).click();
  await expect(page.getByRole("alert")).toContainText("Showing the last loaded requests");
  await expect(requestRow).toBeVisible();
});
