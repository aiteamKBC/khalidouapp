import { test, expect } from "@playwright/test";
import { signInAs, watchPage } from "../fixtures/web.ts";
import { API_URL } from "../lib/env.ts";
import { request, seed } from "../fixtures/api.ts";

test("project summaries defer task histories, time metrics and employee choices until a task view opens", async ({ page }) => {
  const session = await signInAs(page, "super");
  const project = await request("POST", "/projects", { token: session.accessToken,
    body: { team_id: seed().teams.a.id, name: `Demand summary ${crypto.randomUUID()}` } });
  try {
  const calls: string[] = [];
  page.on("request", request => {
    if (request.url().startsWith(API_URL)) calls.push(new URL(request.url()).pathname);
  });
  const watch = watchPage(page);
  await page.goto("/projects");
  await expect(page.getByRole("heading", { name: "Projects", exact: true }).first()).toBeVisible();
  await page.waitForLoadState("networkidle");
  expect(calls).toContain("/api/v1/project-summaries");
  for (const path of ["/api/v1/tasks", "/api/v1/task-metrics", "/api/v1/employees-overview"]) expect(calls).not.toContain(path);
  await page.getByRole("button", { name: "Kanban", exact: true }).click();
  await expect.poll(() => calls.includes("/api/v1/tasks")).toBe(true);
  await expect.poll(() => calls.includes("/api/v1/employees-overview")).toBe(true);
  expect(calls).not.toContain("/api/v1/task-metrics");
  await watch.assertClean();
  } finally {
    await request("DELETE", `/projects/${project.id}`, { token: session.accessToken });
  }
});
