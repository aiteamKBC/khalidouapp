import { test, expect } from "@playwright/test";
import { adminLogin, request, seed } from "../fixtures/api.ts";
import { signInAs, watchPage } from "../fixtures/web.ts";
import { API_URL } from "../lib/env.ts";

test("project detail overview reads its summary before task histories or the employee directory", async ({ page }) => {
  const session = await signInAs(page, "super");
  const project = await request("POST", "/projects", { token: session.accessToken,
    body: { team_id: seed().teams.a.id, name: `Detail demand ${crypto.randomUUID()}` } });
  try {
    const task = await request("POST", "/tasks", { token: session.accessToken,
      body: { project_id: project.id, name: `Detail task ${crypto.randomUUID()}`, stage: "backlog" } });
    const calls: URL[] = [];
    page.on("request", req => { if (req.url().startsWith(API_URL)) calls.push(new URL(req.url())); });
    const watch = watchPage(page);
    await page.goto(`/projects/${project.id}`);
    await expect(page.getByRole("heading", { name: project.name, exact: true })).toBeVisible();
    await expect.poll(() => calls.some(url => url.pathname.endsWith("/project-summaries"))).toBe(true);
    await page.waitForLoadState("networkidle");
    for (const endpoint of ["/tasks", "/task-metrics", "/employees-overview", "/teams"]) {
      expect(calls.some(url => url.pathname.endsWith(endpoint)), `unopened section fetched ${endpoint}`).toBe(false);
    }
    await page.getByRole("button", { name: "Tasks", exact: true }).click();
    await expect(page.getByRole("link", { name: task.name, exact: true })).toBeVisible();
    expect(calls.some(url => url.pathname.endsWith("/task-metrics"))).toBe(false);
    await page.getByRole("button", { name: "Members", exact: true }).click();
    await expect.poll(() => calls.some(url => url.pathname.endsWith("/task-metrics"))).toBe(true);
    const metrics = calls.filter(url => url.pathname.endsWith("/task-metrics"));
    expect(metrics.every(url => url.searchParams.get("project_id") === project.id)).toBe(true);
    await page.getByRole("button", { name: "Tasks", exact: true }).click();
    await page.getByRole("link", { name: task.name, exact: true }).click();
    await expect(page.getByRole("heading", { name: task.name, exact: true })).toBeVisible();
    await watch.assertClean();
  } finally {
    await request("DELETE", `/projects/${project.id}`, { token: session.accessToken });
  }
});

test("project detail grants inspection without People access or editing controls", async ({ page }) => {
  const admin = await adminLogin("super");
  const adminId = seed().admins.custom.id;
  const original = await request("GET", `/users/${adminId}/access`, { token: admin.accessToken });
  let projectId: string | undefined;
  try {
    await request("PATCH", `/users/${adminId}/access`, { token: admin.accessToken,
      body: { permission_mode: "custom", data_scope: "company", permission_overrides: { "projects.view": true } } });
    const project = await request("POST", "/projects", { token: admin.accessToken,
      body: { team_id: seed().teams.a.id, name: `Detail viewer ${crypto.randomUUID()}` } });
    projectId = project.id;
    const task = await request("POST", "/tasks", { token: admin.accessToken,
      body: { project_id: project.id, name: `Assigned detail ${crypto.randomUUID()}`, stage: "backlog",
        assignee_employee_id: seed().employees.day.id } });
    await signInAs(page, "custom");
    const watch = watchPage(page);
    const calls: string[] = [];
    page.on("request", req => { if (req.url().startsWith(API_URL)) calls.push(new URL(req.url()).pathname); });
    await page.goto(`/projects/${project.id}`);
    await expect(page.getByRole("heading", { name: project.name, exact: true })).toBeVisible();
    for (const action of ["Edit", "Duplicate", "Archive", "Members"]) {
      await expect(page.getByRole("button", { name: action, exact: true })).toHaveCount(0);
    }
    await page.getByRole("button", { name: "Tasks", exact: true }).click();
    const row = page.getByRole("row").filter({ has: page.getByRole("link", { name: task.name, exact: true }) });
    await expect(row).toContainText("Assigned employee");
    expect(calls).not.toContain("/api/v1/employees-overview");
    await watch.assertClean();
  } finally {
    await request("PATCH", `/users/${adminId}/access`, { token: admin.accessToken,
      body: { permission_mode: original.permission_mode, data_scope: original.data_scope,
        permission_overrides: original.permission_overrides } });
    if (projectId) await request("DELETE", `/projects/${projectId}`, { token: admin.accessToken });
  }
});

test("project detail retries a failed summary without replacing its facts with zeroes", async ({ page }) => {
  const session = await signInAs(page, "super");
  const project = await request("POST", "/projects", { token: session.accessToken,
    body: { team_id: seed().teams.a.id, name: `Detail retry ${crypto.randomUUID()}` } });
  try {
    await request("POST", "/tasks", { token: session.accessToken,
      body: { project_id: project.id, name: "One task for retry proof", stage: "backlog" } });
    await page.route("**/project-summaries?**", route => route.fulfill({ status: 503,
      json: { success: false, error: { code: "TEMPORARY_UNAVAILABLE", message: "Isolated summary fault" } } }));
    await page.goto(`/projects/${project.id}`);
    await expect(page.getByRole("heading", { name: project.name, exact: true })).toBeVisible();
    const retry = page.getByRole("button", { name: "Retry summary", exact: true });
    await expect(retry).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole("group", { name: "Tasks summary", exact: true })).toContainText("—");
    await page.unroute("**/project-summaries?**");
    await retry.click();
    await expect(retry).toBeHidden();
    await expect(page.getByRole("group", { name: "Tasks summary", exact: true })).toContainText("1");
  } finally {
    await request("DELETE", `/projects/${project.id}`, { token: session.accessToken });
  }
});
