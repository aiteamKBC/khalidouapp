// Spec 020 part 4: the Assessments Employees list, a browser check against the
// local e2e stack (local database). Every person, test and answer is synthetic.
//
// Setup (once): HR publishes two small exams. Dina Day and Lamia Late (team
// Alpha) take the first one over the exam-station API; the second one is left
// for the bulk "Assign exams" step. Omar Other is in team Beta, so a team
// Alpha leader never sees him. Screenshots go to the test's output folder.
import { test, expect, type Page } from "@playwright/test";
import crypto from "node:crypto";
import {
  asAdmin,
  companyToday,
  employeeLogin,
  fakeClientIp,
  request,
  seed,
  type AdminApi,
  type EmployeeKey,
} from "../fixtures/api.ts";
import { signInAs } from "../fixtures/web.ts";

test.describe.configure({ mode: "serial" });

const KEYS: Record<string, string> = { Q1: "B", Q2: "D" };
// A day long before any exam: everyone in scope is "never assessed" there.
const QUIET_DAY = "2020-01-06";

const choice = (identity: string) => ({
  original_id: identity,
  prompt: `Synthetic employees-list question ${identity}`,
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

async function take(portal: string, code: string, answers: Record<string, string>) {
  const ip = { "x-forwarded-for": fakeClientIp() };
  const { session_token: token } = await request("POST", "/exam-station/sign-in/portal", {
    token: portal,
    headers: ip,
  });
  await request("POST", "/exam-station/redeem", { token, body: { code }, headers: ip });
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

type Row = {
  employee_id: string;
  name: string;
  exams_done: number;
  passed: number;
  average_score: number | null;
  waiting: number;
};

/** Every row of the Employees list for these params (pages of 100). */
async function allRows(api: AdminApi, params: Record<string, string>) {
  const rows: Row[] = [];
  for (let page = 1; page < 50; page += 1) {
    const query = new URLSearchParams({ ...params, page: String(page), page_size: "100" });
    const chunk = await api.get<Row[]>(`/assessments/employees?${query}`);
    rows.push(...chunk);
    if (chunk.length < 100) break;
  }
  return rows;
}

const TAKERS: EmployeeKey[] = ["day", "late"];
let prepared: Promise<{ second: { instrument_id: string; title: string; code: string } }> | null = null;

function prepare() {
  prepared ??= (async () => {
    const hr = await asAdmin("hr");
    const tag = crypto.randomBytes(2).toString("hex").toUpperCase();
    const first = await publishExam(hr, `EMA${tag}`, `Synthetic staff check ${tag}`);
    const second = await publishExam(hr, `EMB${tag}`, `Synthetic staff follow-up ${tag}`);
    for (const key of TAKERS) {
      const person = seed().employees[key];
      await hr.post("/assessments/exam-assignments", {
        instrument_id: first.instrument_id,
        employee_ids: [person.id],
        request_key: `employees-${tag}-${key}`,
      });
      const { code } = await hr.post(`/assessments/employees/${person.id}/exam-code`);
      await take(await employeeLogin(key), code, KEYS);
    }
    // Fully keyed exams release on their own; wait until the list counts them today.
    const today = companyToday();
    await expect
      .poll(
        async () => {
          const rows = await allRows(hr, { date_from: today, date_to: today, search: seed().employees.day.name });
          return rows.find((row) => row.employee_id === seed().employees.day.id)?.exams_done ?? 0;
        },
        { timeout: 60_000 },
      )
      .toBeGreaterThanOrEqual(1);
    return { second: { instrument_id: second.instrument_id, title: second.title, code: second.code } };
  })();
  return prepared;
}

const openButton = (page: Page, name: string) => page.getByRole("button", { name: `Open ${name}'s results` });

test("HR sees every current employee, a never-assessed one with dashes", async ({ page }, testInfo) => {
  test.setTimeout(240_000);
  await prepare();
  const hr = await asAdmin("hr");
  await signInAs(page, "hr");
  await page.setViewportSize({ width: 1280, height: 900 });

  await page.goto("/assessments/employees");
  await expect(page.getByRole("link", { name: "Employees", exact: true }).first()).toBeVisible({ timeout: 15_000 });
  const everyone = await allRows(hr, {});
  await expect(page.getByRole("status").filter({ hasText: `${everyone.length} employee` }).first()).toBeVisible({
    timeout: 15_000,
  });
  for (const key of ["day", "late", "other"] as const) {
    await page.getByLabel("Search by name").fill(seed().employees[key].name);
    await expect(openButton(page, seed().employees[key].name)).toBeVisible({ timeout: 15_000 });
  }
  await page.getByRole("button", { name: "Reset filters" }).first().click();

  // Dina took an exam today: "1 of 1" (or more), a last exam date, a score.
  const today = companyToday();
  await page.goto(`/assessments/employees?from=${today}&to=${today}&q=${encodeURIComponent(seed().employees.day.name)}`);
  const dina = page.getByRole("row").filter({ has: openButton(page, seed().employees.day.name) });
  await expect(dina.getByText(/exams done$/)).toBeVisible({ timeout: 15_000 });
  await expect(dina.getByText(today.split("-").reverse().join("/"))).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("employees-en-1280.png"), fullPage: true });

  // A quiet day: nobody was assessed, every row says so with dashes.
  await page.goto(`/assessments/employees?status=never&from=${QUIET_DAY}&to=${QUIET_DAY}`);
  await expect(page.getByLabel("Exams", { exact: true })).toBeVisible();
  const never = await allRows(hr, { status: "never", date_from: QUIET_DAY, date_to: QUIET_DAY });
  expect(never.length).toBe(everyone.length);
  expect(never.every((row) => row.exams_done === 0 && row.average_score === null)).toBe(true);
  const quiet = page.getByRole("row").filter({ has: openButton(page, never[0].name) });
  await expect(quiet).toBeVisible({ timeout: 15_000 });
  await expect(quiet.getByText("No average", { exact: true })).toBeAttached();
  await expect(quiet.getByText("Never assessed", { exact: true }).first()).toBeAttached();

  // The person panel is the Results one, with "Open profile".
  await openButton(page, never[0].name).click();
  const panel = page.getByRole("dialog");
  await expect(panel.getByRole("heading", { name: never[0].name })).toBeVisible();
  await expect(panel.getByRole("link", { name: "Open profile" })).toHaveAttribute(
    "href",
    new RegExp(`/employees/${never[0].employee_id}\\?tab=assessments`),
  );
  await page.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);

  // Arabic, right to left, no sideways scroll at 768 px.
  await page.getByRole("button", { name: "Arabic", exact: true }).click();
  await expect(page.locator('[dir="rtl"][lang="ar"]').first()).toBeVisible();
  await page.setViewportSize({ width: 768, height: 1000 });
  await page.screenshot({ path: testInfo.outputPath("employees-ar-768.png"), fullPage: true });
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  await page.getByRole("button", { name: "الإنجليزية", exact: true }).click();
  expect(overflow).toBeLessThanOrEqual(0);
});

