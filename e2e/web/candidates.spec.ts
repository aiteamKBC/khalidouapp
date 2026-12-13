// Spec 014 candidate assessments: browser journeys through the real screens.
// Written for the owner to run; every person, question and key is synthetic.
//
// Journey: HR adds a candidate (one-time password), reveals the candidate
// code, the candidate signs in on an exam device, takes two exams from his
// list and sees only "Thank you"; HR marks him not hired and the device then
// refuses his sign-in.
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

/** Publish a two-question exam-device test through the bank API. */
async function publishExam(hr: AdminApi, code: string, level: number, subjectId: string) {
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
  await hr.put(`/assessments/bank/${test.instrument_id}/versions/${version.id}/keys`, {
    expected_revision: version.revision,
    answer_keys: Object.entries(KEYS).map(([item_id, answer]) => ({ item_id, answer, rationale: "" })),
  });
  test = await hr.get(`/assessments/bank/${test.instrument_id}`);
  return hr.post(`/assessments/bank/${test.instrument_id}/publish`, {
    expected_revision: test.current_version.revision,
  });
}

/** HR registers an exam device and the device pairs with the one-time code. */
async function pairedStation(browser: Browser, hrPage: Page): Promise<Page> {
  await hrPage.goto("/assessments/devices");
  await hrPage.getByRole("button", { name: "Add device", exact: true }).click();
  await hrPage.getByRole("dialog").getByRole("button", { name: /^Add/ }).click();
  const deviceRow = hrPage.getByRole("row").filter({ hasText: /Device \d+/ }).last();
  await deviceRow.getByRole("button", { name: /^Pair/ }).click();
  const pairing = (await hrPage.getByTestId("one-time-code").innerText()).replace(/\s+/g, "");
  await hrPage.keyboard.press("Escape");

  const context = await browser.newContext({ viewport: { width: 1366, height: 768 } });
  const station = await context.newPage();
  await station.goto("/exam-station");
  await station.getByLabel("Pairing code (for HR)").fill(pairing);
  await station.getByRole("button", { name: "Register this device", exact: true }).click();
  await expect(station.getByText("Sign in with your email and password.")).toBeVisible();
  return station;
}

async function stationSignIn(station: Page, email: string, password: string) {
  await station.getByLabel("Email").fill(email);
  await station.getByLabel("Password").fill(password);
  await station.getByRole("button", { name: /^Sign in/ }).click();
}

/** Nothing on a candidate's screen may look like a result. */
async function expectNoResult(station: Page) {
  await expect(station.getByText(/\d+(\.\d)?\s*\/\s*10/)).toHaveCount(0);
  await expect(station.getByText(/\bpassed\b|not yet|your score is|section score/i)).toHaveCount(0);
  await expect(station.getByText(/Option B is correct|correct answer/i)).toHaveCount(0);
}

/** From the candidate's exam list: start one exam, answer, submit. */
async function takeFromList(station: Page, title: string) {
  await station.getByRole("button", { name: `Start ${title}`, exact: true }).click();
  await expect(station.getByText(title).first()).toBeVisible();
  await expectNoResult(station);
  // Wait for the confirm screen: while the list says "Opening…", its own Start buttons still match.
  await expect(station.getByRole("heading", { name: title })).toBeVisible();
  await station.getByRole("button", { name: "Start exam", exact: true }).click();
  for (const [index, answer] of Object.values(KEYS).entries()) {
    await expect(station.getByText(`Synthetic question Q${index + 1}`)).toBeVisible();
    await station.getByRole("radio", { name: new RegExp(`Option ${answer}`) }).check();
    if (index === 0) await station.getByRole("button", { name: "Next", exact: true }).click();
  }
  await expect(station.getByText("Saved", { exact: false }).first()).toBeVisible();
  await station.getByRole("button", { name: "Review and submit", exact: true }).last().click();
  await station.getByRole("button", { name: "Submit exam", exact: true }).click();
  await station
    .getByRole("alertdialog")
    .getByRole("button", { name: "Yes, submit", exact: true })
    .click();
  // Only the thank-you screen; no score, pass / not yet or key.
  await expect(
    station.getByRole("heading", { name: "Thank you, your answers were submitted" }),
  ).toBeVisible();
  await expectNoResult(station);
}

