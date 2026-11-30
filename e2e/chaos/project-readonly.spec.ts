import { test, expect } from "@playwright/test";
import { adminLogin, request, seed } from "../fixtures/api.ts";
import { signInAs, watchPage } from "../fixtures/web.ts";
import { API_URL } from "../lib/env.ts";
import { readFile } from "node:fs/promises";

test("a project viewer can inspect a task but has no editing controls or write access", async ({ page }) => {
  const superAdmin = await adminLogin("super");
  const adminId = seed().admins.custom.id;
  const original = await request("GET", `/users/${adminId}/access`, { token: superAdmin.accessToken });
  let projectId: string | undefined;
  try {
    await request("PATCH", `/users/${adminId}/access`, { token: superAdmin.accessToken,
      body: { permission_mode: "custom", data_scope: "company", permission_overrides: { "projects.view": true } } });
    const project = await request("POST", "/projects", { token: superAdmin.accessToken,
      body: { team_id: seed().teams.a.id, name: `Read-only project ${crypto.randomUUID()}` } });
    projectId = project.id;
    const task = await request("POST", "/tasks", { token: superAdmin.accessToken,
      body: { project_id: project.id, name: `Read-only task ${crypto.randomUUID()}`, description: "A viewer can read this description.", stage: "backlog" } });
    const upload = new FormData();
    upload.append("file", new Blob(["Isolated read-only attachment proof"], { type: "text/plain" }), "viewer-proof.txt");
    const uploaded = await fetch(`${API_URL}/tasks/${task.id}/attachments`, { method: "POST", headers: { Authorization: `Bearer ${superAdmin.accessToken}` }, body: upload });
    expect(uploaded.status, await uploaded.text()).toBe(201);
    const viewer = await signInAs(page, "custom");
    const watch = watchPage(page);
    const calls: Array<{ method: string; path: string }> = [];
    page.on("request", req => { if (req.url().startsWith(API_URL)) calls.push({ method: req.method(), path: new URL(req.url()).pathname }); });
    await page.goto(`/projects?taskId=${task.id}`);
    await expect(page.getByRole("heading", { name: task.name, exact: true })).toBeVisible();
    await expect(page.getByText("A viewer can read this description.", { exact: true })).toBeVisible();
    await expect(page.getByText(`${project.name} · View only`, { exact: true })).toBeVisible();
    const downloaded = page.waitForEvent("download");
    await page.getByRole("button", { name: "viewer-proof.txt", exact: true }).click();
    const saved = await downloaded;
    expect(saved.suggestedFilename()).toBe("viewer-proof.txt");
    expect(await saved.failure()).toBeNull();
    expect(await readFile((await saved.path())!, "utf8")).toBe("Isolated read-only attachment proof");
    await expect(page.getByLabel("Task name", { exact: true })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "New project", exact: true })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Assign work", exact: true })).toHaveCount(0);
    await page.getByRole("button", { name: "Close", exact: true }).click();
    await page.getByRole("button", { name: "Kanban", exact: true }).click();
    await expect(page.getByText(task.name, { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: /Add task to/ })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Archive", exact: true })).toHaveCount(0);
    expect(calls.filter(call => ["POST", "PATCH", "DELETE"].includes(call.method) && /\/(tasks|projects)(\/|$)/.test(call.path))).toEqual([]);
    expect(calls.some(call => call.path === "/api/v1/employees-overview")).toBe(false);
    const denied = await request<Response>("PATCH", `/tasks/${task.id}`, { token: viewer.accessToken,
      body: { name: "Must remain unchanged" }, raw: true });
    expect(denied.status).toBe(403);
    await watch.assertClean();
  } finally {
    await request("PATCH", `/users/${adminId}/access`, { token: superAdmin.accessToken,
      body: { permission_mode: original.permission_mode, data_scope: original.data_scope,
        permission_overrides: original.permission_overrides } });
    if (projectId) await request("DELETE", `/projects/${projectId}`, { token: superAdmin.accessToken });
  }
});
