// Spec 019 assessments Overview: a browser check against the local e2e stack
// (local database). Every person, test and answer is synthetic.
//
// Setup: HR publishes two small exams. Eight candidates in team A take the
// first one with 0, 1 or 2 right answers (scores 0, 5 and 10), and three
// seeded employees take the second one. The test then opens the Overview in
// English and Arabic at 1280 px and 768 px and saves screenshots to the test's
// output folder, and records how long the first numbers take to appear.
import { test, expect, type Page } from "@playwright/test";
import crypto from "node:crypto";
import fs from "node:fs";
import { asAdmin, employeeLogin, fakeClientIp, request, seed, type AdminApi, type EmployeeKey } from "../fixtures/api.ts";
import { signInAs } from "../fixtures/web.ts";

test.describe.configure({ mode: "serial" });

const KEYS: Record<string, string> = { Q1: "B", Q2: "D" };
const WRONG: Record<string, string> = { Q1: "A", Q2: "A" };
const HALF: Record<string, string> = { Q1: "B", Q2: "A" };
const CANDIDATES = 8;

const choice = (identity: string) => ({
  original_id: identity,
  prompt: `Synthetic overview question ${identity}`,
  kind: "single_choice",
  section: "Logic",
  choices: ["A", "B", "C", "D"].map((id) => ({ id, text: `Option ${id}` })),
});

async function publishExam(hr: AdminApi, code: string, title: string) {
  let exam = await hr.post("/assessments/bank", { code, title, track: "exam", assessment_kind: "exam" });
  exam = await hr.patch(`/assessments/bank/${exam.instrument_id}`, {
    expected_revision: exam.revision,
    time_limit_minutes: 20,
  });
  exam = await hr.put(`/assessments/bank/${exam.instrument_id}/draft`, {
    expected_revision: exam.current_version ? exam.current_version.revision : 0,
    instructions: "Answer every question.",
    passages: [],
    items: [choice("Q1"), choice("Q2")],
  });
  const version = exam.current_version;
  await hr.put(`/assessments/bank/${exam.instrument_id}/versions/${version.id}/keys`, {
    expected_revision: version.revision,
    answer_keys: Object.entries(KEYS).map(([item_id, answer]) => ({ item_id, answer, rationale: "" })),
  });
  exam = await hr.get(`/assessments/bank/${exam.instrument_id}`);
  return hr.post(`/assessments/bank/${exam.instrument_id}/publish`, {
    expected_revision: exam.current_version.revision,
  });
}

async function take(
  signIn: { email: string; password: string } | { portal: string; code: string },
  answers: Record<string, string>,
) {
  const ip = { "x-forwarded-for": fakeClientIp() };
  let token: string;
  if ("portal" in signIn) {
    ({ session_token: token } = await request("POST", "/exam-station/sign-in/portal", {
      token: signIn.portal,
      headers: ip,
    }));
    await request("POST", "/exam-station/redeem", { token, body: { code: signIn.code }, headers: ip });
  } else {
    ({ session_token: token } = await request("POST", "/exam-station/sign-in", { body: signIn, headers: ip }));
  }
  const call = (method: string, path: string, body?: unknown) =>
    request(method, `/exam-station${path}`, { token, body, headers: ip });
  const listed = await call("GET", "/exams");
  const intro = await call("POST", `/exams/${listed.exams[0].request_id}/open`);
  // Spec 021: new exam tests submit after 3 exits; the tick comes with Start.
  const started = await call("POST", "/attempt/start", {
    language: "en",
    expected_revision: intro.revision,
    exit_rule_acknowledged: true,
  });
  const saved = await call("PUT", "/attempt/answers", { answers, flags: [], expected_revision: started.revision });
  await call("POST", "/attempt/submit", { answers, flags: [], expected_revision: saved.revision });
}

const EMPLOYEES: EmployeeKey[] = ["day", "late", "other"];
let prepared: Promise<{ total: number }> | null = null;

