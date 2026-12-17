// Spec 022 part 5: job descriptions in the browser, against the local e2e stack
// (local database). Every name, title and duty here is invented.
//
// HR imports a handbook file with three records (two match seeded employees,
// one matches nobody and stays Unassigned), confirms and sends the drafts.
// Dina Day reads hers in the portal Profile and asks for a change; HR edits it
// as a new version with "What changed" and sends it again; she approves it
// with one confirmation and the approved PDF appears under Documents. A team
// leader has no Job descriptions entry and the API refuses him.
//
// Screenshots (English and Arabic, 1280 px) go to KHALIDUO_SHOTS_DIR when it
// is set, else to the test's output folder.
import {
  test,
  expect,
  type Browser,
  type Page,
  type TestInfo,
} from "@playwright/test";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { asAdmin, employeeLogin, seed } from "../fixtures/api.ts";
import { signInAs, watchPage } from "../fixtures/web.ts";

test.describe.configure({ mode: "serial" });

const TAG = crypto.randomBytes(2).toString("hex").toUpperCase();
const DINA_TITLE = `Insights Analyst ${TAG}`;
const COMMENT = "Please add the weekly reporting duty to my main duties.";
const WHAT_CHANGED = "Added the weekly reporting duty you asked for.";

function handbook() {
  const day = seed().employees.day.name;
  const other = seed().employees.other.name;
  return {
    handbook: {
      title: "Invented staff handbook",
      acknowledgement_text:
        "I have read this job description and I understand my duties.",
    },
    job_descriptions: [
      {
        handbook_ref: `E2E-${TAG}-1`,
        name_in_handbook: day,
        job_title: DINA_TITLE,
        department: "Insights",
        details: { line_manager: "Invented Manager", job_level: "Level 2" },
        note: null,
        role_purpose:
          "Turn the team's activity numbers into short, clear monthly notes.",
        sections: [
          {
            heading: "Main duties",
            list_label: null,
            items: [
              "Prepare the monthly activity summary.",
              "Check that the numbers in each summary add up.",
            ],
          },
          {
            heading: "Working pattern",
            text: "Office based, with one remote day a week.",
          },
        ],
        outputs_and_performance_indicators:
          "Summaries delivered by the fifth working day.",
        skills: "Spreadsheets, plain writing.",
        effective_date: "1 September 2026",
        khaliduo_match_hint: { name_in_khaliduo: day, confidence: "sure" },
      },
      {
        handbook_ref: `E2E-${TAG}-2`,
        name_in_handbook: other,
        job_title: `Support Coordinator ${TAG}`,
        department: "Operations",
        role_purpose: "Keep the support queue moving and tidy.",
        sections: [
          {
            heading: "Main duties",
            list_label: null,
            items: ["Sort new requests each morning."],
          },
        ],
        effective_date: "1 September 2026",
        khaliduo_match_hint: { name_in_khaliduo: other, confidence: "likely" },
      },
      {
        handbook_ref: `E2E-${TAG}-3`,
        name_in_handbook: "Nadia Invented",
        job_title: `Office Assistant ${TAG}`,
        department: "Office",
        role_purpose: "Look after the front desk and the post.",
        sections: [
          {
            heading: "Main duties",
            list_label: null,
            items: ["Open and sort the post."],
          },
        ],
        khaliduo_match_hint: { name_in_khaliduo: null, confidence: "none" },
      },
    ],
  };
}

function shotsDir(testInfo: TestInfo) {
  const dir = process.env.KHALIDUO_SHOTS_DIR || testInfo.outputPath("shots");
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

async function shot(page: Page, testInfo: TestInfo, name: string) {
  await page.waitForTimeout(400); // let toasts and the language switch settle
  // A tall viewport rather than fullPage: the portal paints its sections only
  // inside the viewport, so a stitched full-page capture leaves them blank.
  const height = await page.evaluate(() =>
    Math.max(document.documentElement.scrollHeight, document.body.scrollHeight),
  );
  await page.setViewportSize({
    width: 1280,
    height: Math.min(Math.max(height, 900), 4000),
  });
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(shotsDir(testInfo), name) });
  await page.setViewportSize({ width: 1280, height: 900 });
}

async function portalPage(browser: Browser) {
  const context = await browser.newContext({
    viewport: { width: 1280, height: 900 },
  });
  const page = await context.newPage();
  const token = await employeeLogin("day");
  await page.addInitScript((value) => {
    sessionStorage.setItem("khaliduo.employee.auth", value);
    if (!localStorage.getItem("khaliduo.profile.language"))
      localStorage.setItem("khaliduo.profile.language", "en");
  }, token);
  return { page, token, context };
}

async function openProfile(page: Page) {
  await page.goto("/employee?view=profile");
  await expect(
    page.getByRole("heading", { name: "My job description" }),
  ).toBeVisible({
    timeout: 30_000,
  });
}

