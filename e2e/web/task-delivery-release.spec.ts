import crypto from "node:crypto";
import { expect, test, type Browser, type Page } from "@playwright/test";
import {
  employeeLogin,
  request,
  seed,
  type EmployeeKey,
} from "../fixtures/api.ts";
import { signInAs, watchPage } from "../fixtures/web.ts";

test.beforeEach(async ({ page }) => {
  const manager = await signInAs(page, "super");
  const status = await request("GET", "/task-delivery/status", {
    token: manager.accessToken,
  });
  test.skip(
    !status.enabled,
    "Executed in the mandatory, separately reported points-on stage.",
  );
});

async function project(page: Page) {
  const manager = await signInAs(page, "super");
  const work = await request("POST", "/projects", {
    token: manager.accessToken,
    body: {
      team_id: seed().teams.a.id,
      name: `Release work ${crypto.randomUUID()}`,
    },
  });
  return { manager, work };
}

async function employee(browser: Browser, key: EmployeeKey, view: string) {
  const context = await browser.newContext();
  const page = await context.newPage();
  const token = await employeeLogin(key);
  await page.addInitScript(
    (value) => sessionStorage.setItem("khaliduo.employee.auth", value),
    token,
  );
  await page.goto(`/employee?${view}`);
  return { context, page, token };
}

async function managerPanel(page: Page, taskId: string) {
  await page.goto(`/projects?taskId=${taskId}`);
  const panel = page.getByRole("region", { name: "Task points and delivery" });
  await expect(panel).toBeVisible();
  return panel;
}

async function submit(page: Page, evidence: string) {
  const panel = page.getByRole("region", {
    name: "Achievement points and submission",
  });
  await panel.getByLabel("Delivery and test evidence").fill(evidence);
  await panel.getByRole("button", { name: "Send for testing" }).click();
  await expect(panel).toContainText("Waiting for testing");
}

test("employee requests can be approved with points or rejected with a reason through the UI", async ({
  page,
  browser,
}) => {
  const { manager, work } = await project(page);
  const worker = await employee(browser, "day", "view=request-task");
  const makeRequest = async () => {
    await worker.page.goto("/employee?view=request-task");
    const form = worker.page.getByRole("dialog", {
      name: "Add task",
      exact: true,
    });
    await form
      .getByLabel("Task name", { exact: true })
      .fill(`Employee request ${crypto.randomUUID()}`);
    await form.getByLabel("Project", { exact: true }).click();
    await worker.page
      .getByRole("option", { name: work.name, exact: true })
      .click();
    const response = worker.page.waitForResponse(
      (r) =>
        r.request().method() === "POST" &&
        new URL(r.url()).pathname === "/api/v1/employee-portal/tasks",
    );
    await form
      .getByRole("button", { name: "Submit task", exact: true })
      .click();
    const created = await response;
    expect(created.ok()).toBeTruthy();
    const task = (await created.json()).data;
    expect(task.stage).toBe("new_requests");
    return task;
  };
  const approved = await makeRequest();
  let panel = await managerPanel(page, approved.id);
  await panel.getByLabel("Task points", { exact: true }).fill("15");
  await panel
    .getByLabel("What must pass before acceptance?")
    .fill("Deliver the agreed output with verified checks.");
  await panel
    .getByRole("button", { name: "Approve request with these points" })
    .click();
  await expect(panel).toContainText("Agreed points: 15");
  const rejected = await makeRequest();
  panel = await managerPanel(page, rejected.id);
  await panel
    .getByLabel("Rejection reason")
    .fill("This work duplicates an already approved task.");
  await panel
    .getByRole("button", { name: "Reject request", exact: true })
    .click();
  await expect
    .poll(
      async () =>
        (
          await request("GET", `/projects/${work.id}/tasks`, {
            token: manager.accessToken,
          })
        ).find((t: any) => t.id === rejected.id)?.stage,
    )
    .toBe("rejected");
  await worker.page.goto(`/employee?view=tasks&task_id=${approved.id}`);
  await expect(
    worker.page.getByRole("region", {
      name: "Achievement points and submission",
    }),
  ).toContainText("15");
  await worker.context.close();
});

