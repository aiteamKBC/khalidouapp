// Spec 014/015 candidate assessments: browser journeys through the real screens.
// Written for the owner to run; every person, question and key is synthetic.
//
// Journey (spec 015, no exam devices and no candidate code): HR adds a
// candidate (one-time password); he signs in at /exam with email and password
// in any browser, sees his list and takes two exams, seeing only "Thank you";
// HR resets his password, which ends his session and refuses the old one; HR
// marks him not hired and sign-in is then refused.
import { test, expect, type Browser, type Page } from "@playwright/test";
import crypto from "node:crypto";
import { asAdmin, seed, type AdminApi } from "../fixtures/api.ts";
import { signInAs, watchPage } from "../fixtures/web.ts";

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

/** A plain browser at /exam: no admin or portal session, no device registration. */
async function examPage(browser: Browser): Promise<Page> {
  const context = await browser.newContext({
    viewport: { width: 1366, height: 768 },
  });
  const exam = await context.newPage();
  await exam.goto("/exam");
  await expect(
    exam.getByRole("textbox", { name: "Email", exact: true }),
  ).toBeVisible();
  return exam;
}

async function examSignIn(exam: Page, email: string, password: string) {
  await exam.getByRole("textbox", { name: "Email", exact: true }).fill(email);
  await exam.getByLabel("Password", { exact: true }).fill(password);
  await exam.getByRole("button", { name: "Sign in", exact: true }).click();
}

/** The one answer for every refused sign-in (spec 015): nothing reveals why. */
const REFUSED = "Email or password is incorrect.";

/** Nothing on a candidate's screen may look like a result. */
async function expectNoResult(station: Page) {
  // The candidate notice says "Your score is not shown to you": not a result.
  await expect(station.getByText(/\d+(\.\d)?\s*\/\s*10/)).toHaveCount(0);
  await expect(
    station.getByText(/\bpassed\b|not yet|your score is \d|section score/i),
  ).toHaveCount(0);
  await expect(
    station.getByText(/Option B is correct|correct answer/i),
  ).toHaveCount(0);
}

/** From the candidate's exam list: start one exam, answer, submit. */
async function takeFromList(station: Page, title: string) {
  await station
    .getByRole("button", { name: `Start ${title}`, exact: true })
    .click();
  await expect(station.getByText(title).first()).toBeVisible();
  await expectNoResult(station);
  // Wait for the confirm screen: while the list says "Opening…", its own Start buttons still match.
  await expect(station.getByRole("heading", { name: title })).toBeVisible();
  // Spec 021: new tests are "count only", so there is no "I understand" step.
  await expect(
    station.getByRole("checkbox", { name: "I understand", exact: true }),
  ).toHaveCount(0);
  await station
    .getByRole("button", { name: "Start exam", exact: true })
    .click();
  for (const [index, answer] of Object.values(KEYS).entries()) {
    await expect(
      station.getByText(`Synthetic question Q${index + 1}`),
    ).toBeVisible();
    await station
      .getByRole("radio", { name: new RegExp(`Option ${answer}`) })
      .check();
    if (index === 0)
      await station.getByRole("button", { name: "Next", exact: true }).click();
  }
  await expect(
    station.getByText("Saved", { exact: false }).first(),
  ).toBeVisible();
  await station
    .getByRole("button", { name: "Review and submit", exact: true })
    .last()
    .click();
  await station
    .getByRole("button", { name: "Submit exam", exact: true })
    .click();
  await station
    .getByRole("alertdialog")
    .getByRole("button", { name: "Yes, submit", exact: true })
    .click();
  // Only the thank-you screen; no score, pass / not yet or key.
  await expect(
    station.getByRole("heading", {
      name: "Thank you, your answers were submitted",
    }),
  ).toBeVisible();
  await expectNoResult(station);
}