function prepare() {
  prepared ??= (async () => {
    const hr = await asAdmin("hr");
    const tag = crypto.randomBytes(2).toString("hex").toUpperCase();
    const first = await publishExam(hr, `OVA${tag}`, `Synthetic reasoning ${tag}`);
    const second = await publishExam(hr, `OVB${tag}`, `Synthetic logic ${tag}`);
    for (let n = 0; n < CANDIDATES; n += 1) {
      const email = `overview-${tag.toLowerCase()}-${n}@example.test`;
      const created = await hr.post("/assessments/candidates", {
        name: `Synthetic Overview ${tag} ${String(n).padStart(2, "0")}`,
        email,
        phone: "+20 100 000 0000",
        position: "Synthetic analyst",
        applied_team_id: seed().teams.a.id,
        interview_date: "2026-12-20",
        instrument_ids: [first.instrument_id],
        request_key: `overview-${tag}-${n}`,
      });
      await take({ email, password: created.temporary_password }, [WRONG, HALF, KEYS][n % 3]);
    }
    for (const key of EMPLOYEES) {
      const person = seed().employees[key];
      await hr.post("/assessments/exam-assignments", {
        instrument_id: second.instrument_id,
        employee_ids: [person.id],
        request_key: `overview-${tag}-${key}`,
      });
      const { code } = await hr.post(`/assessments/employees/${person.id}/exam-code`);
      await take({ portal: await employeeLogin(key), code }, key === "other" ? HALF : KEYS);
    }
    const total = CANDIDATES + EMPLOYEES.length;
    // Fully keyed exams release on their own; the stats endpoint caches for 60 s,
    // so wait on the fresh results list instead.
    await expect
      .poll(
        async () =>
          (
            await hr.post("/assessments/admin/exports/preview", {
              source: "results",
              people: null,
              filters: {},
            })
          ).attempt_count,
        { timeout: 60_000 },
      )
      .toBeGreaterThanOrEqual(total);
    return { total };
  })();
  return prepared;
}

async function openOverview(page: Page) {
  const started = Date.now();
  await page.goto("/assessments");
  const tiles = page.getByRole("link", { name: /Exams taken|الامتحانات المؤداة|اختبارات/ }).first();
  await expect(page.getByText("Exams taken", { exact: true }).first()).toBeVisible({ timeout: 15_000 });
  const firstContent = Date.now() - started;
  // Charts are lazy: wait for them so the screenshot is complete.
  await expect(page.locator(".recharts-surface").first()).toBeVisible({ timeout: 15_000 });
  return { firstContent, chartsReady: Date.now() - started, tiles };
}

test("HR overview: numbers, needs action, charts and table views, English and Arabic", async ({ page }, testInfo) => {
  test.setTimeout(240_000);
  await prepare();
  await signInAs(page, "hr");
  await page.setViewportSize({ width: 1280, height: 900 });
  // Warm-up load (first visit compiles Vite modules), then the measured one.
  await openOverview(page);
  const timing = await openOverview(page);

  await expect(page.getByRole("heading", { name: "Needs action" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Latest released results" })).toBeVisible();
  await expect(page.getByText("Go to", { exact: true })).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath("overview-en-1280.png"), fullPage: true });

  // A chart's table view shows the same numbers as a table.
  const toggle = page.getByRole("button", { name: "Table", exact: true }).first();
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("table").first()).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("overview-en-table.png"), fullPage: true });
  await page.getByRole("button", { name: "Chart", exact: true }).first().click();

  // Filters live in the URL.
  await page.goto("/assessments?type=candidate");
  await expect(page.getByText("Exams taken", { exact: true }).first()).toBeVisible();
  expect(page.url()).toContain("type=candidate");

  // Interaction: the Chart/Table toggle answers within one frame budget.
  await page.goto("/assessments");
  await expect(page.locator(".recharts-surface").first()).toBeVisible({ timeout: 15_000 });
  const interaction = await page.evaluate(async () => {
    const button = [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Table");
    const start = performance.now();
    button?.click();
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    return performance.now() - start;
  });

  // Arabic: the whole page is right to left, numbers stay Latin digits.
  await page.getByRole("button", { name: "Arabic", exact: true }).click();
  await expect(page.locator('[dir="rtl"][lang="ar"]').first()).toBeVisible();
  await page.getByRole("button", { name: /^(Chart|مخطط|الرسم)/ }).first().click().catch(() => undefined);
  await page.screenshot({ path: testInfo.outputPath("overview-ar-1280.png"), fullPage: true });
  await page.setViewportSize({ width: 768, height: 1000 });
  await page.screenshot({ path: testInfo.outputPath("overview-ar-768.png"), fullPage: true });
  const overflowAr = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  await page.getByRole("button", { name: "الإنجليزية", exact: true }).click();
  await expect(page.locator('[dir="rtl"][lang="ar"]')).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath("overview-en-768.png"), fullPage: true });
  const overflowEn = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

  const measured = { ...timing, tiles: undefined, interactionMs: Math.round(interaction), overflowAr, overflowEn };
  fs.writeFileSync(testInfo.outputPath("timing.json"), JSON.stringify(measured, null, 2));
  console.log("overview timing", JSON.stringify(measured));
  expect(overflowAr).toBeLessThanOrEqual(0);
  expect(overflowEn).toBeLessThanOrEqual(0);
});

