import { expect, test } from "@playwright/test";
import { signInAs } from "../fixtures/web.ts";
import { seed } from "../fixtures/api.ts";

test("HR opens one cycle, drills down without day requests and downloads the filtered workbook", async ({
  page,
}) => {
  await signInAs(page, "hr");
  const calls: string[] = [];
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (/\/(cycle-review|attendance|screenshots|payroll)(\/|$)/.test(path))
      calls.push(path);
  });
  await page.goto("/khaliduo-monitoring");
  await expect(
    page.getByRole("heading", { name: "Attendance Overview" }),
  ).toBeVisible();
  await page.getByPlaceholder("Find employee").fill(seed().employees.day.name);
  const first = page.locator(".km-person").first();
  await expect(first).toBeVisible({ timeout: 60000 });
  const source = page.getByRole("group", { name: "Attendance source" });
  if (await source.isVisible()) {
    await expect(
      page.getByRole("columnheader", { name: "Fingerprint late days" }),
    ).toBeVisible();
    await first.click();
    await expect(
      page.getByRole("group", { name: "Filter attendance days" }),
    ).toBeVisible();
    await page.keyboard.press("Escape");
    await source.getByRole("button", { name: "Khaliduo Tracker" }).click();
  }
  await expect(
    page.getByRole("columnheader", { name: "Deductions" }),
  ).toBeVisible();
  const initial = calls.length;
  expect(initial).toBeGreaterThan(0);
  expect(calls.every((p) => p === "/api/v1/cycle-review")).toBeTruthy();
  const help = page.getByRole("tooltip");
  const due = page.getByRole("columnheader", { name: "Due", exact: true });
  await due.hover();
  await expect(help).toContainText("أيام العمل المجدولة");
  await due.getByRole("button").click();
  await expect(due).toHaveAttribute("aria-sort", "descending");
  await page.keyboard.press("Tab");
  await expect(help).toContainText("أيام الحضور");
  await page.keyboard.press("Escape");
  await expect(help).toHaveCount(0);
  const choose = page.locator(".km-choose summary");
  await choose.click();
  const optional = page.getByRole("checkbox", {
    name: "Shortfall",
    exact: true,
  });
  await optional.hover();
  await expect(help).toContainText("الساعات الناقصة");
  await optional.check();
  await choose.click();
  await expect(
    page.getByRole("columnheader", { name: "Shortfall" }),
  ).toHaveCount(1);
  await page
    .getByRole("button", { name: /· Deductions 0 days/ })
    .first()
    .click();
  await expect(
    page.getByText("No automatic lateness deductions in this period."),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator(".km-sheet")).toHaveCount(0);
  await page.getByRole("button", { name: "Show days" }).click();
  const days = page.locator(".km-date");
  await expect(days.first()).toContainText("26/");
  await expect(days.last()).toContainText("25/");
  await days.first().hover();
  await expect(help).toContainText("اللون والرمز");
  await first.click();
  await expect(page.locator(".km-sheet tbody tr")).toHaveCount(
    await days.count(),
  );
  await page
    .locator(".km-sheet")
    .getByRole("columnheader", { name: "Grace", exact: true })
    .hover();
  await expect(help).toContainText("مدة السماح");
  await page.mouse.move(0, 0);
  await expect(help).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(page.locator(".km-sheet")).toHaveCount(0);
  expect(calls).toHaveLength(initial);
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export Excel" }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/^Khaliduo-.*\.xlsx$/);
  expect(await file.failure()).toBeNull();
});

test("team lead cannot access payroll monitoring by URL", async ({ page }) => {
  await signInAs(page, "lead");
  let reads = 0;
  page.on("request", (request) => {
    if (request.url().includes("/api/v1/cycle-review")) reads++;
  });
  await page.goto("/khaliduo-monitoring");
  await expect(
    page.getByRole("heading", { name: "Access denied" }),
  ).toBeVisible();
  expect(reads).toBe(0);
});