test("candidate: HR adds him, reveals one code, he takes two exams and sees only thank you; not hired closes sign-in", async ({
  page,
  browser,
}) => {
  test.setTimeout(360_000);
  const suffix = crypto.randomBytes(3).toString("hex").toUpperCase();
  const hr = await asAdmin("hr");
  const subject = await hr.post("/assessments/subjects", {
    code: `CN${suffix}`,
    name: `Candidates ${suffix}`,
  });
  const first = await publishExam(hr, `CN${suffix}-1`, 1, subject.id);
  const second = await publishExam(hr, `CN${suffix}-2`, 1, subject.id);
  const name = `Synthetic Candidate ${suffix}`;
  const email = `candidate-${suffix.toLowerCase()}@example.invalid`;

  // People page: Add candidate -> one-time password panel.
  const watch = watchPage(page);
  await signInAs(page, "hr");
  await page.goto("/people");
  await page.getByRole("button", { name: "Add candidate", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Full name").fill(name);
  await dialog.getByLabel("Email").fill(email);
  await dialog.getByLabel("Position applied for").fill("Synthetic analyst");
  await dialog.getByLabel("Team applied to (optional)").click();
  await page.getByRole("option", { name: seed().teams.a.name, exact: true }).click();
  const picker = dialog.getByRole("group", { name: "Published exams" });
  for (const exam of [first, second]) {
    await dialog.getByLabel("Search published exams").fill(exam.title);
    await picker.locator("label").filter({ hasText: exam.title }).getByRole("checkbox").check();
  }
  await dialog.getByRole("button", { name: "Add candidate", exact: true }).click();

  const panel = page.getByRole("dialog");
  await expect(panel.getByRole("heading", { name: `${name} is added` })).toBeVisible();
  await expect(panel.getByText("Shown once.", { exact: true })).toBeVisible();
  await expect(panel.getByText(/will not be shown again or emailed/)).toBeVisible();
  const password = (await panel.getByTestId("one-time-secret").innerText()).replace(/\s+/g, "");
  expect(password).toMatch(/^[A-Z0-9]{12}$/);
  await panel.getByRole("button", { name: "Done, hide the password", exact: true }).click();
  await expect(page.getByTestId("one-time-secret")).toHaveCount(0);

  // The Candidates tab lists him; the default People list does not.
  await page.goto("/people?tab=candidates");
  const row = page.getByRole("row").filter({ hasText: name });
  await expect(row).toContainText("Synthetic analyst");
  await expect(row).toContainText("0 of 2");

  // Exam device: pair it, the candidate signs in (typing the password as shown).
  const station = await pairedStation(browser, page);
  const stationWatch = watchPage(station);
  await stationSignIn(station, email, password);
  await expect(station.getByText("Candidate code", { exact: true })).toBeVisible();

  // HR reveals the candidate code (shown once) from his detail page.
  await page.goto("/people?tab=candidates");
  await page.getByRole("link", { name, exact: true }).click();
  await page.getByRole("button", { name: /Reveal code/ }).click();
  const codePanel = page.getByRole("dialog");
  await expect(codePanel.getByRole("heading", { name: `Candidate code for ${name}` })).toBeVisible();
  const code = (await codePanel.getByTestId("one-time-secret").innerText()).replace(/\s+/g, "");
  expect(code).toMatch(/^[A-Z0-9]{8}$/);
  await codePanel.getByRole("button", { name: "Done, hide the code", exact: true }).click();

  // Code -> notice -> list.
  // The page is a section named "Enter your candidate code"; target the field itself.
  await station.getByRole("textbox", { name: "Candidate code", exact: true }).fill(code);
  await station.getByRole("button", { name: "Show my exams", exact: true }).click();
  await expect(station.getByText("Who sees it", { exact: true })).toBeVisible();
  await expect(station.getByText(/six months/)).toBeVisible();
  await station.getByRole("button", { name: "I understand", exact: true }).click();
  await expect(station.getByRole("heading", { name: "Choose an exam" })).toBeVisible();
  await expectNoResult(station);

  // Two exams from the same code; each ends on the thank-you screen only.
  await takeFromList(station, first.title);
  await station.getByRole("button", { name: "Back to my exams", exact: true }).click();
  await expect(station.getByRole("button", { name: `Start ${first.title}` })).toHaveCount(0);
  await expect(station.getByRole("img", { name: /taken/i }).first()).toBeVisible();
  await takeFromList(station, second.title);
  await station.getByRole("button", { name: "Back to my exams", exact: true }).click();
  await expect(
    station.getByRole("heading", { name: "You have taken all your exams" }),
  ).toBeVisible();
  await expectNoResult(station);

  // HR sees the results on the detail page (the candidate never does).
  await page.reload();
  await expect(page.getByText(/10(\.0)?\s*\/\s*10/).first()).toBeVisible();

  // Mark not hired -> the device refuses his sign-in.
  await page.getByRole("button", { name: /Mark not hired/ }).first().click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Mark not hired", exact: true })
    .click();
  await expect(page.getByRole("dialog")).toHaveCount(0);

  await station.getByRole("button", { name: "Sign out", exact: true }).first().click();
  await stationSignIn(station, email, password);
  // The same generic refusal as a wrong password (nothing reveals the outcome); the
  // device shows its own wording for UNAUTHORIZED.
  await expect(station.getByRole("alert")).toHaveText("That email or password is not right.");
  await expect(station.getByText("Candidate code", { exact: true })).toHaveCount(0);

  await watch.assertClean();
  await stationWatch.assertClean();
});
