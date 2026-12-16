// Spec 021, section 2: leaving the exam page. A person sits an exam with the
// default limit of 3, leaves the page three times (a short leave does not
// count), sees the blocking dialog each time and the forced-submit message;
// HR then finds the attempt in Results (chip and filter), on the answer sheet
// (exit block) and in the Assessments log. Every question here is synthetic.
import { test, expect, type Page } from "@playwright/test";
import crypto from "node:crypto";
import { asAdmin, employeeLogin, seed } from "../fixtures/api.ts";
import { signInAs } from "../fixtures/web.ts";

/**
 * Leave the exam page for `ms` and come back: the window loses focus, then
 * gets it again (the page sees the same events as switching to another app).
 * Resolves with the server's answer to the exit report.
 */
async function leaveFor(exam: Page, ms: number) {
  const reported = exam.waitForResponse(
    (res) =>
      res.url().includes("/exam-station/attempt/exits") &&
      res.request().method() === "POST",
  );
  await exam.evaluate(() => window.dispatchEvent(new Event("blur")));
  await exam.waitForTimeout(ms);
  await exam.evaluate(() => window.dispatchEvent(new Event("focus")));
  const res = await reported;
  return (await res.json()).data as {
    counted: boolean;
    seconds_away: number;
    used: number;
    limit: number | null;
    final_warning: boolean;
    forced: boolean;
  };
}

