// Spec 018 bulk exports: a browser click-through against the local e2e stack
// (local database, OpenAI stand-in). Every person, test and answer is synthetic.
//
// Setup (once): HR publishes a two-question exam and adds 28 candidates in
// team A who each take it over the exam-station API, so the Results page has
// more than 25 people. One candidate has an Arabic name and two have names
// that look like spreadsheet formulas. Screenshots of each step go to the
// test's output folder.
import { test, expect, type Download, type Page } from "@playwright/test";
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import { asAdmin, employeeLogin, fakeClientIp, request, seed, type AdminApi, type EmployeeKey } from "../fixtures/api.ts";
import { pdfPageTexts } from "../fixtures/pdf.ts";
import { signInAs } from "../fixtures/web.ts";
import { PYTHON } from "../lib/env.ts";

test.describe.configure({ mode: "serial" });

const KEYS: Record<string, string> = { Q1: "B", Q2: "D" };
const ARABIC = "سارة المصري";
const FORMULA = '=HYPERLINK("http://x","y")';
const PLUS = "+1 Synthetic";
const PEOPLE = 28;

const choice = (identity: string) => ({
  original_id: identity,
  prompt: `Synthetic export question ${identity}`,
  kind: "single_choice",
  section: "Logic",
  choices: ["A", "B", "C", "D"].map((id) => ({ id, text: `Option ${id}` })),
});

async function publishExam(hr: AdminApi, code: string) {
  let exam = await hr.post("/assessments/bank", {
    code,
    title: `Synthetic ${code}`,
    track: "exam",
    assessment_kind: "exam",
  });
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

/** Take the one exam over the exam-station API with an exam session token. */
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
    ({ session_token: token } = await request("POST", "/exam-station/sign-in", {
      body: signIn,
      headers: ip,
    }));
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
  const saved = await call("PUT", "/attempt/answers", {
    answers,
    flags: [],
    expected_revision: started.revision,
  });
  await call("POST", "/attempt/submit", { answers, flags: [], expected_revision: saved.revision });
}

const EMPLOYEES: EmployeeKey[] = ["day", "late", "other"];

type Prepared = { code: string; title: string; ids: string[]; names: string[] };
let prepared: Promise<Prepared> | null = null;

function prepare(): Promise<Prepared> {
  prepared ??= (async () => {
    const hr = await asAdmin("hr");
    const code = `EX${crypto.randomBytes(2).toString("hex").toUpperCase()}`;
    const exam = await publishExam(hr, code);
    const names = Array.from({ length: PEOPLE }, (_, n) =>
      n === 0 ? ARABIC : n === 1 ? FORMULA : n === 2 ? PLUS : `Synthetic Export ${code} ${String(n).padStart(2, "0")}`,
    );
    const ids: string[] = [];
    for (const [n, name] of names.entries()) {
      const email = `export-${code.toLowerCase()}-${n}@example.test`;
      const created = await hr.post("/assessments/candidates", {
        name,
        email,
        phone: "+20 100 000 0000",
        position: "Synthetic analyst",
        applied_team_id: seed().teams.a.id,
        interview_date: "2026-12-20",
        instrument_ids: [exam.instrument_id],
        request_key: `export-${code}-${n}`,
      });
      ids.push(created.candidate.id);
      await take({ email, password: created.temporary_password }, n % 2 ? KEYS : { Q1: "A", Q2: "A" });
    }
    // Three seeded employees take it too, so the Results table has rows to tick.
    for (const key of EMPLOYEES) {
      const person = seed().employees[key];
      await hr.post("/assessments/exam-assignments", {
        instrument_id: exam.instrument_id,
        employee_ids: [person.id],
        request_key: `export-${code}-${key}`,
      });
      const { code: examCode } = await hr.post(`/assessments/employees/${person.id}/exam-code`);
      await take({ portal: await employeeLogin(key), code: examCode }, KEYS);
    }
    // Wait until every result is released (fully keyed exams release on their own).
    await expect
      .poll(
        async () => {
          const preview = await hr.post("/assessments/admin/exports/preview", {
            source: "candidates",
            people: null,
            filters: { instrument_id: exam.instrument_id },
          });
          return preview.attempt_count;
        },
        { timeout: 60_000 },
      )
      .toBe(PEOPLE);
    return { code, title: exam.title, ids, names };
  })();
  return prepared;
}

