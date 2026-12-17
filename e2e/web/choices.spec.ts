// Spec 020: an 8-option letter-only picture question is built in the editor,
// sat at /exam as letter buttons, and HR corrects its mark on the answer sheet.
// Every question, key and picture here is synthetic.
import { test, expect } from "@playwright/test";
import crypto from "node:crypto";
import { asAdmin, employeeLogin, seed } from "../fixtures/api.ts";
import { signInAs } from "../fixtures/web.ts";

// A 1x1 PNG: the "picture that shows the options".
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);
const LETTERS = ["A", "B", "C", "D", "E", "F", "G", "H"];

test("8-option picture question: built in the editor, sat as letter buttons, mark corrected by HR", async ({
  page,
  browser,
}) => {
  test.setTimeout(300_000);
  const suffix = crypto.randomBytes(3).toString("hex").toUpperCase();
  const code = `FIG${suffix}`;
  const hr = await asAdmin("hr");
  const person = seed().employees.day;

  // A draft exam with one ordinary four-option question to start from.
  let created = await hr.post("/assessments/bank", {
    code,
    title: `Synthetic figures ${suffix}`,
    track: "exam",
    assessment_kind: "exam",
  });
  created = await hr.patch(`/assessments/bank/${created.instrument_id}`, {
    expected_revision: created.revision,
    time_limit_minutes: 10,
  });
  // Spec 020: exams show section names by default.
  expect(created.show_sections).toBe(true);
  await hr.put(`/assessments/bank/${created.instrument_id}/draft`, {
    expected_revision: created.current_version
      ? created.current_version.revision
      : 0,
    instructions: "Pick the figure that completes the pattern.",
    passages: [],
    items: [
      {
        original_id: "Q1",
        prompt: "Which figure completes the pattern?",
        kind: "single_choice",
        section: "Figures",
        choices: ["A", "B", "C", "D"].map((id) => ({
          id,
          text: `Figure ${id}`,
        })),
      },
    ],
  });

  // HR builds the 8-option, letter-only question in the editor.
  await signInAs(page, "hr");
  await page.goto(`/assessments/bank/${created.instrument_id}`);
  await page.getByRole("tab", { name: /^Questions/ }).click();
  for (let count = 4; count < 8; count += 1) {
    await page.getByRole("button", { name: "Add option", exact: true }).click();
  }
  await expect(
    page.getByRole("button", { name: "Add option", exact: true }),
  ).toBeDisabled();
  for (const letter of LETTERS) {
    await page
      .getByRole("textbox", {
        name: `Option ${letter} in English`,
        exact: true,
      })
      .fill("");
  }
  // Letter-only options without a picture are a blocker until the picture is added.
  await expect(
    page.getByText(/Options without text need a picture/).first(),
  ).toBeVisible();
  await page
    .locator('input[type="file"]')
    .first()
    .setInputFiles({ name: "figures.png", mimeType: "image/png", buffer: PNG });
  await expect(
    page.getByRole("button", { name: "Remove image" }).first(),
  ).toBeVisible();
  await page.getByRole("button", { name: "Save draft", exact: true }).click();
  await expect(
    page.getByText(/Options without text need a picture/),
  ).toHaveCount(0);
  // Saving also lets the keys follow their options; wait for that to finish.
  await expect(page.getByText("Draft saved.").first()).toBeVisible();
  await page.waitForLoadState("networkidle");

  // The key is G; publish (setup through the same API the Answer keys tab uses).
  let test1 = await hr.get(`/assessments/bank/${created.instrument_id}`);
  const version = test1.current_version;
  const item = version.items[0];
  expect(item.choices.map((choice: { id: string }) => choice.id)).toEqual(
    LETTERS,
  );
  expect(
    item.choices.every((choice: { text: string }) => choice.text === ""),
  ).toBe(true);
  expect(item.stimulus_asset_id).toBeTruthy();
  await hr.put(
    `/assessments/bank/${created.instrument_id}/versions/${version.id}/keys`,
    {
      expected_revision: version.revision,
      answer_keys: [{ item_id: item.original_id, answer: "G", rationale: "" }],
    },
  );
  test1 = await hr.get(`/assessments/bank/${created.instrument_id}`);
  const published = await hr.post(
    `/assessments/bank/${created.instrument_id}/publish`,
    {
      expected_revision: test1.current_version.revision,
    },
  );

  // Assigned straight to the employee (spec 015 bulk assignment).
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
    request_key: `e2e-fig-${suffix}`,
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
  await expect(readyCard).toContainText(published.title);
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
  // Spec 021: new tests are "count only", so there is no "I understand" step.
  await expect(
    exam.getByRole("checkbox", { name: "I understand", exact: true }),
  ).toHaveCount(0);
  await exam.getByRole("button", { name: "Start exam", exact: true }).click();

  // Letter-only options: one row of eight large letter buttons, A to H.
  const radios = exam.getByRole("radio");
  await expect(radios).toHaveCount(8);
  for (const letter of LETTERS) {
    await expect(
      exam.getByRole("radio", { name: `Choice ${letter}`, exact: true }),
    ).toBeVisible();
  }
  const first = await exam
    .getByRole("radio", { name: "Choice A", exact: true })
    .boundingBox();
  const last = await exam
    .getByRole("radio", { name: "Choice H", exact: true })
    .boundingBox();
  expect(Math.abs((first?.y ?? 0) - (last?.y ?? 1))).toBeLessThan(4);
  // The section name shows for an exam (show_sections on).
  await expect(exam.getByText("Figures").first()).toBeVisible();
  await exam.getByRole("radio", { name: "Choice C", exact: true }).check();
  await exam
    .getByRole("button", { name: "Review and submit", exact: true })
    .last()
    .click();
  await exam.getByRole("button", { name: "Submit exam", exact: true }).click();
  await exam
    .getByRole("alertdialog")
    .getByRole("button", { name: "Yes, submit", exact: true })
    .click();
  await expect(
    exam.getByRole("button", { name: `Start ${published.title}`, exact: true }),
  ).toHaveCount(0);

  // The released result is 0/10; HR corrects the mark with a reason.
  type Row = { attempt_id: string; score_total: number | null };
  const resultsUrl = `/assessments/results?employee_id=${person.id}&instrument_id=${published.instrument_id}`;
  await expect
    .poll(async () => ((await hr.get(resultsUrl)) as Row[]).length, {
      timeout: 30_000,
    })
    .toBe(1);
  const attempt = ((await hr.get(resultsUrl)) as Row[])[0];
  expect(Number(attempt.score_total)).toBe(0);
  await page.goto(`/assessments/results/answers/${attempt.attempt_id}`);
  await page
    .getByRole("button", { name: "Correct marks", exact: true })
    .click();
  const mark = page.getByRole("textbox", {
    name: "Mark (1 is right, 0 is wrong)",
    exact: true,
  });
  await mark.fill("1");
  await page
    .getByLabel(/Reason for the correction/)
    .fill("The printed figure C was ambiguous.");
  await page
    .getByRole("button", { name: "Save corrections", exact: true })
    .click();
  await expect(
    page.getByText(/Corrected on \d{2}\/\d{2}\/\d{4}/).first(),
  ).toBeVisible();

  const after = (await hr.get(resultsUrl)) as Row[];
  expect(Number(after[0].score_total)).toBe(10);
  const history = (await hr.get(
    `/assessments/attempts/${attempt.attempt_id}/corrections`,
  )) as {
    old_mark: number;
    new_mark: number;
    reason: string;
  }[];
  expect(history).toHaveLength(1);
  expect(Number(history[0].new_mark)).toBe(1);

  // Never shown to anyone but HR: a team leader is refused.
  const lead = await asAdmin("lead");
  expect(
    await lead.status(
      "GET",
      `/assessments/attempts/${attempt.attempt_id}/corrections`,
    ),
  ).toBe(403);
  await context.close();
});
