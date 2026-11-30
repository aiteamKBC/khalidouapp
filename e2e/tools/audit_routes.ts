/** Sequential, read-only page/request inventory against the disposable E2E app. */
import fs from "node:fs";
import path from "node:path";
import { chromium } from "@playwright/test";
import { adminLogin, employeeLogin, seed } from "../fixtures/api.ts";
import { API_URL, REPO_DIR, WEB_URL, assertIsolated } from "../lib/env.ts";

assertIsolated({ API_URL, WEB_URL });
const output = path.resolve(process.argv[2] || path.join(REPO_DIR, "test-reports", "route-audit.json"));
if (!output.startsWith(path.join(REPO_DIR, "test-reports") + path.sep)) throw new Error("Report must stay in test-reports");
fs.mkdirSync(path.dirname(output), { recursive: true });
const session = await adminLogin("super");
const employeeToken = await employeeLogin("late");
const routes = [
  "/employee?view=screenshots", "/employee", "/dashboard", "/people", "/teams",
  `/employees/${seed().employees.late.id}`, `/teams/${seed().teams.a.id}`,
  "/projects", "/attendance", "/monitoring", "/screenshots", "/timesheets",
  "/time-adjustments", "/holiday-requests", "/shift-reschedules", "/meetings",
  "/devices", "/breaks", "/reports", "/notifications", "/audit-log", "/profile", "/settings/tracking",
].filter(route => process.argv[3] !== "employee" || route.startsWith("/employee?" ) || route === "/employee");
const browser = await chromium.launch();
const results: unknown[] = [];
try {
  for (const route of routes) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 1080 } });
    await context.addInitScript(({ admin, employee, employeeView }) => {
      if (employeeView) sessionStorage.setItem("khaliduo.employee.auth", employee);
      else localStorage.setItem("khaliduo.auth", JSON.stringify(admin));
    }, { admin: session, employee: employeeToken, employeeView: route === "/employee" || route.startsWith("/employee?") });
    const page = await context.newPage();
    const requests: { path: string; status: number; bytes: number; ms: number }[] = [];
    const pending: Promise<void>[] = [];
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    page.on("response", response => {
      if (!response.url().startsWith(API_URL)) return;
      pending.push((async () => {
        let bytes = 0;
        try { bytes = (await response.body()).length; } catch { /* aborted requests have no body */ }
        const timing = response.request().timing();
        requests.push({ path: response.url().slice(API_URL.length), status: response.status(), bytes,
          ms: Math.max(0, timing.responseEnd - timing.requestStart) });
      })());
    });
    const started = performance.now();
    let failure: string | undefined;
    try {
      await page.goto(WEB_URL + route, { waitUntil: "domcontentloaded", timeout: 60_000 });
      await page.waitForLoadState("networkidle", { timeout: 45_000 });
      if (route === "/employee" || route === "/dashboard") {
        await page.screenshot({ path: path.join(path.dirname(output), path.basename(output, ".json") + (route === "/employee" ? "-employee.png" : "-dashboard.png")), fullPage: true });
      }
    } catch (error) { failure = String(error); }
    await Promise.allSettled(pending);
    const result = { route, elapsed_ms: Math.round(performance.now() - started), api_requests: requests.length,
      api_bytes: requests.reduce((total, r) => total + r.bytes, 0), errors, failure, requests };
    results.push(result);
    fs.writeFileSync(output, JSON.stringify({ environment: "isolated-development", results }, null, 2));
    console.log(JSON.stringify({ route, api_requests: result.api_requests, elapsed_ms: result.elapsed_ms, errors: errors.length, failure }));
    await context.close();
  }
} finally { await browser.close(); }