async function dinaJd() {
  const hr = await asAdmin("hr");
  const list = await hr.get(
    `/job-descriptions?q=${encodeURIComponent(seed().employees.day.name)}`,
  );
  const row = list.rows.find(
    (entry: any) => entry.employee?.id === seed().employees.day.id,
  );
  expect(row?.id, "Dina Day's job description exists").toBeTruthy();
  return row;
}

test("import, send, change request, new version, approval and the PDF under Documents", async ({
  page,
  browser,
}, testInfo) => {
  test.setTimeout(300_000);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.addInitScript(() => {
    if (!localStorage.getItem("khaliduo.assessments.adminLanguage"))
      localStorage.setItem("khaliduo.assessments.adminLanguage", "en");
  });
  const watch = watchPage(page);
  await signInAs(page, "hr");

  // ---- HR imports the file -------------------------------------------------------
  await page.goto("/people/job-descriptions/import");
  await expect(
    page.getByRole("heading", { name: "Import job descriptions" }),
  ).toBeVisible({
    timeout: 30_000,
  });
  await page.locator("#jd-import-file").setInputFiles({
    name: "invented-handbook.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(handbook()), "utf-8"),
  });
  await page.getByRole("button", { name: "Check the file" }).click();
  await expect(
    page.getByText(
      "3 records: 2 matched, 0 with more than one person of that name, 1 without a match.",
    ),
  ).toBeVisible();
  await expect(
    page.getByText(
      "Confirming creates 2 drafts, keeps 1 unassigned and skips 0. No one is notified.",
    ),
  ).toBeVisible();
  await page.getByRole("button", { name: "Create drafts" }).click();
  await expect(page.getByText("Import finished")).toBeVisible();
  await expect(page.getByText("2 drafts created")).toBeVisible();
  await expect(
    page.getByText("1 kept unassigned (attach them later from the list)"),
  ).toBeVisible();

  // ---- HR sends every draft (the Unassigned one is left out, and said so) --------
  await page.goto("/people/job-descriptions");
  const dinaRow = page
    .getByRole("row")
    .filter({ hasText: seed().employees.day.name });
  await expect(dinaRow).toContainText("Draft");
  await expect(dinaRow).toContainText(DINA_TITLE);
  await expect(dinaRow).toContainText(seed().teams.a.name);
  await expect(
    page.getByRole("row").filter({ hasText: "Nadia Invented" }),
  ).toContainText("Unassigned");
  // An employee with none can get one written from the list.
  await expect(
    page.getByRole("button", {
      name: `Create job description: ${seed().employees.late.name}`,
    }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Send all drafts" }).click();
  const dialog = page.getByRole("alertdialog");
  await expect(dialog).toContainText(
    "2 people will be notified and asked to approve their job description.",
  );
  await expect(dialog).toContainText("1 draft is not included:");
  await expect(dialog).toContainText("1 not attached to an employee");
  await dialog.getByRole("button", { name: "Send to 2 people" }).click();
  await expect(page.getByText("Sent to 2 people.")).toBeVisible();
  await expect(dinaRow).toContainText("Waiting for employee");
  await watch.assertClean();

  // ---- Dina reads it in her Profile and asks for a change ------------------------
  const portal = await portalPage(browser);
  const portalWatch = watchPage(portal.page);
  await openProfile(portal.page);
  await expect(
    portal.page.getByText(
      "HR sent you a job description to read. Approve it, or ask for changes.",
    ),
  ).toBeVisible();
  await expect(
    portal.page.getByText("Prepare the monthly activity summary.").first(),
  ).toBeVisible();
  await portal.page
    .getByRole("button", { name: "Request changes" })
    .first()
    .click();
  const ask = portal.page.getByRole("dialog");
  await ask.getByLabel("Your comment").fill(COMMENT);
  await ask.getByRole("button", { name: "Send to HR" }).click();
  await expect(portal.page.getByText("Sent to HR.")).toBeVisible();
  await expect(portal.page.getByText(/You asked for changes on/)).toBeVisible();
  await expect(portal.page.getByText(COMMENT)).toBeVisible();

  // ---- HR edits it as a new version, writes "What changed" and sends it again ----
  const row = await dinaJd();
  expect(row.state).toBe("changes_requested");
  await page.goto(`/people/job-descriptions/${row.id}`);
  await expect(
    page.getByRole("heading", { name: seed().employees.day.name }),
  ).toBeVisible();
  await expect(page.locator(".jd-requests")).toContainText(COMMENT);
  await expect(page.locator(".jd-timeline")).toContainText("Changes requested");
  await page.getByRole("button", { name: "Edit as new version" }).click();
  await expect(page.getByText("New draft created.")).toBeVisible();
  await page.locator("#jd-what-changed").fill(WHAT_CHANGED);
  await page
    .locator("#jd-purpose")
    .fill(
      "Turn the team's activity numbers into short, clear monthly notes and a weekly reporting summary.",
    );
  await page.getByRole("button", { name: "Send to employee" }).click();
  const send = page.getByRole("alertdialog");
  await expect(send).toContainText(
    `Send version 2 to ${seed().employees.day.name}?`,
  );
  await send.getByRole("button", { name: "Send", exact: true }).click();
  await expect(
    page.getByText(`Sent to ${seed().employees.day.name}.`),
  ).toBeVisible();
  await watch.assertClean();

  // ---- Dina approves with one confirmation; the PDF is under Documents ---------
  await openProfile(portal.page);
  await expect(
    portal.page.getByText(
      "HR sent you version 2 of your job description. Read what changed, then approve it or ask for changes.",
    ),
  ).toBeVisible();
  await expect(portal.page.getByText(WHAT_CHANGED)).toBeVisible();
  await portal.page.getByRole("button", { name: "Approve" }).first().click();
  const confirm = portal.page.getByRole("alertdialog");
  await expect(confirm).toContainText("You are approving this job description");
  await confirm.getByRole("button", { name: "Approve" }).click();
  await expect(portal.page.getByText("Approved. Thank you.")).toBeVisible();
  await expect(portal.page.getByText("In force")).toBeVisible();

  const documents = portal.page.locator(
    "section[aria-labelledby='pf-documents']",
  );
  await expect(documents).toContainText(DINA_TITLE);
  await expect(documents).toContainText("Version 2");
  const button = documents.getByRole("button", {
    name: "Download Job description (PDF)",
  });
  await expect(button).toBeVisible();
  await expect(button).toHaveAttribute(
    "data-download-path",
    /^\/employee-portal\/job-description\/versions\/[0-9a-f-]+\/pdf$/,
  );
  const [response, download] = await Promise.all([
    portal.page.waitForResponse(
      (r) =>
        /\/employee-portal\/job-description\/versions\/[0-9a-f-]+\/pdf$/.test(
          r.url(),
        ),
      { timeout: 60_000 },
    ),
    portal.page.waitForEvent("download", { timeout: 60_000 }),
    button.click(),
  ]);
  expect(response.status()).toBe(200);
  expect(response.headers()["content-type"]).toContain("application/pdf");
  // The saved file is the PDF itself (the response body is read by the page).
  const saved = await download.path();
  expect(fs.readFileSync(saved).subarray(0, 5).toString("latin1")).toBe(
    "%PDF-",
  );
  expect(download.suggestedFilename()).toMatch(/\.pdf$/);
  await portalWatch.assertClean();

  // The server agrees: version 2 in force, nothing pending, title updated.
  const after = await dinaJd();
  expect(after.state).toBe("approved");
  expect(after.in_force_version).toBe(2);
  const hr = await asAdmin("hr");
  const profile = await hr.get(`/employees/${seed().employees.day.id}/profile`);
  expect(profile.job_description.pending).toBeNull();
  expect(profile.identity.job_title).toBe(DINA_TITLE);
  expect(profile.documents[0].download_path).toMatch(
    /^\/job-descriptions\/versions\/.+\/pdf$/,
  );

  // ---- Screenshots: portal Profile and HR's Job descriptions, English and Arabic --
  await openProfile(portal.page);
  await shot(portal.page, testInfo, "portal-profile-en.png");
  await portal.page.locator(".pf-lang button[lang='ar']").click();
  await expect(portal.page.locator(".pf[dir='rtl']").first()).toBeVisible();
  await shot(portal.page, testInfo, "portal-profile-ar.png");
  await portal.page.locator(".pf-lang button[lang='en']").click();
  await portal.context.close();

  await page.goto("/people/job-descriptions");
  await expect(dinaRow).toContainText("Approved");
  await shot(page, testInfo, "hr-job-descriptions-en.png");
  await page.locator(".asm-lang button[lang='ar']").click();
  await expect(
    page.getByRole("heading", { name: "الأوصاف الوظيفية" }),
  ).toBeVisible();
  await shot(page, testInfo, "hr-job-descriptions-ar.png");
  await page.goto(`/people/job-descriptions/${after.id}`);
  await expect(page.locator(".jd-timeline")).toBeVisible();
  await shot(page, testInfo, "hr-job-description-detail-ar.png");
  await page.locator(".asm-lang button[lang='en']").click();
  await shot(page, testInfo, "hr-job-description-detail-en.png");
  await watch.assertClean();
});

test("a team leader has no Job descriptions entry and the API refuses him", async ({
  page,
}) => {
  const row = await dinaJd();
  const lead = await asAdmin("lead");
  expect(await lead.status("GET", "/job-descriptions")).toBe(404);
  expect(await lead.status("GET", `/job-descriptions/${row.id}`)).toBe(404);
  expect(
    await lead.status(
      "GET",
      `/job-descriptions/versions/${row.in_force_version_id}/pdf`,
    ),
  ).toBe(404);
  await signInAs(page, "lead");
  await page.goto("/people/job-descriptions");
  await expect(
    page.getByText("Only HR and general admins can open job descriptions."),
  ).toBeVisible({ timeout: 30_000 });
  await expect(
    page.getByRole("link", { name: "Job descriptions", exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("row").filter({ hasText: seed().employees.day.name }),
  ).toHaveCount(0);
});
