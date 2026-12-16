// Spec 013 employee assessments: end-to-end journeys through the real screens.
// Setup that is not the point of a journey (publishing a synthetic test) uses
// the same HTTP API the screens use. Every question and key here is synthetic.
import { test, expect, type Page, type Browser } from "@playwright/test";
import crypto from "node:crypto";
import {
  asAdmin,
  employeeLogin,
  seed,
  type AdminApi,
} from "../fixtures/api.ts";
import { signInAs, watchPage } from "../fixtures/web.ts";
import {
  closeSurveyWindowNow,
  confirmCapturePauseAsDesktop,
  openSurveyWindowNow,
} from "../fixtures/db.ts";

const KEYS: Record<string, string> = { Q1: "B", Q2: "D" };

function choice(identity: string) {
  return {
    original_id: identity,
    prompt: `Synthetic question ${identity}`,
    kind: "single_choice",
    section: "Logic",
    choices: ["A", "B", "C", "D"].map((id) => ({ id, text: `Option ${id}` })),
  };
}

/** Publish a two-question controlled exam (taken at /exam) through the bank API. */
async function publishExam(
  hr: AdminApi,
  code: string,
  level: number,
  subjectId: string,
) {
  let test = await hr.post("/assessments/bank", {
    code,
    title: `Synthetic ${code}`,
    track: "exam",
    assessment_kind: "exam",
  });
  test = await hr.patch(`/assessments/bank/${test.instrument_id}`, {
    expected_revision: test.revision,
    time_limit_minutes: 20,
    subject_id: subjectId,
    level,
  });
  test = await hr.put(`/assessments/bank/${test.instrument_id}/draft`, {
    expected_revision: test.current_version ? test.current_version.revision : 0,
    instructions: "Answer every question.",
    passages: [],
    items: [choice("Q1"), choice("Q2")],
  });
  const version = test.current_version;
  await hr.put(
    `/assessments/bank/${test.instrument_id}/versions/${version.id}/keys`,
    {
      expected_revision: version.revision,
      answer_keys: Object.entries(KEYS).map(([item_id, answer]) => ({
        item_id,
        answer,
        rationale: "",
      })),
    },
  );
  test = await hr.get(`/assessments/bank/${test.instrument_id}`);
  return hr.post(`/assessments/bank/${test.instrument_id}/publish`, {
    expected_revision: test.current_version.revision,
  });
}

async function employeePage(browser: Browser, key: "day" | "late" | "other") {
  const context = await browser.newContext();
  const page = await context.newPage();
  const token = await employeeLogin(key);
  await page.addInitScript(
    (value) => sessionStorage.setItem("khaliduo.employee.auth", value),
    token,
  );
  return page;
}

async function openMyAssessments(page: Page) {
  await page.goto("/employee?view=assessments");
  await expect(
    page.getByRole("navigation", { name: "My assessments sections" }),
  ).toBeVisible();
}