async function openResults(page: Page) {
  await signInAs(page, "hr");
  // Spec 019: "All results" is its own page in the Results group (no inner tabs).
  await page.goto("/assessments/results");
  await expect(page.getByRole("button", { name: "Export", exact: true })).toBeVisible();
}

async function pickTest(page: Page, code: string, title: string) {
  // Spec 019: one searchable test dropdown (server search by title or code).
  await page.getByRole("combobox", { name: "Test", exact: true }).click();
  await page.getByRole("combobox", { name: "Search tests" }).fill(code);
  await page.getByRole("option", { name: `${title} ${code}`, exact: true }).click();
  await expect(page.getByRole("combobox", { name: "Test", exact: true })).toContainText(code);
}

async function exportFrom(
  page: Page,
  format: RegExp,
  who: "ticked" | "filters",
  shot: string,
  testInfo: { outputPath: (name: string) => string },
) {
  await page.getByRole("button", { name: /^Export( \d+ selected)?$/ }).first().click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await dialog.getByRole("radio", { name: format }).check();
  await dialog
    .getByRole("radio", { name: who === "ticked" ? /^Ticked rows/ : /^Everything matching|^All candidates/ })
    .check();
  await expect(dialog.getByText(/\d+ (people|person), \d+ attempts?/).first()).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath(`${shot}-dialog.png`) });
  const [download] = await Promise.all([
    page.waitForEvent("download", { timeout: 120_000 }) as Promise<Download>,
    dialog.getByRole("button", { name: "Export", exact: true }).click(),
  ]);
  expect(await download.failure()).toBeNull();
  const file = testInfo.outputPath(download.suggestedFilename().replace(/[^\w.-]+/g, "_"));
  await download.saveAs(file);
  await page.screenshot({ path: testInfo.outputPath(`${shot}-done.png`) });
  return { file, name: download.suggestedFilename(), dialog };
}

/** Read an xlsx with openpyxl (the backend's own library) and return all sheets as rows. */
function readXlsx(file: string): Record<string, unknown[][]> {
  const script =
    "import json,sys\nfrom openpyxl import load_workbook\n" +
    "b=load_workbook(sys.argv[1])\n" +
    "print(json.dumps({s.title:[[c.value for c in r] for r in s.iter_rows()] for s in b.worksheets},default=str,ensure_ascii=False))";
  const out = spawnSync(PYTHON, ["-I", "-X", "utf8", "-c", script, file], { encoding: "utf8" });
  expect(out.status, out.stderr).toBe(0);
  return JSON.parse(out.stdout);
}

async function tick(page: Page, names: string[]) {
  for (const name of names) await page.getByRole("checkbox", { name: `Select ${name}`, exact: true }).first().check();
}

/** Candidates page: find each by search, tick it (ticks are kept while searching). */
async function openCandidates(page: Page) {
  await signInAs(page, "hr");
  await page.goto("/assessments/candidates");
  await expect(page.getByRole("button", { name: "Export", exact: true })).toBeVisible();
}

async function tickCandidates(page: Page, names: string[]) {
  const search = page.getByLabel("Search candidates", { exact: true });
  for (const name of names) {
    await search.fill(name);
    await page.getByRole("checkbox", { name: `Select ${name}`, exact: true }).first().check();
  }
  await search.fill("");
}

const employeeNames = () => EMPLOYEES.map((key) => seed().employees[key].name);