test("Old URLs keep working and groups redirect", async ({ page }) => {
  await signInAs(page, "hr");
  await page.goto("/assessments/exams");
  await expect(page).toHaveURL(/\/assessments\/requests/);
  await page.goto("/assessments/tests");
  await expect(page).toHaveURL(/\/assessments\/bank/);
  await page.goto("/assessments/results?view=grid");
  await expect(page).toHaveURL(/\/assessments\/results\/grid/);
  for (const path of ["/assessments/sessions", "/assessments/marking", "/assessments/insights", "/assessments/settings"]) {
    await page.goto(path);
    await expect(page.getByRole("navigation", { name: "Assessments" }).first()).toBeVisible();
  }
});

test("A team leader sees his groups only and no candidate numbers", async ({ page }, testInfo) => {
  await prepare();
  await signInAs(page, "lead");
  await page.goto("/assessments");
  await expect(page.getByText("Exams taken", { exact: true }).first()).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole("link", { name: "Candidates", exact: true })).toHaveCount(0);
  await expect(page.getByText("Candidates in progress", { exact: true })).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath("overview-leader.png"), fullPage: true });
  const lead = await asAdmin("lead");
  expect(await lead.status("GET", "/assessments/overview/stats?person_type=candidate")).toBe(403);
});

test("Journey: overview tile → filtered results → person panel → export the ticked rows", async ({ page }, testInfo) => {
  test.setTimeout(240_000);
  await prepare();
  await signInAs(page, "hr");
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/assessments?range=90d");
  await expect(page.getByText("Exams taken", { exact: true }).first()).toBeVisible({ timeout: 15_000 });
  // The pass-rate tile links to the results it counts.
  await page.getByRole("link", { name: /Pass rate/ }).first().click();
  await expect(page).toHaveURL(/\/assessments\/results\?.*outcome=pass/);
  await expect(page.getByRole("link", { name: "All results", exact: true })).toHaveAttribute("aria-current", "page");
  const person = seed().employees.day.name;
  const open = page.getByRole("button", { name: `Open ${person}'s results` }).first();
  await expect(open).toBeVisible({ timeout: 15_000 });
  // Every listed row passed (the tile's filter is applied to the list).
  await expect(page.getByText("Not yet", { exact: true })).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath("results-en-1280.png"), fullPage: true });

  await open.click();
  const panel = page.getByRole("dialog");
  await expect(panel.getByRole("heading", { name: person })).toBeVisible();
  await expect(panel.getByText("Scores across tests")).toBeVisible();
  await expect(page).toHaveURL(/person=/);
  await page.waitForTimeout(800); // let the slide-over finish opening
  await page.screenshot({ path: testInfo.outputPath("results-panel-en.png") });
  await page.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);
  await expect(open).toBeFocused();

  // Tick two rows and export them: the dialog counts exactly those people.
  for (const key of ["day", "late"] as const) {
    await page.getByRole("checkbox", { name: `Select ${seed().employees[key].name}`, exact: true }).first().check();
  }
  await page.getByRole("button", { name: "Export 2 selected" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("radio", { name: /^Excel/ }).check();
  await dialog.getByRole("radio", { name: /^Ticked rows/ }).check();
  await expect(dialog.getByText(/^2 people, \d+ attempts?/).first()).toBeVisible();
  const [download] = await Promise.all([
    page.waitForEvent("download", { timeout: 120_000 }),
    dialog.getByRole("button", { name: "Export", exact: true }).click(),
  ]);
  expect(await download.failure()).toBeNull();
  expect(download.suggestedFilename()).toMatch(/\.xlsx$/);

  // Arabic Results and Candidates pages, and the 768 px layout.
  await page.keyboard.press("Escape").catch(() => undefined);
  await page.goto("/assessments/results");
  await page.getByRole("button", { name: "Arabic", exact: true }).click();
  await expect(page.locator('[dir="rtl"][lang="ar"]').first()).toBeVisible();
  await expect(page.getByRole("button", { name: `Open ${person}'s results` })).toHaveCount(0);
  await page.waitForTimeout(500);
  await page.screenshot({ path: testInfo.outputPath("results-ar-1280.png"), fullPage: true });
  await page.goto("/assessments/candidates");
  await page.waitForTimeout(1500);
  await page.screenshot({ path: testInfo.outputPath("candidates-ar-1280.png"), fullPage: true });
  await page.setViewportSize({ width: 768, height: 1000 });
  await page.goto("/assessments/results");
  await page.waitForTimeout(1500);
  await page.screenshot({ path: testInfo.outputPath("results-ar-768.png"), fullPage: true });
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  await page.getByRole("button", { name: "الإنجليزية", exact: true }).click();
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/assessments/candidates");
  await page.waitForTimeout(1500);
  await page.screenshot({ path: testInfo.outputPath("candidates-en-1280.png"), fullPage: true });
  expect(overflow).toBeLessThanOrEqual(0);
});