test("exam journey: request, leader then HR approval, one HR code at /exam, automatic result, next level", async ({
  page,
  browser,
}) => {
  test.setTimeout(300_000);
  const suffix = crypto.randomBytes(3).toString("hex").toUpperCase();
  const hr = await asAdmin("hr");
  const subject = await hr.post("/assessments/subjects", {
    code: `PY${suffix}`,
    name: `Python ${suffix}`,
  });
  const one = await publishExam(hr, `PY${suffix}-1`, 1, subject.id);
  const two = await publishExam(hr, `PY${suffix}-2`, 2, subject.id);
  // Part C: who gets a test is an assignment rule; both levels are on request for team A.
  for (const exam of [one, two]) {
    await hr.post("/assessments/rules", {
      instrument_id: exam.instrument_id,
      audience: {
        include: [
          { conditions: [{ type: "teams", team_ids: [seed().teams.a.id] }] },
        ],
        exclude: [],
      },
      delivery: "on_request",
      request_key: `e2e-rule-${suffix}-${exam.instrument_id}`.slice(0, 80),
    });
  }
  const person = seed().employees.day;

  // E: the employee asks for level 1; level 2 is locked behind it.
  const employee = await employeePage(browser, "day");
  const employeeWatch = watchPage(employee);
  await openMyAssessments(employee);
  await employee
    .getByRole("button", { name: /^Exams/ })
    .first()
    .click();
  await employee
    .getByRole("checkbox", { name: `${one.title} level 1` })
    .check();
  await employee
    .getByRole("button", { name: "Send for approval", exact: true })
    .click();
  await employee
    .getByRole("dialog")
    .getByRole("button", { name: "Send for approval", exact: true })
    .click();
  await expect(
    employee.getByText("Request sent for approval.").first(),
  ).toBeVisible();
  await employee
    .getByRole("button", { name: "See my requests", exact: true })
    .click();
  await expect(
    employee.getByText(/waiting for your team leader/i).first(),
  ).toBeVisible();

  // L1: the team leader approves.
  await signInAs(page, "lead");
  await page.goto("/assessments/requests");
  const leaderRow = page.getByRole("row").filter({ hasText: one.title });
  await leaderRow.getByRole("button", { name: /^Approve/ }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: /^Approve/ })
    .click();
  await expect(leaderRow).toHaveCount(0);

  // H1: HR approves.
  const hrContext = await browser.newContext();
  const hrPage = await hrContext.newPage();
  await signInAs(hrPage, "hr");
  await hrPage.goto("/assessments/requests");
  const hrRow = hrPage.getByRole("row").filter({ hasText: one.title });
  await hrRow.getByRole("button", { name: /^Approve/ }).click();
  await hrPage
    .getByRole("dialog")
    .getByRole("button", { name: /^Approve/ })
    .click();
  await expect(hrRow).toHaveCount(0);

  // Spec 015: no exam devices. The Exam devices section is gone from the admin.
  await hrPage.goto("/assessments/sessions");
  await expect(
    hrPage.getByRole("heading", { name: "Codes & sessions", exact: true }),
  ).toBeVisible();
  await expect(
    hrPage.getByRole("link", { name: "Exam devices", exact: true }),
  ).toHaveCount(0);
  await expect(
    hrPage.getByRole("heading", {
      name: "Exams open at one link, in any browser",
      exact: true,
    }),
  ).toBeVisible();

  // E: the approved exam is under Ready to take; Take the exam opens /exam in the
  // same tab, already signed in with the portal session (no password typed).
  await openMyAssessments(employee);
  const readyCard = employee.getByRole("region", { name: "Ready to take" });
  await expect(readyCard).toContainText(one.title);
  await readyCard
    .getByRole("link", { name: "Take the exam", exact: true })
    .click();
  await expect(employee).toHaveURL(/\/exam$/);
  const exam = employee;
  // Signed in, but nothing opens without HR's code.
  await expect(
    exam.getByRole("textbox", { name: "Exam code", exact: true }),
  ).toBeVisible();
  await expect(exam.getByLabel("Password", { exact: true })).toHaveCount(0);

  // H2: HR reveals one code for this person; it lists the exam it opens (shown once).
  const ready = hrPage
    .getByRole("row")
    .filter({ hasText: person.name })
    .filter({ hasText: one.title });
  await ready
    .getByRole("button", {
      name: `Reveal code for ${person.name}`,
      exact: true,
    })
    .click();
  const codeDialog = hrPage.getByRole("dialog", {
    name: `Exam code for ${person.name}`,
  });
  await expect(
    codeDialog.getByRole("list", { name: "Exams this code opens" }),
  ).toContainText(one.title);
  const code = (
    await codeDialog.getByTestId("one-time-code").innerText()
  ).replace(/\s+/g, "");
  expect(code).toMatch(/^[A-Z0-9]{4}-?[A-Z0-9]{4}$/);
  await codeDialog
    .getByRole("button", { name: "Done, hide the code", exact: true })
    .click();
  await expect(hrPage.getByTestId("one-time-code")).toHaveCount(0);

  // X2: the code, then the list of exams it opens.
  await exam
    .getByRole("textbox", { name: "Exam code", exact: true })
    .fill(code);
  await exam
    .getByRole("button", { name: "Show my exams", exact: true })
    .click();
  await expect(
    exam.getByRole("button", { name: `Start ${one.title}`, exact: true }),
  ).toBeVisible();

  // HR sees the open session (one per person) with the exams left.
  await hrPage.reload();
  const closeButton = hrPage.getByRole("button", {
    name: `Close session of ${person.name}`,
    exact: true,
  });
  const session = hrPage.getByRole("row").filter({ has: closeButton });
  await expect(session).toContainText("1 exam left");
  await expect(session).toContainText("Employee");

  // X3: open the exam from the list, confirm details and start.
  await exam
    .getByRole("button", { name: `Start ${one.title}`, exact: true })
    .click();
  await expect(exam.getByRole("heading", { name: one.title })).toBeVisible();
  // Spec 021: new tests are "count only", so there is no "I understand" step.
  await expect(
    exam.getByRole("checkbox", { name: "I understand", exact: true }),
  ).toHaveCount(0);
  await exam.getByRole("button", { name: "Start exam", exact: true }).click();

  // X4: answer both questions correctly, then review and submit.
  for (const [index, answer] of Object.values(KEYS).entries()) {
    await expect(
      exam.getByText(`Synthetic question Q${index + 1}`),
    ).toBeVisible();
    await exam
      .getByRole("radio", { name: new RegExp(`Option ${answer}`) })
      .check();
    if (index === 0)
      await exam.getByRole("button", { name: "Next", exact: true }).click();
  }
  await expect(exam.getByText("Saved", { exact: false }).first()).toBeVisible();

  // Reloading the page keeps him signed in and in the running exam, answers kept.
  exam.once("dialog", (dialog) => void dialog.accept());
  await exam.reload();
  await expect(
    exam.getByRole("textbox", { name: "Email", exact: true }),
  ).toHaveCount(0);
  await expect(
    exam.getByRole("button", { name: "Review and submit", exact: true }).last(),
  ).toBeVisible();
  await expect(exam.getByRole("radio", { checked: true })).toHaveCount(1);

  await exam
    .getByRole("button", { name: "Review and submit", exact: true })
    .last()
    .click();
  await exam.getByRole("button", { name: "Submit exam", exact: true }).click();
  await exam
    .getByRole("alertdialog")
    .getByRole("button", { name: "Yes, submit", exact: true })
    .click();

  // X5: finished; no score or key on the exam page.
  await expect(
    exam.getByRole("button", { name: `Start ${one.title}`, exact: true }),
  ).toHaveCount(0);
  await expect(exam.getByText(/10(\.0)?\s*\/\s*10/)).toHaveCount(0);
  await expect(
    exam.getByText(/Option B is correct|correct answer/i),
  ).toHaveCount(0);

  // E: result released automatically, level 2 opened.
  await openMyAssessments(employee);
  await employee
    .getByRole("button", { name: /^Results/ })
    .first()
    .click();
  await expect(employee.getByText(/10(\.0)?\s*\/\s*10/).first()).toBeVisible();
  await expect(employee.getByText(/passed/i).first()).toBeVisible();
  await employee
    .getByRole("button", { name: /^Exams/ })
    .first()
    .click();
  await expect(
    employee.getByRole("checkbox", { name: `${two.title} level 2` }),
  ).toBeEnabled();

  // The code was one-use and the list is done: nothing is left waiting for a code.
  await hrPage.reload();
  await expect(
    hrPage.getByRole("button", {
      name: `Reveal code for ${person.name}`,
      exact: true,
    }),
  ).toHaveCount(0);
  // The answer sheet shows HR the leave-page line (no warning, no penalty).
  const results = (await hr.get(
    `/assessments/results?employee_id=${person.id}&page_size=50`,
  )) as { attempt_id: string; exam: { title: string } }[];
  const attempt = results.find((row) => row.exam.title === one.title);
  expect(attempt).toBeTruthy();
  await hrPage.goto(`/assessments/results/answers/${attempt!.attempt_id}`);
  await expect(
    hrPage.getByRole("article").getByTestId("left-exam-page"),
  ).toHaveText(
    /^(Did not leave the exam page|Left the exam page (once|\d+ times), .+ in total)$/,
  );
  await employeeWatch.assertClean();
});