test("leaving the exam page: warnings, final warning, forced submit, and what HR sees", async ({
  page,
  browser,
}) => {
  test.setTimeout(300_000);
  const suffix = crypto.randomBytes(3).toString("hex").toUpperCase();
  const code = `EXT${suffix}`;
  const hr = await asAdmin("hr");
  const person = seed().employees.day;

  // A new exam starts as "count only"; HR sets the limit on Details below.
  let created = await hr.post("/assessments/bank", {
    code,
    title: `Synthetic exits ${suffix}`,
    track: "exam",
    assessment_kind: "exam",
  });
  expect(created.exam_exit_limit).toBeNull();
  created = await hr.patch(`/assessments/bank/${created.instrument_id}`, {
    expected_revision: created.revision,
    time_limit_minutes: 15,
  });
  await hr.put(`/assessments/bank/${created.instrument_id}/draft`, {
    expected_revision: created.current_version
      ? created.current_version.revision
      : 0,
    instructions: "Answer the question.",
    passages: [],
    items: [
      {
        original_id: "Q1",
        prompt: "Which number is even?",
        kind: "single_choice",
        choices: ["A", "B", "C", "D"].map((id, index) => ({
          id,
          text: `${index * 2 + 1}`,
        })),
      },
    ],
  });
  let detail = await hr.get(`/assessments/bank/${created.instrument_id}`);
  await hr.put(
    `/assessments/bank/${created.instrument_id}/versions/${detail.current_version.id}/keys`,
    {
      expected_revision: detail.current_version.revision,
      answer_keys: [{ item_id: "Q1", answer: "A", rationale: "" }],
    },
  );
  detail = await hr.get(`/assessments/bank/${created.instrument_id}`);
  const published = await hr.post(
    `/assessments/bank/${created.instrument_id}/publish`,
    {
      expected_revision: detail.current_version.revision,
    },
  );

  // The setting shows on the test's Details tab.
  await signInAs(page, "hr");
  await page.goto(`/assessments/bank/${created.instrument_id}`);
  await page.getByRole("tab", { name: "Details", exact: true }).click();
  const limitSelect = page.getByRole("combobox", {
    name: "Exits allowed before the exam is submitted",
  });
  await expect(limitSelect).toContainText("Count only, never submit");
  // HR chooses 3 exits deliberately.
  await limitSelect.click();
  await page.getByRole("option", { name: "3", exact: true }).click();
  await page.getByRole("button", { name: "Save details" }).click();
  await expect(page.getByText("Details saved.").first()).toBeVisible();
  await expect
    .poll(
      async () =>
        (await hr.get(`/assessments/bank/${created.instrument_id}`))
          .exam_exit_limit,
    )
    .toBe(3);

  const assign = {
    instrument_ids: [published.instrument_id],
    employee_ids: [person.id],
  };
  const preview = await hr.post(
    "/assessments/rules/bulk-assign/preview",
    assign,
  );
  await hr.post("/assessments/rules/bulk-assign", {
    ...assign,
    confirmed_reach: preview.reach,
    request_key: `e2e-exits-${suffix}`,
  });

  // HR reveals the code; the employee signs in at /exam with his portal session.
  await page.goto("/assessments/sessions");
  const ready = page
    .getByRole("row")
    .filter({ hasText: person.name })
    .filter({ hasText: published.title });
  await ready
    .getByRole("button", {
      name: `Reveal code for ${person.name}`,
      exact: true,
    })
    .click();
  const codeDialog = page.getByRole("dialog", {
    name: `Exam code for ${person.name}`,
  });
  const examCode = (
    await codeDialog.getByTestId("one-time-code").innerText()
  ).replace(/\s+/g, "");
  await codeDialog
    .getByRole("button", { name: "Done, hide the code", exact: true })
    .click();

  const context = await browser.newContext();
  const exam = await context.newPage();
  const token = await employeeLogin("day");
  await exam.addInitScript(
    (value) => sessionStorage.setItem("khaliduo.employee.auth", value),
    token,
  );
  await exam.goto("/employee?view=assessments");
  const readyCard = exam.getByRole("region", { name: "Ready to take" });
  await readyCard
    .getByRole("link", { name: "Take the exam", exact: true })
    .click();
  await expect(exam).toHaveURL(/\/exam$/);
  await exam
    .getByRole("textbox", { name: "Exam code", exact: true })
    .fill(examCode);
  await exam
    .getByRole("button", { name: "Show my exams", exact: true })
    .click();
  await exam
    .getByRole("button", { name: `Start ${published.title}`, exact: true })
    .click();

  // The rule and its required tick before Start.
  await expect(
    exam.getByText(
      "If you leave this page 3 times, your exam is submitted automatically.",
    ),
  ).toBeVisible();
  const tick = exam.getByRole("checkbox", {
    name: "I understand",
    exact: true,
  });
  await exam.getByRole("button", { name: "Start exam", exact: true }).click();
  await expect(
    exam.getByText("Tick “I understand” to start the exam."),
  ).toBeVisible();
  await expect(tick).toBeFocused();
  await tick.check();
  await exam.getByRole("button", { name: "Start exam", exact: true }).click();
  await exam.getByRole("radio").first().check();

  // A leave under 3 seconds is reported but not counted: no dialog.
  const short = await leaveFor(exam, 500);
  expect(short.counted).toBe(false);
  await expect(exam.getByRole("alertdialog")).toHaveCount(0);

  // First counted exit.
  const first = await leaveFor(exam, 3_600);
  expect(first).toMatchObject({
    counted: true,
    used: 1,
    limit: 3,
    final_warning: false,
  });
  let warning = exam.getByRole("alertdialog", {
    name: "You left the exam page.",
  });
  await expect(warning).toBeVisible();
  await expect(warning).toContainText(
    "Exits used: 1 of 3. After 3 your exam will be submitted automatically.",
  );
  await expect(warning).toContainText(/You were away for \d+ seconds\./);
  await expect(warning).not.toContainText("This is your final warning.");
  const proceed = warning.getByRole("button", {
    name: "Continue",
    exact: true,
  });
  await expect(proceed).toBeFocused();
  // Focus stays inside the dialog.
  await exam.keyboard.press("Tab");
  await expect(proceed).toBeFocused();
  // The timer keeps running behind it.
  await expect(exam.getByRole("timer")).toBeVisible();
  await proceed.click();
  await expect(warning).toHaveCount(0);

  // Second counted exit: the final warning.
  const second = await leaveFor(exam, 3_600);
  expect(second).toMatchObject({ counted: true, used: 2, final_warning: true });
  warning = exam.getByRole("alertdialog", { name: "You left the exam page." });
  await expect(warning).toContainText("Exits used: 2 of 3.");
  await expect(warning).toContainText("This is your final warning.");
  await warning.getByRole("button", { name: "Continue", exact: true }).click();

  // Third: the server submits the exam.
  const third = await leaveFor(exam, 3_600);
  expect(third).toMatchObject({ counted: true, used: 3, forced: true });
  await expect(
    exam.getByText(
      "Your exam was submitted because you left the exam page 3 times.",
    ),
  ).toBeVisible();
  await expect(
    exam.getByRole("heading", { name: "Your exam is submitted" }),
  ).toBeVisible();
  // It cannot be reopened.
  await exam
    .getByRole("button", { name: "Back to my exams", exact: true })
    .click();
  await expect(
    exam.getByRole("button", { name: `Start ${published.title}`, exact: true }),
  ).toHaveCount(0);
  await context.close();

  // HR: the attempt is force-submitted, in the API and on the Results page.
  type Row = {
    attempt_id: string;
    submit_reason: string | null;
    forced: boolean;
  };
  const forcedUrl = `/assessments/results?submit_reason=forced&instrument_id=${published.instrument_id}`;
  await expect
    .poll(async () => ((await hr.get(forcedUrl)) as Row[]).length, {
      timeout: 30_000,
    })
    .toBe(1);
  const row = ((await hr.get(forcedUrl)) as Row[])[0];
  expect(row).toMatchObject({ submit_reason: "forced", forced: true });

  await page.goto("/assessments/results?submit_reason=forced");
  const resultRow = page.getByRole("row").filter({ hasText: published.title });
  await expect(resultRow).toHaveCount(1);
  await expect(
    // The chip also carries screen-reader text explaining it.
    resultRow.getByText(/^Force-submitted/).first(),
  ).toBeVisible();

  // The answer sheet lists each exit with its times and whether it counted.
  await page.goto(`/assessments/results/answers/${row.attempt_id}`);
  const block = page.getByRole("region", { name: "Leaving the exam page" });
  await expect(block).toBeVisible();
  await expect(block).toContainText("Forced: left the exam page");
  await expect(block.getByRole("row")).toHaveCount(5); // header + four exits
  const exits = await hr.get(`/assessments/attempts/${row.attempt_id}/answers`);
  expect(exits.exit_log.limit).toBe(3);
  expect(exits.exit_log.acknowledged_at).toBeTruthy();
  expect(exits.exit_log.exits).toHaveLength(4);
  expect(
    exits.exit_log.exits.filter((exit: { counted: boolean }) => exit.counted),
  ).toHaveLength(3);

  // The Assessments log has the three exits and the forced submit.
  const timeline = await hr.status(
    "GET",
    `/assessments/logs/attempts/${row.attempt_id}/timeline`,
  );
  expect(timeline).toBe(200);
  {
    const body = (await hr.get(
      `/assessments/logs/attempts/${row.attempt_id}/timeline`,
    )) as { items: { event_type?: string; details?: { reason?: string } }[] };
    const submitted = body.items.find(
      (event) => event.event_type === "exam_submitted",
    );
    expect(submitted?.details?.reason).toBe("forced");
    expect(
      body.items.filter((event) => event.event_type === "exam_exit").length,
    ).toBeGreaterThanOrEqual(3);
  }
});
