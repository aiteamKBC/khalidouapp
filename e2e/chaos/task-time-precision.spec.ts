import { test, expect } from "@playwright/test";
import { request, seed } from "../fixtures/api.ts";
import { signInAs, watchPage } from "../fixtures/web.ts";

for (const view of ["project-member", "employee-work", "team-project"] as const) {
  test(`task time adds two thirty-second tasks exactly once in ${view}`, async ({ page }) => {
    const session = await signInAs(page, "super");
    const project = await request("POST", "/projects", { token: session.accessToken,
      body: { team_id: seed().teams.a.id, name: `Subminute ${crypto.randomUUID()}` } });
    try {
      const tasks = [];
      for (const index of [1, 2]) tasks.push(await request("POST", "/tasks", { token: session.accessToken,
        body: { project_id: project.id, name: `Thirty seconds ${index}`, stage: "backlog",
          assignee_employee_id: seed().employees.day.id } }));
      await page.route("**/task-metrics?**", async route => {
        const response = await route.fetch(), body = await response.json();
        body.data = tasks.map(task => ({ task_id: task.id, active_seconds: 30, idle_seconds: 0 }));
        await route.fulfill({ response, json: body });
      });
      const watch = watchPage(page);
      if (view === "project-member") {
        await page.goto(`/projects/${project.id}`);
        await page.getByRole("button", { name: "Members", exact: true }).click();
        const row = page.getByRole("row").filter({ has: page.getByText(seed().employees.day.name, { exact: true }) });
        await expect(row.getByRole("cell").last()).toHaveText("1m");
      } else if (view === "employee-work") {
        await page.goto("/projects");
        await page.getByRole("button", { name: "By employee", exact: true }).click();
        const card = page.getByRole("heading", { name: seed().employees.day.name, exact: true }).locator("..").locator("..").locator("..");
        await expect(card).toContainText(/(?:Tracked|Time on assigned tasks)\s+1m(?:\s|·)/);
      } else {
        await page.goto(`/teams/${seed().teams.a.id}`);
        await page.getByRole("tab", { name: "Work", exact: true }).click();
        await expect(page.getByRole("link").filter({ hasText: project.name })).toContainText("1m tracked");
      }
      await watch.assertClean();
    } finally {
      await request("DELETE", `/projects/${project.id}`, { token: session.accessToken });
    }
  });
}