function scale(identity: string, section: string) {
  return {
    original_id: identity,
    prompt: `Synthetic statement ${identity}`,
    kind: "scale",
    section,
    scale_min: 1,
    scale_max: 10,
    scale_labels: { min: "Not at all", max: "Completely" },
  };
}

/** Publish an open-track paper (no keys: scored by section mean). */
async function publishOpen(hr: AdminApi, code: string, kind: string) {
  let test = await hr.post("/assessments/bank", {
    code,
    title: `Synthetic ${code}`,
    track: "open",
    assessment_kind: kind,
  });
  test = await hr.put(`/assessments/bank/${test.instrument_id}/draft`, {
    expected_revision: test.current_version ? test.current_version.revision : 0,
    instructions: "There are no right answers.",
    passages: [],
    items: [scale("S1", "Clarity"), scale("S2", "Clarity")],
  });
  test = await hr.get(`/assessments/bank/${test.instrument_id}`);
  return hr.post(`/assessments/bank/${test.instrument_id}/publish`, {
    expected_revision: test.current_version.revision,
  });
}

test("open questionnaire: HR rolls it out, the employee answers on his own device, HR sees the result", async ({
  page,
  browser,
}) => {
  test.setTimeout(240_000);
  const suffix = crypto.randomBytes(3).toString("hex").toUpperCase();
  const hr = await asAdmin("hr");
  const paper = await publishOpen(hr, `QN${suffix}`, "questionnaire");

  // H8: roll out from the schedule screen.
  await signInAs(page, "hr");
  await page.goto("/assessments/schedule");
  await page.getByRole("button", { name: "Roll out", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Roll out a paper" });
  await dialog.getByRole("combobox", { name: "Type" }).click();
  await page.getByRole("option", { name: /Questionnaire/ }).click();
  await dialog.getByRole("combobox", { name: "Published paper" }).click();
  await page.getByRole("option", { name: new RegExp(paper.title) }).click();
  await dialog.getByLabel("Title employees see").fill(`Team pulse ${suffix}`);
  const closes = new Date(Date.now() + 7 * 86_400_000)
    .toISOString()
    .slice(0, 10);
  await dialog.getByLabel("Closes on").fill(closes);
  await dialog.getByRole("button", { name: "Roll out", exact: true }).click();
  await expect(page.getByText(`Team pulse ${suffix}`).first()).toBeVisible();

  // E: the employee answers it in the portal.
  const employee = await employeePage(browser, "late");
  const watch = watchPage(employee);
  await openMyAssessments(employee);
  await employee
    .getByRole("listitem")
    .filter({ hasText: `Team pulse ${suffix}` })
    .getByRole("button", { name: /^Open/ })
    .click();
  await expect(
    employee.getByRole("button", { name: "Start", exact: true }),
  ).toBeDisabled();
  await employee.getByRole("checkbox", { name: /agree to take part/ }).check();
  const linked = employee.getByRole("checkbox", {
    name: /linked to my profile/,
  });
  if (await linked.count()) await linked.check();
  await employee.getByRole("button", { name: "Start", exact: true }).click();
  for (const identity of ["S1", "S2"]) {
    const question = employee.getByRole("radiogroup", {
      name: `Synthetic statement ${identity}`,
    });
    await question.getByRole("radio", { name: "8", exact: true }).check();
    if (identity === "S1")
      await employee.getByRole("button", { name: "Next", exact: true }).click();
  }
  await employee
    .getByRole("button", { name: "Check and submit", exact: true })
    .click();
  await employee.getByRole("button", { name: "Submit", exact: true }).click();
  await employee
    .getByRole("button", { name: "Yes, submit", exact: true })
    .click();
  await expect(
    employee.getByText(
      "Your answers are submitted and can no longer be changed.",
    ),
  ).toBeVisible();
  await watch.assertClean();

  // H9: HR sees the open-track result (section score only, never answers).
  await page.goto("/assessments/results");
  const row = page
    .getByRole("row")
    .filter({ hasText: seed().employees.late.name })
    .filter({ hasText: paper.title });
  await expect(row).toBeVisible();
  await expect(row.getByText(/Submitted/)).toBeVisible();
});

test("staff survey: anonymous answers, screenshots paused while it is open, counts only for HR", async ({
  page,
  browser,
}) => {
  test.setTimeout(240_000);
  const hr = await asAdmin("hr");
  // The staff survey uses the KBC questionnaire codes; reuse it on a reused stack.
  const existing = (await hr.get(
    "/assessments/bank?search=JS&kind=staff_survey",
  )) as {
    instrument_id: string;
    code: string;
  }[];
  const survey =
    existing.find((row) => row.code === "JS") ??
    (await publishOpen(hr, "JS", "staff_survey"));
  const settings = await hr.get("/assessments/schedule/survey");
  await hr.put("/assessments/schedule/survey", {
    enabled: true,
    notice_text: settings.default_notice,
    instrument_ids: [survey.instrument_id],
  });
  openSurveyWindowNow(seed().companyId);

  const employee = await employeePage(browser, "day");
  const watch = watchPage(employee);
  const pauses: string[] = [];
  employee.on("request", (request) => {
    if (request.url().includes("/employee-portal/assessments/capture-pause"))
      pauses.push(request.method());
  });
  const surveyPayloads: string[] = [];
  employee.on("request", (request) => {
    if (
      request.method() === "POST" &&
      request.url().includes("/survey/current/responses")
    )
      surveyPayloads.push(request.postData() ?? "");
  });
  await openMyAssessments(employee);
  await employee
    .getByRole("listitem")
    .filter({ hasText: "Monthly staff survey" })
    .getByRole("button", { name: /^Open/ })
    .click();
  await expect(
    employee.getByText(/does not store your name/i).first(),
  ).toBeVisible();
  await expect.poll(() => pauses.includes("POST")).toBe(true);
  // Questions wait until his desktop confirms the pause; act as the desktop.
  // (repeated: the pause row may not be committed when the request is seen).
  const firstQuestion = employee.getByRole("radiogroup", {
    name: "Synthetic statement S1",
  });
  await expect
    .poll(
      async () => {
        confirmCapturePauseAsDesktop(seed().employees.day.id);
        return firstQuestion.isVisible();
      },
      { timeout: 20_000 },
    )
    .toBe(true);
  for (const identity of ["S1", "S2"]) {
    const question = employee.getByRole("radiogroup", {
      name: `Synthetic statement ${identity}`,
    });
    await question.getByRole("radio", { name: "7", exact: true }).check();
  }
  await employee
    .getByRole("button", { name: "Send my answers", exact: true })
    .click();
  await expect(employee.getByText(/thank you/i).first()).toBeVisible();
  await expect.poll(() => pauses.includes("DELETE")).toBe(true);
  expect(surveyPayloads.join("")).not.toContain(seed().employees.day.id);
  expect(surveyPayloads.join("")).not.toContain(seed().employees.day.email);
  await watch.assertClean();

  // HR sees "1 answered of N eligible", never who.
  await signInAs(page, "hr");
  await page.goto("/assessments/schedule");
  await expect(
    page.getByText(/1 answered of \d+ eligible/).first(),
  ).toBeVisible();
  await expect(page.getByText(seed().employees.day.name)).toHaveCount(0);

  // Results are live; after closing, insights still show the response count next to figures.
  closeSurveyWindowNow(seed().companyId);
  await page.goto("/assessments/insights");
  await expect(page.getByText(/read with care/i).first()).toBeVisible();
});

test("team leader writes, previews and publishes his own test in the editor", async ({
  page,
}) => {
  test.setTimeout(180_000);
  const suffix = crypto.randomBytes(3).toString("hex").toUpperCase();
  await signInAs(page, "lead");
  await page.goto("/assessments/bank");
  await page.getByRole("button", { name: /New test/ }).click();
  const create = page.getByRole("dialog");
  await create.getByLabel("Code").fill(`LD${suffix}`);
  await create.getByLabel("Title").fill(`Leader test ${suffix}`);
  await create.getByRole("button", { name: /^Create/ }).click();
  await expect(
    page.getByRole("heading", { name: `Leader test ${suffix}` }),
  ).toBeVisible();

  await page.getByRole("tab", { name: "Details" }).click();
  await page.getByLabel("Time limit (minutes)").fill("15");
  await page.getByRole("button", { name: "Save details", exact: true }).click();
  await expect(page.getByText("An exam needs a time limit.")).toHaveCount(0);

  await page.getByRole("tab", { name: /^Questions/ }).click();
  await page.getByRole("button", { name: "Add question", exact: true }).click();
  await page.getByLabel("Question (English)").fill("Synthetic leader question");
  for (const [index, letter] of ["A", "B", "C", "D"].entries()) {
    await page
      .getByLabel(`Option ${letter} in English`)
      .fill(`Choice ${index + 1}`);
  }
  await page.getByRole("button", { name: "Save draft", exact: true }).click();
  await expect(page.getByRole("tab", { name: "Questions (1)" })).toBeVisible();

  await page.getByRole("tab", { name: "Answer keys" }).click();
  // Spec 020: a choice key is picked from the question's own letters.
  await page.getByRole("combobox", { name: "Answer for Q1" }).click();
  await page.getByRole("option", { name: "Option C" }).click();
  await page
    .getByRole("button", { name: "Save keys and guides", exact: true })
    .click();
  await expect(page.getByText(/answer keys incomplete/)).toHaveCount(0);

  await page.getByRole("tab", { name: "Preview as employee" }).click();
  await expect(page.getByText("Synthetic leader question")).toBeVisible();
  await expect(page.getByText("Choice 3")).toBeVisible();

  await page.getByRole("button", { name: "Publish", exact: true }).click();
  const confirm = page.getByRole("dialog", { name: "Publish this version?" });
  await confirm.getByRole("button", { name: "Publish", exact: true }).click();
  await expect(page.getByText(/Published/).first()).toBeVisible();
});

test("spreadsheet import makes a draft with its problems list", async ({
  page,
}) => {
  test.setTimeout(180_000);
  const suffix = crypto.randomBytes(3).toString("hex").toUpperCase();
  const csv = [
    "item_id,section,kind,prompt,choice_a,choice_b,choice_c,choice_d,answer",
    "Q1,Logic,single_choice,Synthetic imported question 1,One,Two,Three,Four,B",
    "Q2,Logic,single_choice,Synthetic imported question 2,One,Two,Three,Four,",
  ].join("\n");
  await signInAs(page, "hr");
  await page.goto("/assessments/import");
  await page.getByLabel("Code").first().fill(`IM${suffix}`);
  await page.getByLabel("Title").first().fill(`Imported ${suffix}`);
  await page
    .locator('input[type="file"]')
    .first()
    .setInputFiles({
      name: "questions.csv",
      mimeType: "text/csv",
      buffer: Buffer.from(csv, "utf8"),
    });
  // Choosing the file imports it; the result names the draft and its problems.
  await expect(
    page.getByRole("heading", { name: /^Draft created from questions\.csv/ }),
  ).toBeVisible();
  await expect(
    page.getByText("This question has no answer key."),
  ).toBeVisible();
  await page.getByRole("link", { name: "Open the draft", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: `Imported ${suffix}` }),
  ).toBeVisible();
  await expect(page.getByRole("tab", { name: "Questions (2)" })).toBeVisible();
});

test("development plan: the leader generates, edits and publishes; the employee reads it", async ({
  page,
  browser,
}) => {
  test.setTimeout(180_000);
  // On demand for a team member with no plan queued yet; the stub stands in for OpenAI.
  const member = seed().employees.late;
  await signInAs(page, "lead");
  await page.goto("/assessments/plans");
  await page
    .getByRole("combobox", { name: "Employee to generate for" })
    .click();
  await page.getByRole("option", { name: member.name, exact: true }).click();
  await page.getByRole("button", { name: "Generate now", exact: true }).click();
  const row = page.getByRole("row").filter({ hasText: member.name });
  await row.getByRole("button", { name: "Review", exact: true }).click();
  const editor = page.getByRole("dialog");
  await expect(editor.getByLabel("Summary")).toHaveValue(
    "This month focuses on one clear next step.",
  );
  await editor.getByLabel("Summary").fill("Edited summary for this month.");
  await editor
    .getByRole("button", { name: "Save changes", exact: true })
    .click();
  await editor
    .getByRole("button", { name: "Publish to employee", exact: true })
    .click();
  // Publishing closes the editor (with a brief toast); the row then shows the plan as
  // published, and reopening it shows the read-only state.
  await expect(editor).toHaveCount(0);
  await expect(row.getByText("Published", { exact: true })).toBeVisible();
  await row.getByRole("button", { name: "View", exact: true }).click();
  await expect(
    page
      .getByRole("dialog")
      .getByText("Published plans are read-only", { exact: false }),
  ).toBeVisible();
  await expect(
    page
      .getByRole("dialog")
      .getByRole("button", { name: "Publish to employee" }),
  ).toHaveCount(0);

  const employee = await employeePage(browser, "late");
  await openMyAssessments(employee);
  await employee
    .getByRole("button", { name: "Development plan", exact: true })
    .click();
  await expect(
    employee.getByText("Edited summary for this month."),
  ).toBeVisible();
  await expect(employee.getByText("Stub plan for tests.")).toHaveCount(0);
});
