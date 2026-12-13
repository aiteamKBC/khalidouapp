import crypto from "node:crypto";
import { expect, test } from "@playwright/test";
import { employeeLogin, request, seed } from "../fixtures/api.ts";
import { signInAs, watchPage } from "../fixtures/web.ts";

test("Kanban points, employee testing, manager approval and profile history", async ({
  page,
  browser,
}) => {
  test.setTimeout(180_000);
  const watch = watchPage(page);
  const manager = await signInAs(page, "super");
  const feature = await request("GET", "/task-delivery/status", {
    token: manager.accessToken,
  });
  test.skip(
    !feature.enabled,
    "Enable this opt-in workflow with KHALIDUO_E2E_TASK_POINTS=true.",
  );
  const project = await request("POST", "/projects", {
    token: manager.accessToken,
    body: {
      team_id: seed().teams.a.id,
      name: `Task delivery ${crypto.randomUUID()}`,
    },
  });
  const name = `Verified delivery ${crypto.randomUUID()}`;
  // The task itself is created through the shipped Kanban form, not a mocked API.
  await page.goto("/projects");
  await page.getByRole("button", { name: "Kanban", exact: true }).click();
  await page
    .getByRole("button", {
      name: /Create task|New task|Add task/,
      exact: false,
    })
    .first()
    .click();
  const dialog = page.getByRole("dialog", { name: "Create task" });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("combobox").first().click();
  await page.getByRole("option", { name: new RegExp(project.name) }).click();
  await dialog.getByRole("combobox").nth(1).click();
  await page
    .getByRole("option", { name: seed().employees.day.name, exact: true })
    .click();
  await dialog.getByLabel("Name", { exact: true }).fill(name);
  await dialog.getByLabel("Task points", { exact: true }).fill("10");
  await dialog
    .getByLabel("What must pass before acceptance?", { exact: true })
    .fill("The result is correct and all required checks pass.");
  const created = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      new URL(response.url()).pathname === "/api/v1/tasks",
  );
  await dialog
    .getByRole("button", { name: "Create task", exact: true })
    .click();
  const createdResponse = await created;
  expect(createdResponse.ok()).toBeTruthy();
  const task = (await createdResponse.json()).data;
  await page.goto(`/projects?taskId=${task.id}`);
  await expect(
    page.getByRole("region", { name: "Task points and delivery" }),
  ).toContainText("10");

  const employeeContext = await browser.newContext();
  const employeePage = await employeeContext.newPage();
  const employeeToken = await employeeLogin("day");
  await employeePage.addInitScript(
    (token) => sessionStorage.setItem("khaliduo.employee.auth", token),
    employeeToken,
  );
  await employeePage.goto(`/employee?view=tasks&task_id=${task.id}`);
  const delivery = employeePage.getByRole("region", {
    name: "Achievement points and submission",
  });
  await expect(delivery).toBeVisible();
  await delivery
    .getByLabel("Delivery and test evidence")
    .fill("Delivered the result, checked all cases and documented the output.");
  await delivery.getByRole("button", { name: "Send for testing" }).click();
  await expect(delivery).toContainText("Waiting for testing");

  await page.reload();
  const controls = page.getByRole("region", {
    name: "Task points and delivery",
  });
  await controls
    .getByLabel("Review note", { exact: true })
    .fill("Verified the output against every acceptance check.");
  await controls.getByRole("button", { name: "Pass testing" }).click();
  await expect(
    controls.getByRole("button", { name: "Approve and post points" }),
  ).toBeVisible();
  await controls.getByLabel("Bonus (0–20%)").fill("20");
  await controls
    .getByLabel("Review note", { exact: true })
    .fill("Excellent verified delivery, with clear evidence.");
  await controls
    .getByRole("button", { name: "Approve and post points" })
    .click();
  await expect(controls).toContainText("Points posted");

  await employeePage.goto("/employee?view=task-history");
  const history = employeePage.getByRole("region", {
    name: "Task and point history",
  });
  await expect(history).toContainText(name);
  await expect(history).toContainText("Earned: 12");
  const ledger = await request("GET", "/employee-portal/task-history", {
    token: employeeToken,
  });
  expect(
    ledger.items.find((row: { task_id: string }) => row.task_id === task.id)
      .earned_points,
  ).toBe(12);
  await controls.getByText("Correct a posted award", { exact: true }).click();
  await controls.getByLabel("Point correction (negative to deduct)").fill("-2");
  await controls
    .getByLabel("Correction reason")
    .fill("Corrected a confirmed allocation error.");
  await controls.getByRole("button", { name: "Record correction" }).click();
  await expect
    .poll(
      async () =>
        (
          await request("GET", "/employee-portal/task-history", {
            token: employeeToken,
          })
        ).items.find((row: { task_id: string }) => row.task_id === task.id)
          .earned_points,
    )
    .toBe(10);
  await employeePage.reload();
  await expect(history).toContainText("Earned: 10");
  await expect(history).toContainText(
    "Corrected a confirmed allocation error.",
  );
  await watch.assertClean();
  await employeeContext.close();
});

test("an invited employee can see the delivery deadline and submit an anonymous auction offer", async ({
  page,
}) => {
  const manager = await signInAs(page, "super");
  const feature = await request("GET", "/task-delivery/status", {
    token: manager.accessToken,
  });
  test.skip(
    !feature.enabled,
    "Opt-in points workflow is disabled in the ordinary regression stack.",
  );
  const project = await request("POST", "/projects", {
    token: manager.accessToken,
    body: {
      team_id: seed().teams.a.id,
      name: `Auction ${crypto.randomUUID()}`,
    },
  });
  const due = new Date(Date.now() + 7 * 86400_000).toISOString().slice(0, 10);
  const task = await request("POST", "/tasks", {
    token: manager.accessToken,
    body: {
      project_id: project.id,
      name: `Auction delivery ${crypto.randomUUID()}`,
      deadline: due,
      delivery: {
        mode: "selected_auction",
        points: 50,
        acceptance_criteria: "All outputs work as described.",
        eligible_employee_ids: [seed().employees.day.id],
      },
    },
  });
  const token = await employeeLogin("day");
  await page.addInitScript(
    (value) => sessionStorage.setItem("khaliduo.employee.auth", value),
    token,
  );
  await page.goto(`/employee?view=auctions&task_id=${task.id}`);
  const auctions = page.getByRole("region", {
    name: "Available team auctions",
  });
  await expect(auctions).toContainText(`Delivery deadline: ${due}`);
  await auctions.getByLabel("Your points offer").fill("32");
  await auctions
    .getByLabel("Note to the manager (optional)")
    .fill("I can deliver the agreed scope by the deadline.");
  await auctions.getByRole("button", { name: "Save offer" }).click();
  await expect(auctions).toContainText("Your offer: 32 points");
  const others = await request("GET", "/employee-portal/task-auctions", {
    token: await employeeLogin("other"),
  });
  expect(
    others.items.some((row: { task_id: string }) => row.task_id === task.id),
  ).toBeFalsy();
});