test("Excel export of 3 ticked people: Arabic intact, formula-like names neutralised", async ({ page }, testInfo) => {
  await prepare();
  await openCandidates(page);
  await tickCandidates(page, [ARABIC, FORMULA, PLUS]);
  const { file, name } = await exportFrom(page, /^Excel/, "ticked", "xlsx", testInfo);
  expect(name).toMatch(/^Assessment results - \d{4}-\d{2}-\d{2}\.xlsx$/);
  const book = readXlsx(file);
  expect(Object.keys(book)).toEqual(["Summary", "Results", "Notes"]);
  const results = book.Results;
  const header = results[0] as string[];
  const nameCol = header.indexOf("Name");
  const names = results.slice(1).map((row) => String(row[nameCol]));
  expect(names).toHaveLength(3);
  expect(names).toContain(ARABIC);
  expect(names).toContain(`'${FORMULA}`);
  expect(names).toContain(`'${PLUS}`);
  expect(JSON.stringify(book)).not.toContain("Synthetic export question");
});

test("CSV export by filter: BOM, Arabic and formula-safe cells", async ({ page }, testInfo) => {
  const ready = await prepare();
  await openResults(page);
  await pickTest(page, ready.code, ready.title);
  await page.getByRole("combobox", { name: "People" }).click();
  await page.getByRole("option", { name: "Candidates", exact: true }).click();
  await page.getByRole("combobox", { name: "Outcome" }).click();
  await page.getByRole("option", { name: "Passed", exact: true }).click();
  const { file } = await exportFrom(page, /^CSV/, "filters", "csv", testInfo);
  const raw = fs.readFileSync(file);
  expect([...raw.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
  const text = raw.toString("utf8");
  // Passed only: the odd-numbered candidates (right answers); the Arabic name (0) failed.
  expect(text).toContain(`"'${FORMULA.replace(/"/g, '""')}"`);
  expect(text).not.toContain(ARABIC);
  expect(text).not.toMatch(/(^|,)=HYPERLINK/m);
});

test("CSV keeps Arabic when the Arabic candidate is in scope", async ({ page }, testInfo) => {
  await prepare();
  await openCandidates(page);
  await tickCandidates(page, [ARABIC]);
  const { file } = await exportFrom(page, /^CSV/, "ticked", "csv-ar", testInfo);
  expect(fs.readFileSync(file).toString("utf8")).toContain(ARABIC);
});

test("Comparison PDF of 5 ticked people", async ({ page }, testInfo) => {
  const ready = await prepare();
  await openCandidates(page);
  await tickCandidates(page, ready.names.slice(3, 8));
  const { file, name } = await exportFrom(page, /^Comparison PDF/, "ticked", "pdf", testInfo);
  expect(name).toMatch(/^Assessment comparison - .+\.pdf$/);
  const pages = pdfPageTexts(file);
  const text = pages.join("\n");
  expect(text).toContain("Assessment comparison");
  expect(text).toContain("Not generated");
  expect(text).not.toContain("Synthetic export question");
  expect(pages.length).toBeGreaterThanOrEqual(6); // cover + one page per person
});

test("Full reports ZIP of 2 ticked people, with the answer-key warning", async ({ page }, testInfo) => {
  await prepare();
  await openResults(page);
  await tick(page, employeeNames().slice(0, 2));
  await page.getByRole("button", { name: /^Export( \d+ selected)?$/ }).first().click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("radio", { name: /^Full reports/ }).check();
  await expect(dialog.getByText(/contains the correct answers/i)).toBeVisible();
  await page.keyboard.press("Escape");
  const { file, name } = await exportFrom(page, /^Full reports/, "ticked", "zip", testInfo);
  expect(name).toMatch(/^Assessment reports - .+\.zip$/);
  const zip = fs.readFileSync(file);
  expect(zip.subarray(0, 2).toString("latin1")).toBe("PK");
  const pdfs = zip.toString("latin1").match(/[^\x00-\x1f/]+ - Assessment report - [\d-]+\.pdf/g) ?? [];
  expect(new Set(pdfs).size).toBe(2);
});

test("More than 25 people: background job, notification and download", async ({ page }, testInfo) => {
  const ready = await prepare();
  await openResults(page);
  await pickTest(page, ready.code, ready.title);
  await page.getByRole("button", { name: /^Export( \d+ selected)?$/ }).first().click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("radio", { name: /^Excel/ }).check();
  await dialog.getByRole("radio", { name: /^Everything matching/ }).check();
  await expect(dialog.getByText(`${PEOPLE + 3} people, ${PEOPLE + 3} attempts`)).toBeVisible();
  await expect(dialog.getByText(/built in the background/)).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("background-dialog.png") });
  await dialog.getByRole("button", { name: "Export", exact: true }).click();
  await expect(dialog.getByText(/notification arrives/)).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("background-running.png") });
  const download = dialog.getByRole("button", { name: "Download", exact: true });
  await expect(download).toBeVisible({ timeout: 120_000 });
  await page.screenshot({ path: testInfo.outputPath("background-ready.png") });

  const hr = await asAdmin("hr");
  const notices = (await hr.get("/notifications")) as { notification_type?: string; type?: string; title: string; message: string }[];
  const ready_notice = notices.find(
    (row) => (row.notification_type ?? row.type) === "assessment_export_ready",
  );
  expect(ready_notice, JSON.stringify(notices).slice(0, 400)).toBeTruthy();

  const [file] = await Promise.all([page.waitForEvent("download") as Promise<Download>, download.click()]);
  const saved = testInfo.outputPath("background.xlsx");
  await file.saveAs(saved);
  const book = readXlsx(saved);
  expect(book.Results.length - 1).toBe(PEOPLE + 3);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("region", { name: "Your recent exports" })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("recent-exports.png"), fullPage: true });
});