test("candidate: email and password at /exam, two exams with only thank you, reset password refuses the old one, not hired closes sign-in", async ({
  page,
  browser,
}) => {
  test.setTimeout(420_000);
  const suffix = crypto.randomBytes(3).toString("hex").toUpperCase();
  const hr = await asAdmin("hr");
  const subject = await hr.post("/assessments/subjects", {
    code: `CN${suffix}`,
    name: `Candidates ${suffix}`,
  });
  const first = await publishExam(hr, `CN${suffix}-1`, 1, subject.id);
  const second = await publishExam(hr, `CN${suffix}-2`, 1, subject.id);
  // A third exam stays untaken, so sign-in is still open when he is marked not hired.
  const third = await publishExam(hr, `CN${suffix}-3`, 1, subject.id);
  const name = `Synthetic Candidate ${suffix}`;
  const email = `candidate-${suffix.toLowerCase()}@example.invalid`;

  // People page: Add candidate -> one-time password panel.
  const watch = watchPage(page);
  await signInAs(page, "hr");
  await page.goto("/people");
  await page
    .getByRole("button", { name: "Add candidate", exact: true })
    .click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Full name").fill(name);
  await dialog.getByLabel("Email").fill(email);
  await dialog.getByLabel("Position applied for").fill("Synthetic analyst");
  await dialog.getByLabel("Team applied to (optional)").click();
  await page
    .getByRole("option", { name: seed().teams.a.name, exact: true })
    .click();
  const picker = dialog.getByRole("group", { name: "Published exams" });
  for (const exam of [first, second, third]) {
    await dialog.getByLabel("Search published exams").fill(exam.title);
    await picker
      .locator("label")
      .filter({ hasText: exam.title })
      .getByRole("checkbox")
      .check();
  }
  await dialog
    .getByRole("button", { name: "Add candidate", exact: true })
    .click();

  const panel = page.getByRole("dialog");
  await expect(
    panel.getByRole("heading", { name: `${name} is added` }),
  ).toBeVisible();
  await expect(panel.getByText("Shown once.", { exact: true })).toBeVisible();
  await expect(
    panel.getByText(/will not be shown again or emailed/),
  ).toBeVisible();
  const password = (
    await panel.getByTestId("one-time-secret").innerText()
  ).replace(/\s+/g, "");
  expect(password).toMatch(/^[A-Z0-9]{12}$/);
  await panel
    .getByRole("button", { name: "Done, hide the password", exact: true })
    .click();
  await expect(page.getByTestId("one-time-secret")).toHaveCount(0);

  // The Candidates tab lists him; the default People list does not.
  await page.goto("/people?tab=candidates");
  const row = page.getByRole("row").filter({ hasText: name });
  await expect(row).toContainText("Synthetic analyst");
  await expect(row).toContainText("0 of 3");

  // His page has no candidate code anywhere: only Reset password.
  await page.getByRole("link", { name, exact: true }).click();
  await expect(
    page.getByRole("heading", {
      name: "Sign-in at the exam link",
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: /Reveal code|New code/ }),
  ).toHaveCount(0);
  await expect(page.getByText(/candidate code/i)).toHaveCount(0);
  const detailUrl = page.url();

  // /exam in any browser: email and the password as shown, no code.
  const exam = await examPage(browser);
  const examWatch = watchPage(exam);
  await examSignIn(exam, email, password);
  await expect(exam.getByText("Who sees it", { exact: true })).toBeVisible();
  await expect(exam.getByText(/six months/)).toBeVisible();
  // The spec 014 notice sits above the list; there is no "I understand" step.
  await expect(
    exam.getByRole("heading", { name: "Choose an exam" }),
  ).toBeVisible();
  await expect(exam.getByRole("textbox", { name: /code/i })).toHaveCount(0);
  await expectNoResult(exam);

  // First exam from the list; it ends on the thank-you screen only.
  await takeFromList(exam, first.title);
  await exam
    .getByRole("button", { name: "Back to my exams", exact: true })
    .click();
  await expect(
    exam.getByRole("button", { name: `Start ${first.title}`, exact: true }),
  ).toHaveCount(0);
  await expectNoResult(exam);

  // HR: Reset password. The confirmation says the old one stops working and
  // any open exam session ends; the new one is shown once.
  await page.goto(detailUrl);
  await page
    .getByRole("button", { name: "Reset password", exact: true })
    .click();
  const confirm = page.getByRole("dialog", {
    name: `Reset ${name}'s password?`,
  });
  await expect(
    confirm.getByText("The password he has now stops working at once."),
  ).toBeVisible();
  await expect(
    confirm.getByText(
      "If he is signed in to take an exam, that session ends now.",
    ),
  ).toBeVisible();
  await confirm
    .getByRole("button", { name: "Reset password", exact: true })
    .click();
  const fresh = page.getByRole("dialog", { name: `New password for ${name}` });
  await expect(fresh.getByText("Shown once.", { exact: true })).toBeVisible();
  const newPassword = (
    await fresh.getByTestId("one-time-secret").innerText()
  ).replace(/\s+/g, "");
  expect(newPassword).toMatch(/^[A-Z0-9]{12}$/);
  expect(newPassword).not.toBe(password);
  await fresh
    .getByRole("button", { name: "Done, hide the password", exact: true })
    .click();

  // His open session has ended: the exam page asks him to sign in again.
  await exam.reload();
  await expect(
    exam.getByRole("textbox", { name: "Email", exact: true }),
  ).toBeVisible();
  // The old password is refused with the generic answer; the new one works.
  await examSignIn(exam, email, password);
  await expect(exam.getByRole("alert")).toHaveText(REFUSED);
  await examSignIn(exam, email, newPassword);
  await expect(
    exam.getByRole("heading", { name: "Choose an exam" }),
  ).toBeVisible();

  // Second exam from the list, thank-you only.
  await takeFromList(exam, second.title);
  await exam
    .getByRole("button", { name: "Back to my exams", exact: true })
    .click();
  await expect(
    exam.getByRole("button", { name: `Start ${third.title}`, exact: true }),
  ).toBeVisible();
  await expectNoResult(exam);

  // HR sees the results on the detail page (the candidate never does).
  await page.goto(detailUrl);
  await expect(page.getByText(/10(\.0)?\s*\/\s*10/).first()).toBeVisible();

  // Mark not hired -> sign-in at /exam is refused, with the same generic answer.
  await page
    .getByRole("button", { name: /Mark not hired/ })
    .first()
    .click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Mark not hired", exact: true })
    .click();
  await expect(page.getByRole("dialog")).toHaveCount(0);

  const later = await examPage(browser);
  await examSignIn(later, email, newPassword);
  await expect(later.getByRole("alert")).toHaveText(REFUSED);
  await expect(
    later.getByRole("heading", { name: "Choose an exam" }),
  ).toHaveCount(0);

  await watch.assertClean();
  await examWatch.assertClean();
});
