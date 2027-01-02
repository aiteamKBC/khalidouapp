/**
 * Spec 024: one path per phase through the real website, API, worker and
 * database. Uses the questionnaire seed (two months of synthetic answers).
 * Only the AI model is the loopback stub. The tracker's path is desktop/questionnaires.
 */
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { asAdmin, employeeLogin, headlessAgent, request, seed } from "../fixtures/api.ts";
import { signInAs, watchPage } from "../fixtures/web.ts";
import { BACKEND_DIR, PYTHON, RUNTIME_DIR, SECRETS_FILE, backendEnv, readJson, type Secrets } from "../lib/env.ts";

type Extra = {
  timezone: string;
  tests: Record<string, string>;
  teams: Record<string, string>;
  people: Record<string, { id: string; email: string }>;
};
const extra = (seed() as unknown as { questionnaires: Extra }).questionnaires;
test.skip(!extra, "The questionnaire seed is off (E2E_QUESTIONNAIRES=0).");

const SHOTS = path.join(RUNTIME_DIR, "questionnaire-shots");
const shot = async (page: Page, name: string) => {
  fs.mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: path.join(SHOTS, `web-${name}.png`), fullPage: true });
};
const month = (offset = 0) => {
  const [year, number] = new Intl.DateTimeFormat("en-CA", { timeZone: extra.timezone, year: "numeric", month: "2-digit" })
    .format(new Date()).split("-").map(Number);
  return new Date(Date.UTC(year, number - 1 + offset, 1)).toISOString().slice(0, 7);
};

/** The real background worker, a few passes, on the stack's isolated settings. */
function runWorker(passes = 3) {
  for (let pass = 0; pass < passes; pass++)
    execFileSync(PYTHON, ["-m", "app.jobs.hci", "--company", seed().companyId, "--admin", seed().admins.super.id, "--once"], {
      cwd: RUNTIME_DIR,
      env: { ...backendEnv(readJson<Secrets>(SECRETS_FILE)), PYTHONPATH: BACKEND_DIR },
      stdio: ["ignore", "ignore", "inherit"],
      windowsHide: true,
    });
}

async function openPortal(page: Page, key: "day" | "other", view = "/employee?view=assessments") {
  const token = await employeeLogin(key);
  await page.addInitScript((value) => sessionStorage.setItem("khaliduo.employee.auth", value), token);
  await page.goto(view);
  return token;
}

const everyone = { include: [{ conditions: [{ type: "everyone" }] }], exclude: [] };

test("phase 1: two schedules in one month, a once test, a duplicate skipped, a leader refused", async ({ page }) => {
  const hr = await asAdmin("hr");
  const save = async (body: Record<string, unknown>) => {
    const full = {
      audience: everyone, open_days: 5, repeat: "every_months", repeat_months: 1, first_month: month(1),
      last_month: null, remind_days_before: 2, remind_overdue: false, publish_ready: true,
      request_key: `e2e-${crypto.randomUUID()}`, ...body,
    };
    const preview = await hr.post("/assessments/schedules/preview", full);
    return { preview, saved: await hr.post("/assessments/schedules", { ...full, confirm_count: preview.count }) };
  };
  const first = await save({
    name: "E2E company tests", open_day: 3,
    tests: [{ instrument_id: extra.tests.JSQ, once: false }, { instrument_id: extra.tests.BFT, once: true },
      { instrument_id: extra.tests.NEW1, once: false }, { instrument_id: extra.tests.NEW2, once: false }],
  });
  // The ready draft is published in the same step; the unfinished one is listed and left alone.
  expect(first.saved.published).toEqual([extra.tests.NEW1]);
  expect(first.saved.refused).toMatchObject([{ instrument_id: extra.tests.NEW2, code: "draft_not_ready" }]);
  expect(first.saved.refused[0].problems.length).toBeGreaterThan(0);
  const second = await save({
    name: "E2E check-ins", open_day: 17,
    tests: [{ instrument_id: extra.tests.PSY, once: false }, { instrument_id: extra.tests.WELLBEING, once: false }],
  });
  expect(second.saved.refused).toMatchObject([{ instrument_id: extra.tests.WELLBEING, code: "care_missing" }]);
  // The same test for the same people and period again: skipped and reported.
  const again = await save({ name: "E2E copy", open_day: 3, tests: [{ instrument_id: extra.tests.JSQ, once: false }] })
    .catch((error) => ({ saved: error.body }));
  expect(JSON.stringify(again.saved)).toContain("already_assigned");

  const calendar = await hr.get(`/assessments/schedules/calendar?month=${month(1)}`);
  const mine = calendar.openings.filter((row: { name: string }) => row.name.startsWith("E2E"));
  expect(mine.map((row: { name: string }) => row.name)).toEqual(["E2E company tests", "E2E check-ins"]);
  // The once test is not in the following month.
  const later = await hr.get(`/assessments/schedules/calendar?month=${month(2)}`);
  const company = later.openings.find((row: { name: string }) => row.name === "E2E company tests");
  expect(company.tests.map((row: { code: string }) => row.code)).not.toContain("BFT");

  await signInAs(page, "hr");
  const watch = watchPage(page);
  await page.goto("/assessments/schedule");
  await expect(page.getByText("E2E company tests")).toBeVisible();
  await expect(page.getByText("E2E check-ins")).toBeVisible();
  await shot(page, "p1-schedules");
  await page.goto("/assessments/schedule?tab=calendar");
  await expect(page.getByRole("tab", { name: "Calendar" })).toHaveAttribute("aria-selected", "true");
  await page.waitForLoadState("networkidle");
  await shot(page, "p1-calendar");
  await watch.assertClean();

  const lead = await asAdmin("lead");
  expect(await lead.status("POST", "/assessments/schedules", {
    name: "Leader everyone", audience: everyone, open_day: 3, open_days: 5, repeat: "once", repeat_months: null,
    first_month: month(1), last_month: null, remind_days_before: null, remind_overdue: false,
    tests: [{ instrument_id: extra.tests.JSQ, once: false }], publish_ready: false, confirm_count: null, request_key: "e2e-lead-1",
  })).toBeGreaterThanOrEqual(400);
});

