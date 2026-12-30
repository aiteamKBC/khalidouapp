// The Devices page (owner request, 17 Dec 2026): headline numbers that add up,
// a "People needing an exam device" count and filter, search, "Mark as exam
// device" only where HR must act, and the rarer actions in a ⋯ menu.
//
// Lamia Late gets two invented computers, so she has "two or more, none chosen".
// Both are revoked at the end, so her exam device state is as before for any
// journey that runs later. Everything here is invented.
//
// Optional: DEVICES_SHOTS_DIR=<folder> saves screenshots at 1280 px.
import { test, expect, type Page } from "@playwright/test";
import crypto from "node:crypto";
import path from "node:path";
import { asAdmin, employeeLogin, request, seed } from "../fixtures/api.ts";
import { signInAs, watchPage } from "../fixtures/web.ts";

const SHOTS = process.env.DEVICES_SHOTS_DIR;
const WHO = "late" as const;

async function enroll(name: string) {
  const token = await employeeLogin(WHO);
  const enrollment = await request("POST", "/agent/enroll-authenticated", {
    token,
    body: {
      device: {
        installation_id: `e2e-devices-${crypto.randomUUID()}`,
        device_name: name,
        operating_system: "Windows 11 (E2E)",
        agent_version: "2.0.24",
        timezone: seed().timezone,
      },
    },
  });
  return enrollment.device.id as string;
}

const tileValue = async (page: Page, label: string) =>
  Number(
    await page
      .locator(".admin-metric", { hasText: label })
      .locator(".admin-metric-value")
      .innerText(),
  );

test("Devices: counts add up, the exam device filter, search and the row menu", async ({ page }) => {
  test.setTimeout(120_000);
  const hr = await asAdmin("hr");
  const suffix = crypto.randomUUID().slice(0, 6).toUpperCase();
  const office = `E2E-OFFICE-${suffix}`;
  const home = `E2E-HOME-${suffix}`;
  const ids = [await enroll(office), await enroll(home)];
  const lamia = seed().employees[WHO].name;

  try {
    await page.setViewportSize({ width: 1280, height: 900 });
    await signInAs(page, "hr");
    const watch = watchPage(page);
    await page.goto("/devices");
    await expect(page.getByRole("heading", { name: "Devices", exact: true })).toBeVisible();
    const table = page.getByRole("table");
    // A row is found by its own name cell: another computer of the same person may
    // say "Online on <this one>" in its row.
    const rowOf = (name: string) =>
      table.getByRole("row").filter({ has: page.getByRole("cell", { name, exact: true }) });
    await expect(table.getByRole("cell", { name: office, exact: true })).toBeVisible();

    // The headline numbers add up: online + offline + revoked = registered.
    const registered = page.locator(".admin-metric", { hasText: "Registered devices" });
    const hint = await registered.locator(".admin-metric-hint").innerText();
    const [online, offline, revoked] = (hint.match(/\d+/g) ?? []).map(Number);
    expect(online + offline + revoked).toBe(await tileValue(page, "Registered devices"));
    expect(await tileValue(page, "People needing an exam device")).toBeGreaterThanOrEqual(1);
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, "devices-all.png"), fullPage: true });

    // On someone's only computer there is no "Mark as exam device" anywhere in the row.
    for (const row of await table.getByRole("row").filter({ hasText: "Exam device (only computer)" }).all())
      await expect(row.getByRole("button", { name: "Mark as exam device" })).toHaveCount(0);

    // The tile opens the filter: Lamia's two computers, each with the button on the row.
    await page.locator(".admin-metric", { hasText: "People needing an exam device" }).click();
    await expect(page).toHaveURL(/exam=unchosen/);
    await expect(page.getByText("Until you mark one they can open exams only with an HR code.")).toBeVisible();
    for (const name of [office, home]) {
      const row = rowOf(name);
      await expect(row).toContainText(lamia);
      await expect(row).toContainText("Several devices, none chosen");
      await expect(row.getByRole("button", { name: "Mark as exam device" })).toBeVisible();
    }
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, "devices-needs-exam-device.png"), fullPage: true });

    // Search narrows to one computer; the URL keeps it.
    await page.getByLabel("Search").fill(home.toLowerCase());
    await expect(page).toHaveURL(/q=/);
    await expect(rowOf(home)).toHaveCount(1);
    await expect(rowOf(office)).toHaveCount(0);

    // The rarer actions are in the ⋯ menu.
    await table.getByRole("button", { name: `More actions for ${home}` }).click();
    await expect(page.getByRole("menuitem", { name: "Reassign" })).toBeVisible();
    await expect(page.getByRole("menuitem", { name: "Revoke" })).toBeVisible();
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, "devices-row-menu.png") });
    await page.keyboard.press("Escape");

    // Mark the home computer: Lamia leaves the filter and the count drops.
    await rowOf(home).getByRole("button", { name: "Mark as exam device" }).click();
    await page.getByRole("button", { name: "Mark as exam device" }).last().click();
    await expect(page.getByText(`${home} is now ${lamia}'s exam device.`)).toBeVisible();
    await page.getByLabel("Search").fill("");
    await expect(rowOf(office)).toHaveCount(0);

    // Show: All devices. Her office PC now offers the move only in the menu.
    await page.getByLabel("Show").click();
    await page.getByRole("option", { name: "All devices" }).click();
    const officeRow = rowOf(office);
    await expect(officeRow.getByRole("button", { name: "Mark as exam device" })).toHaveCount(0);
    await officeRow.getByRole("button", { name: `More actions for ${office}` }).click();
    await expect(page.getByRole("menuitem", { name: "Mark as exam device" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(rowOf(home)).toContainText("Exam device");

    await watch.assertClean();
  } finally {
    for (const id of ids) await hr.post(`/devices/${id}/revoke`).catch(() => undefined);
  }
});
