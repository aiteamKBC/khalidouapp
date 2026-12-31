/**
 * Spec 024: the employee reads their own questionnaire results in the tracker.
 *
 * Uses the questionnaire seed. Everything goes through
 * the real API and the real worker step; only the AI model is the loopback stub.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { asAdmin, seed } from "../fixtures/api.ts";
import { launchDesktop, newDesktopProfile, setNetwork, signIn, swal, type Desktop } from "../fixtures/desktop.ts";
import { BACKEND_DIR, PYTHON, RUNTIME_DIR, backendEnv, readJson, SECRETS_FILE, type Secrets } from "../lib/env.ts";

const SHOTS = path.join(RUNTIME_DIR, "questionnaire-shots");
const ANALYSIS = "The results lean towards curiosity and organised work";
let desktop: Desktop | undefined;

test.skip(!("questionnaires" in (seed() as object)), "The questionnaire seed is off (E2E_QUESTIONNAIRES=0).");

test.afterEach(async ({}, info) => {
  await setNetwork({ kind: "online" }).catch(() => {});
  if (desktop && info.status !== info.expectedStatus) {
    await info.attach("desktop-screen", { body: await desktop.window.screenshot(), contentType: "image/png" });
    await info.attach("console", { body: desktop.consoleLog.join("\n"), contentType: "text/plain" });
  }
  desktop?.kill();
  desktop = undefined;
});

/** The background worker's own steps, run once, with the stack's isolated settings. */
function runWorkerStep(employeeId: string) {
  const code = [
    "import sys, uuid",
    "from app.database.session import get_sessionmaker",
    "from app.models import Employee",
    "from app.models.assessments import AssessmentEmployeeSetting as S",
    "from app.services import assessment_personal_analysis as analysis",
    "with get_sessionmaker()() as db:",
    "    who = db.get(Employee, uuid.UUID(sys.argv[1]))",
    "    row = db.query(S).filter(S.employee_id == who.id).one_or_none()",
    "    if row is None: row = S(company_id=who.company_id, employee_id=who.id); db.add(row)",
    "    row.plan_language = 'both'; db.commit()",
    "    for _ in range(40):",
    "        if not analysis.run_due(db, who.company_id)['more_work_likely']: break",
  ].join("\n");
  execFileSync(PYTHON, ["-c", code, employeeId], {
    cwd: RUNTIME_DIR,
    env: { ...backendEnv(readJson<Secrets>(SECRETS_FILE)), PYTHONPATH: BACKEND_DIR },
    stdio: "inherit",
    windowsHide: true,
  });
}

async function shot(name: string, selector = ".s24-own") {
  fs.mkdirSync(SHOTS, { recursive: true });
  const { app, window } = desktop!;
  // The page scrolls inside the window: lay it out in a tall viewport for one picture.
  const cdp = await app.context().newCDPSession(window);
  await cdp.send("Emulation.setDeviceMetricsOverride", { width: 980, height: 5200, deviceScaleFactor: 1, mobile: false });
  await window.locator(selector).first().screenshot({ path: path.join(SHOTS, `${name}.png`) });
  await cdp.send("Emulation.clearDeviceMetricsOverride");
  await cdp.detach();
}

const isTheme = (dark: boolean) =>
  desktop!.window.evaluate((on) => {
    const shell = document.querySelector(".app-shell");
    return (shell?.getAttribute("data-theme") === "dark") === on;
  }, dark);

async function openAssessments() {
  await desktop!.window
    .getByRole("navigation", { name: "Primary navigation" })
    .getByRole("button", { name: /Assessments|التقييمات/ })
    .click();
}