test("A team leader sees only his team's members", async ({ page }, testInfo) => {
  await prepare();
  const lead = await asAdmin("lead");
  const rows = await allRows(lead, {});
  const ids = new Set(rows.map((row) => row.employee_id));
  expect(ids.has(seed().employees.day.id)).toBe(true);
  expect(ids.has(seed().employees.other.id)).toBe(false);
  expect(await lead.status("GET", `/assessments/employees?team_id=${seed().teams.b.id}`)).toBe(404);

  await signInAs(page, "lead");
  await page.goto("/assessments/employees");
  await expect(openButton(page, seed().employees.day.name)).toBeVisible({ timeout: 15_000 });
  await expect(openButton(page, seed().employees.other.name)).toHaveCount(0);
  // Leaders never export.
  await expect(page.getByRole("button", { name: "Export", exact: true })).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath("employees-leader.png"), fullPage: true });
});

test("Counts match the Overview, and its line links to the people not assessed", async ({ page }) => {
  test.setTimeout(180_000);
  await prepare();
  const hr = await asAdmin("hr");
  const today = companyToday();
  const from = new Date(Date.parse(`${today}T00:00:00Z`) - 29 * 86_400_000).toISOString().slice(0, 10);
  const stats = await hr.get(`/assessments/overview/stats?date_from=${from}&date_to=${today}&person_type=employee`);
  const rows = await allRows(hr, { date_from: from, date_to: today });
  const done = rows.reduce((sum, row) => sum + row.exams_done, 0);
  const passed = rows.reduce((sum, row) => sum + row.passed, 0);
  // Archived people's older exams still count on the Overview tiles; the list
  // shows current staff only, so the list can only be lower or equal there.
  expect(done).toBeLessThanOrEqual(stats.tiles.exams_taken.value);
  if (done === stats.tiles.exams_taken.value && done > 0)
    expect(Math.round((passed * 1000) / done) / 10).toBe(stats.tiles.pass_rate.value);
  const assessed = rows.filter((row) => row.exams_done > 0).length;
  expect(stats.employees_assessed).toEqual({ assessed, total: rows.length });

  await signInAs(page, "hr");
  await page.goto(`/assessments?from=${from}&to=${today}`);
  await expect(page.getByText(`Employees assessed: ${assessed} of ${rows.length}`)).toBeVisible({ timeout: 15_000 });
  const missing = rows.length - assessed;
  if (missing > 0) {
    await page.getByRole("link", { name: new RegExp(`^See the ${missing} not assessed$|^See the 1 not assessed$`) }).click();
    await expect(page).toHaveURL(/\/assessments\/employees\?.*status=never/);
    await expect(page).toHaveURL(new RegExp(`from=${from}`));
    await expect(
      page.getByRole("status").filter({ hasText: missing === 1 ? "1 employee" : `${missing} employees` }).first(),
    ).toBeVisible({ timeout: 15_000 });
  }
});