test("A held result shows a visible Release button in its row; released rows show none", async ({ page }, testInfo) => {
  test.setTimeout(240_000);
  await prepare();
  const hr = await asAdmin("hr");
  const tag = crypto.randomBytes(2).toString("hex").toUpperCase();
  const code = `OVH${tag}`;
  const exam = await publishExam(hr, code, `Synthetic held ${tag}`);
  const fresh = await hr.get(`/assessments/bank/${exam.instrument_id}`);
  await hr.patch(`/assessments/bank/tests/${exam.instrument_id}/limits`, {
    expected_revision: fresh.revision,
    result_release: "hr_review",
  });
  const person = seed().employees.day;
  await hr.post("/assessments/exam-assignments", {
    instrument_id: exam.instrument_id,
    employee_ids: [person.id],
    request_key: `overview-held-${tag}`,
  });
  const { code: examCode } = await hr.post(`/assessments/employees/${person.id}/exam-code`);
  await take({ portal: await employeeLogin("day"), code: examCode }, KEYS);
  await expect
    .poll(
      async () =>
        ((await hr.get(`/assessments/results?state=held_for_review&search=${encodeURIComponent(person.name)}`)) as {
          exam: { code: string };
        }[]).some((row) => row.exam.code === code),
      { timeout: 30_000 },
    )
    .toBe(true);

  await signInAs(page, "hr");
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/assessments/results?state=held_for_review");
  const release = page.getByRole("button", { name: `Release result for ${person.name} ${code}`, exact: true });
  await expect(release).toBeVisible({ timeout: 15_000 });
  // At 1280 px (narrow table) the button shows the short word, never cut; its
  // accessible name stays "Release result for …". Wider screens show "Release result".
  expect(await release.evaluate((el) => (el as HTMLElement).innerText.trim())).toBe("Release");
  expect(await release.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  // One line per row at 1280 px, with the button in it.
  const row = page.locator("tr", { has: release });
  expect((await row.boundingBox())!.height).toBeLessThanOrEqual(56);
  // With the wider Release button the table still fits its box at 1280 px.
  const fits = await page
    .locator("table.asm-dt")
    .evaluate((t) => t.getBoundingClientRect().width <= t.parentElement!.getBoundingClientRect().width + 1);
  expect(fits).toBe(true);
  await page.screenshot({ path: testInfo.outputPath("results-held-en-1280.png"), fullPage: false });
  await page.setViewportSize({ width: 1600, height: 900 });
  await expect.poll(() => release.evaluate((el) => (el as HTMLElement).innerText.trim())).toBe("Release result");
  await page.setViewportSize({ width: 1280, height: 900 });
  // Delete stays in the ⋯ menu, not in the row.
  await expect(row.getByRole("button", { name: /^Delete/ })).toHaveCount(0);

  await release.click();
  await expect(release).toHaveCount(0, { timeout: 15_000 });
  await expect
    .poll(
      async () =>
        ((await hr.get(`/assessments/results?state=released&search=${encodeURIComponent(person.name)}`)) as {
          exam: { code: string };
        }[]).some((entry) => entry.exam.code === code),
      { timeout: 15_000 },
    )
    .toBe(true);

  // Released rows carry no Release button.
  await page.goto("/assessments/results?state=released");
  await expect(page.getByRole("link", { name: /^Answers of / }).first()).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole("button", { name: /^Release result for / })).toHaveCount(0);
});

test("Leader results: his team only, no selection, no export, candidates refused", async ({ page }, testInfo) => {
  await prepare();
  await signInAs(page, "lead");
  await page.goto("/assessments/results");
  await expect(page.getByRole("button", { name: /^Open .+'s results$/ }).first()).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole("checkbox", { name: /^Select / })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Export/ })).toHaveCount(0);
  await expect(page.getByText("Candidate", { exact: true })).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath("results-leader.png"), fullPage: true });
  const lead = await asAdmin("lead");
  expect(await lead.status("GET", "/assessments/results?person_type=candidate")).toBe(403);
});