test("own results, trends, statistics, profile and analysis; Arabic, dark, minimum size and offline", async () => {
  test.setTimeout(240_000);
  const person = seed().employees.day;
  const hr = await asAdmin("hr");
  await hr.post(`/assessments/people/${person.id}/analysis`);
  runWorkerStep(person.id);

  desktop = await launchDesktop(newDesktopProfile("questionnaires"));
  const { window } = desktop;
  await signIn(window, person.email, seed().employeePassword);
  await swal(window).click("Not working");
  await openAssessments();

  const own = window.locator(".s24-own");
  await expect(own.getByRole("heading", { name: "Personal analysis" })).toBeVisible();
  await expect(own).toContainText(ANALYSIS);
  for (const name of ["Questionnaire results", "Your profile", "Trends", "All questionnaire results"])
    await expect(own.getByRole("heading", { name, exact: true })).toBeVisible();
  await expect(own.getByRole("heading", { name: "Personality traits" })).toBeVisible();
  await expect(own).toContainText("Months answered in a row");
  expect(await own.locator(".s24-plot").count()).toBeGreaterThan(3);

  // The page shows what the server says for this person, and no other person or team.
  const data = await window.evaluate(async () => (await (window as any).khaliduo.questionnaireResults()).data);
  expect(data.results.length).toBeGreaterThan(10);
  for (let shown = 10; shown < data.results.length; shown += 10) await own.getByRole("button", { name: "Show older results" }).click();
  await expect(own.locator(".s24-results details")).toHaveCount(data.results.length);
  await expect(own.getByRole("button", { name: "Show older results" })).toHaveCount(0);
  for (const other of ["Lamia Late", "Omar Other", "Team Alpha", "Team Beta"]) await expect(own).not.toContainText(other);

  // Minimum window size: nothing runs off the side.
  await desktop.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(980, 640));
  await expect.poll(() => window.evaluate(() => window.innerWidth)).toBe(980);
  const overflow = () =>
    window.locator(".s22-page").evaluate((page) => page.scrollWidth - page.clientWidth);
  expect(await overflow()).toBeLessThanOrEqual(1);
  await shot("en-light-980");

  // Keyboard: a trend is read month by month, and every figure has a table.
  const plot = own.locator(".s24-plot").first();
  const latest = await plot.locator(".s24-readout").innerText();
  await plot.locator(".s24-plot-area").focus();
  await window.keyboard.press("Home");
  await expect(plot.locator(".s24-readout")).not.toHaveText(latest);
  const figure = own.getByRole("region", { name: "Trends" }).locator(".s24-figure").first();
  await figure.getByRole("button", { name: "Table" }).press("Enter");
  await expect(figure.getByRole("columnheader", { name: "Change" })).toBeVisible();
  await shot("en-light-table", ".s24-figure:has(.s24-table)");
  await figure.getByRole("button", { name: "Chart" }).click();

  // Dark, through the app's own preference.
  await window.evaluate(() => localStorage.setItem("khaliduo-theme", "dark"));
  await window.reload();
  await openAssessments();
  await expect(own).toContainText(ANALYSIS);
  expect(await isTheme(true)).toBe(true);
  await shot("en-dark-980");

  // Arabic: right to left, Arabic analysis, still no sideways scroll.
  await window.getByRole("button", { name: "العربية" }).click();
  await expect(own.getByRole("heading", { name: "التحليل الشخصي" })).toBeVisible();
  await expect(own).toContainText("تميل النتائج إلى الفضول");
  expect(await overflow()).toBeLessThanOrEqual(1);
  await shot("ar-dark-980");
  await window.evaluate(() => localStorage.setItem("khaliduo-theme", "light"));
  await window.reload();
  await openAssessments();
  await expect(own).toContainText("تميل النتائج إلى الفضول");
  await shot("ar-light-980");
  await window.getByRole("button", { name: "English" }).click();

  // Network drop: the last loaded results stay, with a clear line; then they recover.
  await setNetwork({ kind: "offline" });
  await window.getByRole("button", { name: "Home" }).or(window.getByRole("button", { name: "Tracker", exact: true })).first().click();
  await openAssessments();
  await expect(own).toContainText("You are offline. These results were last updated", { timeout: 60_000 });
  await expect(own).toContainText(ANALYSIS);
  await shot("en-light-offline", ".s24-own .s22-callout");
  await setNetwork({ kind: "online" });
  await own.getByRole("button", { name: "Try again" }).click();
  await expect(own.getByText("You are offline.")).toHaveCount(0, { timeout: 60_000 });

  expect(desktop.pageErrors).toEqual([]);
});

test("after another person signs in, the first one's results are gone from the tracker's memory", async () => {
  test.setTimeout(240_000);
  const { day, other } = seed().employees;
  desktop = await launchDesktop(newDesktopProfile("questionnaires-two-people"));
  const { window } = desktop;
  const own = window.locator(".s24-own");
  const enter = async (email: string) => {
    await signIn(window, email, seed().employeePassword);
    await swal(window).click("Not working");
    await openAssessments();
  };
  const leave = async () => {
    await window.evaluate(() => void (window as any).khaliduo.logout());
    await expect(window.locator('input[type="email"]')).toBeVisible({ timeout: 60_000 });
  };
  const hr = await asAdmin("super");
  await enter(day.email);
  const { deviceId } = await desktop.status();
  await expect(own.getByRole("heading", { name: "Your profile", exact: true })).toBeVisible();

  // From here the server gives no results, so anything on the page comes from memory.
  await setNetwork({ kind: "status", status: 503, pathPrefix: "/api/v1/agent/me/assessments/questionnaires" });
  await window.getByRole("button", { name: "Home" }).or(window.getByRole("button", { name: "Tracker", exact: true })).first().click();
  await openAssessments();
  await expect(own.getByRole("button", { name: "Try again" })).toBeVisible({ timeout: 60_000 });
  await expect(own.getByRole("heading", { name: "Your profile", exact: true })).toBeVisible();

  // The other person sees none of it, and it is not waiting for the first one either.
  for (const next of [other, day]) {
    await leave();
    // A computer belongs to one person until HR hands it over.
    await hr.post(`/devices/${deviceId}/reassign`, { employee_id: next.id });
    await enter(next.email);
    await expect(window.locator(".s22-page .k-error")).toBeVisible({ timeout: 60_000 });
    await expect(own).toHaveCount(0);
  }
  expect(desktop.pageErrors).toEqual([]);
});

test("an older server without the answer: the part is simply absent", async () => {
  await setNetwork({ kind: "status", status: 404, pathPrefix: "/api/v1/agent/me/assessments/questionnaires" });
  desktop = await launchDesktop(newDesktopProfile("questionnaires-old-server"));
  const { window } = desktop;
  await signIn(window, seed().employees.other.email, seed().employeePassword);
  await swal(window).click("Not working");
  await openAssessments();
  await expect(window.getByRole("heading", { name: "Questionnaires and check-ins" })).toBeVisible();
  await expect(window.getByText("Questionnaire results")).toHaveCount(0);
  await expect(window.locator(".s22-page .k-error")).toHaveCount(0);
  expect(desktop.pageErrors).toEqual([]);
});