test("Generate missing summaries first, with its own confirm step", async ({ page }, testInfo) => {
  const ready = await prepare();
  await openCandidates(page);
  await tickCandidates(page, ready.names.slice(8, 11));
  await page.getByRole("button", { name: /^Export( \d+ selected)?$/ }).first().click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("radio", { name: /^Excel/ }).check();
  await dialog.getByRole("radio", { name: /^Ticked rows/ }).check();
  await expect(dialog.getByText("3 people have no AI summary yet.")).toBeVisible();
  await dialog.getByRole("button", { name: "Generate missing summaries first", exact: true }).click();
  await expect(dialog.getByText("Generate AI summaries for 3 people?")).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("summaries-confirm.png") });
  await dialog.getByRole("button", { name: "Generate 3 summaries", exact: true }).click();
  await expect(dialog.getByText(/Summaries written: 3/)).toBeVisible({ timeout: 120_000 });
  await page.screenshot({ path: testInfo.outputPath("summaries-done.png") });
  const hr = await asAdmin("hr");
  const preview = await hr.post("/assessments/admin/exports/preview", {
    source: "results",
    people: ready.ids.slice(8, 11),
    filters: {},
  });
  expect(preview.missing_summaries).toBe(0);
});

test("A team leader sees no Export button and the API refuses him", async ({ page }, testInfo) => {
  await prepare();
  await signInAs(page, "lead");
  await page.goto("/assessments/results");
  await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Export", exact: true })).toHaveCount(0);
  // Spec 019: /assessments/results is the results list itself (no inner tabs);
  // where HR has Export, he has none.
  await expect(page.getByRole("link", { name: "All results", exact: true })).toHaveAttribute("aria-current", "page");
  await expect(page.getByText(seed().employees.day.name).first()).toBeVisible();
  await expect(page.getByText(/Loading results/)).toHaveCount(0);
  await expect(page.getByRole("checkbox", { name: /^Select / })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Export", exact: true })).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath("leader-results.png") });
  // The Candidates section is HR only: no link in his tabs.
  await expect(page.getByRole("link", { name: "Candidates", exact: true })).toHaveCount(0);
  const lead = await asAdmin("lead");
  for (const [method, path, body] of [
    ["POST", "/assessments/admin/exports/preview", { source: "results", people: null, filters: {} }],
    ["POST", "/assessments/admin/exports", { source: "results", people: null, filters: {}, format: "xlsx" }],
    ["GET", "/assessments/admin/exports", undefined],
  ] as const) {
    expect(await lead.status(method, path, body)).toBe(403);
  }
});
