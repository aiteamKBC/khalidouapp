import { expect, test } from "@playwright/test";
import { employeeLogin } from "../fixtures/api.ts";

test("employee history pages beyond 50, opens a calendar month and its day timeline", async ({ page }) => {
  const token = await employeeLogin("day");
  await page.addInitScript((value) => sessionStorage.setItem("khaliduo.employee.auth", value), token);
  const calls: URL[] = [];
  let unavailable = true;
  await page.route("**/api/v1/employee-portal/screenshots?*", async (route) => {
    expect(route.request().headers().authorization).toBe(`Bearer ${token}`);
    const url = new URL(route.request().url());
    calls.push(url);
    const pageNumber = Number(url.searchParams.get("page"));
    const day = url.searchParams.get("day") ?? `${url.searchParams.get("month")}-01`;
    if (day === "2000-01-02" && unavailable) {
      await route.fulfill({ status: 503, json: { success: false, error: { code: "TEMPORARY", message: "Temporary failure" } } });
      return;
    }
    const empty = day === "2000-01-01";
    const count = empty ? 0 : pageNumber === 3 ? 7 : 24;
    await route.fulfill({ json: {
      success: true, meta: { page: pageNumber, total: empty ? 0 : 55, total_pages: empty ? 1 : 3, timezone: "Africa/Cairo" },
      data: Array.from({ length: count }, (_, index) => ({
        id: `synthetic-${pageNumber}-${index}`, captured_at: `${day}T08:00:00Z`, tracked_seconds: 0,
        thumbnail_url: "/api/v1/employee-portal/screenshots/synthetic/thumbnail",
        temporary_url: "/api/v1/employee-portal/screenshots/synthetic/file",
      })),
    } });
  });
  await page.route("**/api/v1/employee-portal/screenshots/synthetic/*", (route) => route.fulfill({
    contentType: "image/png", body: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==", "base64"),
  }));
  await page.goto("/employee?view=screenshots");
  const history = page.getByRole("region", { name: "My screenshot history" });
  await expect(history.getByRole("button", { name: "Preview screenshot", exact: false })).toHaveCount(24);
  await history.getByRole("button", { name: "Older screenshots" }).first().click();
  await expect(history.getByText("Page 2 of 3", { exact: false }).first()).toBeVisible();
  await history.getByRole("button", { name: "Older screenshots" }).first().click();
  await expect(history.getByRole("button", { name: "Preview screenshot", exact: false })).toHaveCount(7);
  await history.getByLabel("View", { exact: true }).selectOption("month");
  await expect.poll(() => calls.at(-1)?.searchParams.has("month")).toBe(true);
  await expect(history.getByRole("button", { name: "Open day" }).first()).toBeVisible();
  await history.getByRole("button", { name: "Open day" }).first().click();
  await expect(history.getByRole("heading", { name: "Day details" })).toBeVisible();
  await history.getByRole("button", { name: "Hide day timeline" }).click();
  await history.getByLabel("Date", { exact: true }).fill("2000-01-01");
  await expect(history.getByText("No screenshots available for this day.")).toBeVisible();
  await expect(history.getByRole("button", { name: "Preview screenshot", exact: false })).toHaveCount(0);
  await history.getByLabel("Date", { exact: true }).fill("2000-01-02");
  await expect(history.getByText("Could not load screenshots.", { exact: false })).toBeVisible({ timeout: 30_000 });
  unavailable = false;
  await history.getByRole("button", { name: "Try again" }).click();
  await expect(history.getByRole("button", { name: "Preview screenshot", exact: false })).toHaveCount(24);
  expect(calls.every((url) => url.searchParams.get("page_size") === "24")).toBe(true);
});