test("shared creative work returns for corrections, retests each revision and divides one bonus award", async ({
  page,
  browser,
}) => {
  test.setTimeout(180_000);
  const watch = watchPage(page);
  const { manager, work } = await project(page);
  await page.goto("/projects");
  await page.getByRole("button", { name: "Kanban", exact: true }).click();
  await page
    .getByRole("button", { name: /Create task|New task|Add task/ })
    .first()
    .click();
  const form = page.getByRole("dialog", { name: "Create task" });
  await form.getByRole("combobox").first().click();
  await page.getByRole("option", { name: new RegExp(work.name) }).click();
  await form.getByRole("combobox").nth(1).click();
  await page
    .getByRole("option", { name: seed().employees.day.name, exact: true })
    .click();
  const name = `Shared creative delivery ${crypto.randomUUID()}`;
  await form.getByLabel("Name", { exact: true }).fill(name);
  await form.getByLabel("Task points", { exact: true }).fill("20");
  await form
    .getByLabel("What must pass before acceptance?")
    .fill("Both employee outputs are correct and tested.");
  await form
    .getByRole("checkbox", { name: seed().employees.late.name, exact: true })
    .check();
  await form
    .getByLabel(`${seed().employees.late.name} share percent`)
    .fill("40");
  await expect(form).toContainText("Responsible employee: 60%");
  await form.getByLabel("Creativity", { exact: true }).selectOption("required");
  await form
    .getByLabel("Expected useful improvement")
    .fill(
      "Compare two approaches and demonstrate one useful tested improvement.",
    );
  const response = page.waitForResponse(
    (r) =>
      r.request().method() === "POST" &&
      new URL(r.url()).pathname === "/api/v1/tasks",
  );
  await form.getByRole("button", { name: "Create task", exact: true }).click();
  const created = await response;
  expect(created.ok()).toBeTruthy();
  const task = (await created.json()).data;
  const worker = await employee(
    browser,
    "day",
    `view=tasks&task_id=${task.id}`,
  );
  const helper = await employee(
    browser,
    "late",
    `view=tasks&task_id=${task.id}`,
  );
  await expect(
    helper.page.getByRole("region", {
      name: "Achievement points and submission",
    }),
  ).toContainText("40%");
  await expect(
    helper.page.getByRole("button", { name: "Send for testing" }),
  ).toHaveCount(0);
  await submit(worker.page, "First output, with two alternatives considered.");
  let panel = await managerPanel(page, task.id);
  await panel
    .getByLabel("Review note", { exact: true })
    .fill("The required useful improvement has not been demonstrated.");
  await panel.getByRole("button", { name: "Pass testing" }).click();
  await expect(panel.getByRole("alert")).toContainText(/creativity|creative/i);
  await panel.getByRole("button", { name: "Return for corrections" }).click();
  await worker.page.reload();
  await expect(
    worker.page.getByRole("region", {
      name: "Achievement points and submission",
    }),
  ).toContainText("not been demonstrated");
  await submit(
    worker.page,
    "Second revision: compared both approaches and tested the improvement.",
  );
  panel = await managerPanel(page, task.id);
  await panel
    .getByLabel("Review note", { exact: true })
    .fill("Both parts and the creative improvement passed independent checks.");
  await panel
    .getByRole("checkbox", {
      name: "Published creative improvement was demonstrated",
    })
    .check();
  await panel.getByRole("button", { name: "Pass testing" }).click();
  await expect(panel).toContainText("Creativity check: Demonstrated");
  await panel
    .getByLabel("Review note", { exact: true })
    .fill("Add the missing explanation before final acceptance.");
  await panel.getByRole("button", { name: "Return for changes" }).click();
  await worker.page.reload();
  await submit(
    worker.page,
    "Final revision includes the explanation, both outputs and verified improvement.",
  );
  panel = await managerPanel(page, task.id);
  await expect(
    panel.getByRole("button", { name: "Approve and post points" }),
  ).toHaveCount(0);
  await panel
    .getByLabel("Review note", { exact: true })
    .fill("Retested the latest revision and the complete explanation.");
  await panel
    .getByRole("checkbox", {
      name: "Published creative improvement was demonstrated",
    })
    .check();
  await panel.getByRole("button", { name: "Pass testing" }).click();
  await panel.getByLabel(/Bonus \(0/).fill("20");
  await panel
    .getByLabel("Review note", { exact: true })
    .fill("Useful improvement and strong delivery from both participants.");
  await panel.getByRole("button", { name: "Approve and post points" }).click();
  await expect(panel).toContainText("Points posted");
  for (const [person, amount] of [
    [worker, 14.4],
    [helper, 9.6],
  ] as const) {
    const history = await request("GET", "/employee-portal/task-history", {
      token: person.token,
    });
    const row = history.items.find((t: any) => t.task_id === task.id);
    expect(row.earned_points).toBe(amount);
    expect(row.entries).toHaveLength(1);
    await person.page.goto("/employee?view=task-history");
    await expect(
      person.page
        .getByRole("region", { name: "Task and point history" })
        .getByRole("article")
        .filter({ hasText: name }),
    ).toContainText(`Earned: ${amount}`);
    await person.context.close();
  }
  expect(
    (
      await request("GET", `/tasks/${task.id}/delivery`, {
        token: manager.accessToken,
      })
    ).agreed_points,
  ).toBe(20);
  await watch.assertClean();
});

test("optional creativity does not block a correct delivery without a creative bonus", async ({
  page,
  browser,
}) => {
  const { manager, work } = await project(page);
  const task = await request("POST", "/tasks", {
    token: manager.accessToken,
    body: {
      project_id: work.id,
      name: `Optional improvement ${crypto.randomUUID()}`,
      assignee_employee_id: seed().employees.day.id,
      delivery: {
        points: 10,
        acceptance_criteria: "The required output is correct.",
        creativity_mode: "bonus",
        creativity_criteria:
          "A useful optional improvement may earn recognition.",
      },
    },
  });
  const worker = await employee(
    browser,
    "day",
    `view=tasks&task_id=${task.id}`,
  );
  await submit(
    worker.page,
    "Required outputs checked; no optional improvement proposed.",
  );
  const panel = await managerPanel(page, task.id);
  await panel
    .getByLabel("Review note", { exact: true })
    .fill(
      "All required outputs passed; optional improvement was not demonstrated.",
    );
  await panel.getByRole("button", { name: "Pass testing" }).click();
  await expect(panel).toContainText("Creativity check: Not demonstrated");
  await panel.getByRole("button", { name: "Approve and post points" }).click();
  await expect(panel).toContainText("Points posted");
  const result = await request("GET", "/employee-portal/task-history", {
    token: worker.token,
  });
  expect(
    result.items.find((t: any) => t.task_id === task.id).earned_points,
  ).toBe(10);
  await worker.context.close();
});

test("lost correction response can retry safely without duplicating points", async ({
  page,
  browser,
}) => {
  const { manager, work } = await project(page);
  const task = await request("POST", "/tasks", {
    token: manager.accessToken,
    body: {
      project_id: work.id,
      name: `Lost reply ${crypto.randomUUID()}`,
      assignee_employee_id: seed().employees.day.id,
      delivery: {
        points: 20,
        acceptance_criteria: "Deliver and verify the agreed result.",
      },
    },
  });
  const token = await employeeLogin("day");
  await request("POST", `/employee-portal/tasks/${task.id}/submit-delivery`, {
    token,
    body: { evidence: "Verified the agreed result." },
  });
  await request("POST", `/tasks/${task.id}/quality-review`, {
    token: manager.accessToken,
    body: { passed: true, note: "Independent acceptance checks passed." },
  });
  await request("POST", `/tasks/${task.id}/approve-review`, {
    token: manager.accessToken,
    body: {},
  });
  const panel = await managerPanel(page, task.id);
  await panel.getByText("Correct a posted award", { exact: true }).click();
  await panel.getByLabel("Point correction (negative to deduct)").fill("-2");
  await panel
    .getByLabel("Correction reason")
    .fill("Corrected one confirmed allocation error after review.");
  let dropped = false;
  await page.route(`**/tasks/${task.id}/point-adjustments`, async (route) => {
    if (dropped) return route.continue();
    dropped = true;
    const response = await route.fetch();
    expect(response.ok()).toBeTruthy();
    await route.abort("connectionreset");
  });
  const correct = panel.getByRole("button", { name: "Record correction" });
  await correct.click();
  await expect(panel.getByRole("alert")).toBeVisible();
  const readAward = async () =>
    (
      await request("GET", "/employee-portal/task-history", { token })
    ).items.find((row: any) => row.task_id === task.id);
  expect((await readAward()).earned_points).toBe(18);
  await correct.click();
  await expect(panel.getByRole("alert")).toHaveCount(0);
  await expect(
    panel.getByLabel("Point correction (negative to deduct)"),
  ).toHaveValue("");
  const award = await readAward();
  expect(award.earned_points).toBe(18);
  expect(
    award.entries.filter((entry: any) => entry.amount === -2),
  ).toHaveLength(1);
  const worker = await employee(browser, "day", "view=task-history");
  await expect(
    worker.page
      .getByRole("region", { name: "Task and point history" })
      .getByRole("article")
      .filter({ hasText: task.name }),
  ).toContainText("Earned: 18");
  await worker.context.close();
});

test("closed team auction respects tied offers and requires a reason before assigning a later bid", async ({
  page,
  browser,
}) => {
  const { manager, work } = await project(page);
  const task = await request("POST", "/tasks", {
    token: manager.accessToken,
    body: {
      project_id: work.id,
      name: `Team tied offers ${crypto.randomUUID()}`,
      delivery: {
        mode: "team_auction",
        points: 50,
        acceptance_criteria: "Deliver the same verified scope.",
        closes_at: new Date(Date.now() + 8000).toISOString(),
      },
    },
  });
  for (const key of ["day", "late"] as const) {
    await request("POST", `/employee-portal/tasks/${task.id}/bid`, {
      token: await employeeLogin(key),
      body: { points: 20 },
    });
  }
  const panel = await managerPanel(page, task.id);
  await panel
    .getByRole("radio", { name: new RegExp(seed().employees.late.name) })
    .check();
  const assign = panel.getByRole("button", { name: "Assign selected offer" });
  await expect(assign).toBeEnabled({ timeout: 25_000 });
  await assign.click();
  await expect(panel.getByRole("alert")).toContainText(/reason|explain/i);
  await panel
    .getByLabel("Selection reason")
    .fill("The later bidder has the required capacity for this delivery date.");
  await assign.click();
  await expect(panel).toContainText("Agreed points: 20");
  const worker = await employee(
    browser,
    "late",
    `view=tasks&task_id=${task.id}`,
  );
  await submit(
    worker.page,
    "The awarded scope is delivered and all acceptance checks pass.",
  );
  const review = await managerPanel(page, task.id);
  await review
    .getByLabel("Review note", { exact: true })
    .fill("The selected winner delivered the agreed scope correctly.");
  await review.getByRole("button", { name: "Pass testing" }).click();
  await review.getByRole("button", { name: "Approve and post points" }).click();
  await expect(review).toContainText("Points posted");
  const history = await request("GET", "/employee-portal/task-history", {
    token: worker.token,
  });
  expect(
    history.items.find((t: any) => t.task_id === task.id).earned_points,
  ).toBe(20);
  await worker.context.close();
});

test("empty selected auctions can reopen or fall back to a reasoned direct assignment", async ({
  page,
}) => {
  const { manager, work } = await project(page);
  const tasks = [];
  for (let i = 0; i < 2; i++)
    tasks.push(
      await request("POST", "/tasks", {
        token: manager.accessToken,
        body: {
          project_id: work.id,
          name: `No offers ${i} ${crypto.randomUUID()}`,
          delivery: {
            mode: "selected_auction",
            eligible_employee_ids: [seed().employees.day.id],
            points: 25,
            acceptance_criteria: "Deliver the verified output.",
            closes_at: new Date(Date.now() + 8000).toISOString(),
          },
        },
      }),
    );
  let panel = await managerPanel(page, tasks[0].id);
  const reopen = panel.getByRole("button", { name: "Reopen for 24 hours" });
  await expect(reopen).toBeEnabled({ timeout: 25_000 });
  await reopen.click();
  await expect
    .poll(
      async () =>
        (
          await request("GET", `/tasks/${tasks[0].id}/delivery`, {
            token: manager.accessToken,
          })
        ).round,
    )
    .toBe(2);
  await expect(reopen).toBeDisabled();
  panel = await managerPanel(page, tasks[1].id);
  await panel.getByText("Assign directly instead", { exact: true }).click();
  await panel
    .getByLabel("Responsible employee", { exact: true })
    .selectOption(seed().employees.day.id);
  await panel.getByLabel("Agreed points", { exact: true }).fill("12");
  await panel
    .getByLabel("Selection reason")
    .fill(
      "No offers were submitted and this work needs a responsible employee.",
    );
  await panel
    .getByRole("button", { name: "Confirm direct assignment" })
    .click();
  await expect(panel).toContainText("Agreed points: 12");
});