test("Bulk assign and export from ticked rows", async ({ page }) => {
  test.setTimeout(240_000);
  const { second } = await prepare();
  await signInAs(page, "hr");
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/assessments/employees");
  for (const key of TAKERS) {
    const name = seed().employees[key].name;
    await page.getByLabel("Search by name").fill(name);
    await page.getByRole("checkbox", { name: `Select ${name}`, exact: true }).first().check();
  }
  await expect(page.getByText("2 selected", { exact: true })).toBeVisible();

  // Assign the second exam to both (spec 015 dialog, unchanged).
  await page.getByRole("button", { name: "Assign exams to 2" }).click();
  const assign = page.getByRole("dialog");
  await expect(assign.getByRole("heading", { name: "Assign tests to 2 people" })).toBeVisible();
  await assign.getByLabel("Search tests").fill(second.code);
  await assign.getByRole("checkbox", { name: new RegExp(second.title) }).first().check();
  await assign.getByRole("button", { name: "Review" }).click({ timeout: 30_000 });
  await assign.getByRole("button", { name: /^Assign 1 test to 2 people/ }).click();
  await expect(assign).toHaveCount(0, { timeout: 30_000 });
  const hr = await asAdmin("hr");
  // Dina now waits for the second exam.
  await expect
    .poll(async () => {
      const rows = await allRows(hr, { search: seed().employees.day.name, instrument_id: second.instrument_id });
      return rows.find((row) => row.employee_id === seed().employees.day.id)?.waiting ?? 0;
    })
    .toBeGreaterThanOrEqual(1);
  // Both take it now, so no unfinished exam is left on shared test employees
  // (another journey's code would otherwise open this exam too).
  for (const key of TAKERS) {
    const { code } = await hr.post(`/assessments/employees/${seed().employees[key].id}/exam-code`);
    await take(await employeeLogin(key), code, KEYS);
  }

  // Export the same two people: the dialog counts exactly those.
  for (const key of TAKERS) {
    const name = seed().employees[key].name;
    await page.getByLabel("Search by name").fill(name);
    await page.getByRole("checkbox", { name: `Select ${name}`, exact: true }).first().check();
  }
  await page.getByRole("button", { name: "Export 2 selected" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("heading", { name: "Export employees' results" })).toBeVisible();
  await dialog.getByRole("radio", { name: /^Excel/ }).check();
  await dialog.getByRole("radio", { name: /^Ticked rows/ }).check();
  await expect(dialog.getByText(/^2 people, \d+ attempts?/).first()).toBeVisible();
  const [download] = await Promise.all([
    page.waitForEvent("download", { timeout: 120_000 }),
    dialog.getByRole("button", { name: "Export", exact: true }).click(),
  ]);
  expect(await download.failure()).toBeNull();
  expect(download.suggestedFilename()).toMatch(/\.xlsx$/);
});