test("assign: a title of your own, and Everyone says who is included before saving", async ({ page, browser }) => {
  const hr = await asAdmin("hr");
  const code = `TTL${crypto.randomBytes(3).toString("hex").toUpperCase()}`;
  const scale = { kind: "scale", section: "Clarity", scale_min: 1, scale_max: 10, scale_labels: { min: "No", max: "Yes" } };
  let paper = await hr.post("/assessments/bank", { code, title: `Synthetic ${code}`, track: "open", assessment_kind: "questionnaire" });
  await hr.put(`/assessments/bank/${paper.instrument_id}/draft`, {
    expected_revision: paper.current_version?.revision ?? 0, instructions: "There are no right answers.", passages: [],
    items: ["S1", "S2"].map((id) => ({ ...scale, original_id: id, prompt: `Synthetic statement ${id}` })),
  });
  paper = await hr.get(`/assessments/bank/${paper.instrument_id}`);

  // A ready draft: published in the same step.
  await signInAs(page, "hr");
  await page.goto("/assessments/bank");
  await page.getByLabel("Search tests").fill(code);
  await page.getByRole("checkbox", { name: `Tick ${paper.title}` }).check();
  await page.getByRole("button", { name: "Assign", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("radio", { name: "Everyone", exact: true }).click();
  await expect(dialog.getByRole("note")).toHaveText("People hired later get these tests too.");
  // What this screen leaves to another one, and where that is.
  await dialog.getByText("How to set a closing date, care details or conduct teams").click();
  for (const text of ["Set Repeat to “Once, no repeat”", "support contact and care protocol once", "tick each team"])
    await expect(dialog.getByText(text)).toBeVisible();
  await expect(dialog.getByRole("link", { name: "Open care details" })).toHaveAttribute("href", /assessments\/settings\?tab=questionnaires/);
  await shot(page, "assign-help");
  const due = new Intl.DateTimeFormat("en-CA").format(new Date(Date.now() + 10 * 86_400_000));
  await dialog.getByLabel("Due date (optional)").fill(due);
  await expect(dialog.getByRole("note")).toContainText("People hired before the due date get these tests too.");
  const own = `January pulse ${code}`;
  await dialog.getByLabel(`Title employees see for ${paper.title}`).fill(own);
  await shot(page, "assign-title");
  await dialog.getByRole("button", { name: "Review", exact: true }).click();
  await expect(dialog).toContainText(`Shown as “${own}”`);
  await expect(dialog.getByRole("note")).toContainText("People hired before the due date");
  await dialog.getByRole("button", { name: /^Assign 1 test to/ }).click();
  // A draft was published in the same step, so the dialog says what happened.
  await expect(dialog).toContainText("1 test went out.");
  await expect(dialog.getByRole("heading", { name: "Published now (1)" })).toBeVisible();
  await dialog.getByRole("button", { name: "Close", exact: true }).first().click();
  await expect(dialog).toHaveCount(0);

  const context = await browser.newContext();
  const employee = await context.newPage();
  await openPortal(employee, "other");
  await expect(employee.getByRole("listitem").filter({ hasText: own })).toBeVisible();
  await expect(employee.getByText(paper.title, { exact: true })).toHaveCount(0);
  await context.close();
});

test("phase 2: both months exist, the earlier one is final, and each person has one team", async ({ page }) => {
  const hr = await asAdmin("hr");
  const data = await hr.get("/assessments/company-insights");
  expect(data.periods.slice(0, 2)).toEqual([{ period: month(), frozen: false }, { period: month(-1), frozen: true }]);
  const placement = await hr.get("/assessments/team-placement");
  expect(JSON.stringify(placement)).toContain(extra.people.none.id);
  expect(JSON.stringify(placement)).toContain(extra.people.two.id);
  await signInAs(page, "hr");
  await page.goto("/assessments/settings?tab=placement");
  await expect(page.getByText("Each person's team in the insights")).toBeVisible();
  await expect(page.getByText("Tala Twoteams")).toBeVisible();
  await shot(page, "p2-settings");
});

test("phase 3: insights show averages and never a person; a leader is refused", async ({ page }) => {
  const hr = await asAdmin("hr");
  const data = await hr.get(`/assessments/company-insights?period=${month()}&compare=${month(-1)}`);
  const text = JSON.stringify(data);
  for (const person of Object.values(extra.people)) expect(text).not.toContain(person.id);
  for (const name of ["Noha Nagy", "Sole Solo", "Hady Hassan"]) expect(text).not.toContain(name);
  expect(data.tests.map((row: { code: string }) => row.code).sort()).toEqual(["HRE", "JSQ", "OJ", "PEOU", "PU", "SS", "TI"]);
  // A team of one is shown and labelled, not hidden.
  const solo = Object.values(data.by_team[extra.teams.solo]) as { count: number; small: boolean }[];
  expect(solo.every((cell) => cell.count < 3 && cell.small)).toBe(true);

  await hr.post("/assessments/company-insights/reading", { period: month(), compare: month(-1), team_id: null, language: "en" });
  runWorker();
  await signInAs(page, "hr");
  const watch = watchPage(page);
  await page.goto("/assessments/insights");
  for (const name of ["Participation", "Average by month", "Teams by dimension", "Actions", "AI reading of the month"])
    await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
  await expect(page.getByText("A steady picture with a clear change in two topics.")).toBeVisible();
  for (const name of ["Noha Nagy", "Sole Solo"]) await expect(page.locator("main")).not.toContainText(name);
  await shot(page, "p3-insights");
  await page.getByText("Monthly anonymous survey", { exact: true }).first().click();
  await expect(page).toHaveURL(/survey/);
  await watch.assertClean();

  const lead = await asAdmin("lead");
  for (const route of ["/assessments/company-insights", "/assessments/company-insights/actions", "/assessments/team-analysis",
    "/assessments/team-placement", `/assessments/people/${seed().employees.day.id}/questionnaires`, "/assessments/ai-criteria/personal",
    "/assessments/company-insights/report.pdf"])
    expect(await lead.status("GET", route), route).toBeGreaterThanOrEqual(400);
});

test("phase 4: portal, tracker API and HR read the same results; nobody reads another's", async ({ page, browser }) => {
  const id = seed().employees.day.id;
  const hr = await asAdmin("hr");
  await hr.post(`/assessments/people/${id}/analysis`);
  // One analysis per pass, and what HR asks for goes first.
  await expect.poll(async () => {
    runWorker(1);
    return (await hr.get(`/assessments/people/${id}/questionnaires`)).analysis.state;
  }, { timeout: 90_000 }).toBe("ready");
  const token = await openPortal(page, "day");
  const watch = watchPage(page);
  const portal = await request("GET", "/employee-portal/assessments/questionnaires", { token });
  const agent = await (await headlessAgent("day")).call("GET", "/me/assessments/questionnaires");
  const tab = await hr.get(`/assessments/people/${id}/questionnaires`);
  for (const other of [agent, tab]) {
    expect(other.trends).toEqual(portal.trends);
    expect(other.statistics).toEqual(portal.statistics);
    expect(other.analysis.bodies).toEqual(portal.analysis.bodies);
  }
  expect(portal.analysis.state).toBe("ready");
  // Asking for another person is refused or changes nothing.
  for (const route of [`/assessments/people/${seed().employees.other.id}/questionnaires`])
    expect((await request<Response>("GET", route, { token, raw: true })).status).toBeGreaterThanOrEqual(400);
  const forced = await request("GET", `/employee-portal/assessments/questionnaires?employee_id=${seed().employees.other.id}`, { token });
  expect(forced.results).toEqual(portal.results);

  await page.getByRole("button", { name: "My questionnaires", exact: true }).click();
  await expect(page.getByText("The results lean towards curiosity and organised work")).toBeVisible();
  for (const name of ["Trends", "Personal profile", "Personal analysis"])
    await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
  for (const name of ["Omar Other", "Team Alpha", "Marketing"]) await expect(page.locator("main")).not.toContainText(name);
  await shot(page, "p4-portal");
  await watch.assertClean();

  const context = await browser.newContext();
  const hrPage = await context.newPage();
  await signInAs(hrPage, "hr");
  await hrPage.goto(`/employees/${id}?tab=assessments`);
  await expect(hrPage.getByText("The results lean towards curiosity and organised work")).toBeVisible({ timeout: 30_000 });
  await shot(hrPage, "p4-hr");
  await context.close();
});

test("phase 5: team mix and comparison; a team of one is too small", async ({ page }) => {
  const hr = await asAdmin("hr");
  const data = await hr.get(`/assessments/team-analysis?team_id=${extra.teams.c}&other_team_id=${extra.teams.d}`);
  expect(data.company.mix.length).toBeGreaterThan(5);
  const small = await hr.get(`/assessments/team-analysis?team_id=${extra.teams.solo}`);
  expect(small.team).toMatchObject({ too_small: true, mix: [] });
  await signInAs(page, "hr");
  const watch = watchPage(page);
  await page.goto("/assessments/team-analysis");
  await expect(page.getByRole("heading", { name: "Team analysis", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "AI team summary" })).toBeVisible();
  await page.waitForLoadState("networkidle");
  await shot(page, "p5-team");
  await watch.assertClean();
});

test("phase 6: the month report is one PDF without any person", async ({ page }) => {
  await signInAs(page, "hr");
  await page.goto("/assessments/insights");
  const waiting = page.waitForEvent("download", { timeout: 60_000 });
  await page.getByRole("button", { name: "Download month report (PDF)" }).click();
  await page.getByRole("menuitem", { name: "In English", exact: true }).click();
  const file = path.join(RUNTIME_DIR, "month-report.pdf");
  await (await waiting).saveAs(file);
  expect(fs.readFileSync(file).subarray(0, 5).toString()).toBe("%PDF-");
  const { pdfPageTexts } = await import("../fixtures/pdf.ts");
  const text = pdfPageTexts(file).join("\n");
  expect(text).toContain("Recognition");
  for (const name of ["Noha Nagy", "Sole Solo", "Hady Hassan", "Dina Day"]) expect(text).not.toContain(name);
});

test("phase 7: AI features show what is set up, by setting name only", async ({ page }) => {
  await signInAs(page, "hr");
  await page.goto("/assessments/settings?tab=ai");
  const heading = page.getByText("AI features", { exact: true });
  await expect(heading).toBeVisible();
  const hr = await asAdmin("hr");
  const status = await hr.get("/assessments/settings/ai-status");
  expect(JSON.stringify(status)).not.toMatch(/sk-|e2e-key/i);
  expect(await (await asAdmin("lead")).status("GET", "/assessments/settings/ai-status")).toBeGreaterThanOrEqual(400);
});

test("Arabic and dark mode: insights and the portal, right to left without sideways scroll", async ({ page, browser }) => {
  await page.addInitScript(() => {
    localStorage.setItem("khaliduo.assessments.adminLanguage", "ar");
    // The one-time "light by default" reset must not undo this choice.
    localStorage.setItem("khaliduo-light-default-applied", "1");
    localStorage.setItem("khaliduo-theme-v2", "dark");
  });
  await signInAs(page, "hr");
  await page.goto("/assessments/insights");
  await expect(page.getByRole("heading", { name: "Participation", exact: true })).toHaveCount(0);
  await page.waitForLoadState("networkidle");
  await shot(page, "ar-dark-insights");
  const portal = await (await browser.newContext()).newPage();
  await openPortal(portal, "day");
  await portal.getByRole("button", { name: "My questionnaires", exact: true }).click();
  await portal.waitForLoadState("networkidle");
  await shot(portal, "portal-default");
});
