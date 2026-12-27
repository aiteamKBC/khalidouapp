// Starting an exam in the tracker's own exam window: the real desktop app, the
// real Electron window (electron/examWindow.ts) and the real exam page.
//
// web/own-device.spec.ts plays the tracker in Chromium, where full screen always
// answers. In Electron a refused full screen request never settles, and Start
// waited for it for ever: this file is the check that would have caught it.
//
// Each test uses its own invented employee, so an exam left running here never
// blocks another spec. The exam window has devTools off, so it is driven through
// its webContents in the main process, not as a Playwright page.
import crypto from "node:crypto";
import { expect, test } from "@playwright/test";
import { asAdmin, poll, seed, type AdminApi } from "../fixtures/api.ts";
import { launchDesktop, newDesktopProfile, signIn, swal, type Desktop } from "../fixtures/desktop.ts";

const EXIT_LIMIT = 3;
const PASSWORD = `E2e-${crypto.randomUUID()}`;

let admin: AdminApi;
let hr: AdminApi;
let desktop: Desktop | undefined;
let employeeId: string | undefined;

test.beforeAll(async () => {
  admin = await asAdmin("super");
  hr = await asAdmin("hr");
});

test.afterEach(async ({}, info) => {
  try {
    if (desktop && info.status !== info.expectedStatus) {
      await info.attach("exam-window", {
        body: await inExam<string>(desktop, "document.body.innerText").catch((error) => String(error)),
        contentType: "text/plain",
      });
    }
  } finally {
    desktop?.kill();
    desktop = undefined;
    if (employeeId) await admin.delete(`/employees/${employeeId}`);
    employeeId = undefined;
  }
});

/** A published one-question exam with an exit limit, assigned to a new employee. */
async function prepareExam() {
  const suffix = crypto.randomBytes(3).toString("hex").toUpperCase();
  const email = `e2e-exam-start-${suffix.toLowerCase()}@example.com`;
  const employee = await admin.post("/employees", {
    name: `Invented Starter ${suffix}`,
    email,
    timezone: seed().timezone,
  });
  employeeId = employee.id;
  await admin.patch(`/employees/${employee.id}/password`, { password: PASSWORD });

  const title = `Invented tracker start ${suffix}`;
  let exam = await hr.post("/assessments/bank", {
    code: `TRK${suffix}`,
    title,
    track: "exam",
    assessment_kind: "exam",
  });
  const bank = `/assessments/bank/${exam.instrument_id}`;
  exam = await hr.patch(bank, {
    expected_revision: exam.revision,
    time_limit_minutes: 15,
    exam_exit_limit: EXIT_LIMIT,
  });
  await hr.put(`${bank}/draft`, {
    expected_revision: exam.current_version ? exam.current_version.revision : 0,
    instructions: "Answer the question.",
    passages: [],
    items: [
      {
        original_id: "Q1",
        prompt: "Which invented number is even?",
        kind: "single_choice",
        choices: ["A", "B", "C", "D"].map((id, index) => ({ id, text: `${index * 2 + 1}0` })),
      },
    ],
  });
  let detail = await hr.get(bank);
  await hr.put(`${bank}/versions/${detail.current_version.id}/keys`, {
    expected_revision: detail.current_version.revision,
    answer_keys: [{ item_id: "Q1", answer: "A", rationale: "" }],
  });
  detail = await hr.get(bank);
  await hr.post(`${bank}/publish`, { expected_revision: detail.current_version.revision });
  await hr.post("/assessments/exam-assignments", {
    instrument_id: exam.instrument_id,
    employee_ids: [employee.id],
    request_key: `e2e-exam-start-${crypto.randomUUID()}`,
  });
  return {
    email,
    title,
    /** What HR sees for this attempt: "opened" is "Opened, not started". */
    attempt: async () => {
      const people = await hr.get(`${bank}/people`);
      const row = people.rows.find((entry: any) => entry.person.id === employee.id);
      return (row?.attempts[0] ?? null) as { state: string; started_at: string | null } | null;
    },
  };
}

/** Runs `code` in the exam window's page, as if from a click (user gesture). */
function inExam<T>(app: Desktop, code: string): Promise<T> {
  return app.app.evaluate(async ({ BrowserWindow }, script) => {
    const exam = BrowserWindow.getAllWindows().find((win: any) => {
      try {
        return new URL(win.webContents.getURL()).pathname === "/exam";
      } catch {
        return false;
      }
    });
    if (!exam) throw new Error("The exam window is not open");
    return exam.webContents.executeJavaScript(script, true);
  }, code) as Promise<T>;
}

const examText = (app: Desktop) => inExam<string>(app, "document.body.innerText");

/** Clicks an enabled button of the exam page by its accessible name. */
async function press(app: Desktop, name: string) {
  await expect
    .poll(
      () =>
        inExam<boolean>(
          app,
          `(() => {
            const wanted = ${JSON.stringify(name)};
            const button = [...document.querySelectorAll("button")].find(
              (el) => !el.disabled && (el.getAttribute("aria-label") ?? el.textContent.trim()) === wanted,
            );
            button?.click();
            return Boolean(button);
          })()`,
        ).catch(() => false),
      { message: `the exam page offers "${name}"`, timeout: 30_000 },
    )
    .toBe(true);
}

/** Sign in to the tracker, Assessments > Start exam, then open the exam's details. */
async function openDetails(exam: { email: string; title: string }) {
  desktop = await launchDesktop(newDesktopProfile("exam-start"));
  const { window } = desktop;
  await signIn(window, exam.email, PASSWORD);
  await poll("enrolled", () => desktop!.status(), (status) => status.enrolled === true);
  await swal(window).click("Not working");
  await window
    .getByRole("navigation", { name: "Primary navigation" })
    .getByRole("button", { name: /^Assessments/ })
    .click();
  await window.getByRole("button", { name: `Start exam: ${exam.title}`, exact: true }).click();
  await press(desktop, `Start ${exam.title}`);
  await expect.poll(() => examText(desktop!), { timeout: 30_000 }).toContain("I understand");
  return desktop;
}

const tick = (app: Desktop) =>
  inExam(app, `document.querySelector('.xs-exit-tick input[type="checkbox"]').click()`);

test("Start in the tracker's exam window starts the exam, after the exit-limit tick", async () => {
  test.setTimeout(240_000);
  const exam = await prepareExam();
  const app = await openDetails(exam);
  expect((await exam.attempt())?.state).toBe("opened");

  // Not ticked: Start is refused with its message and nothing reaches the server.
  await press(app, "Start exam");
  await expect.poll(() => examText(app)).toContain("Tick “I understand” to start the exam.");
  expect(await exam.attempt()).toMatchObject({ state: "opened", started_at: null });

  await tick(app);
  await press(app, "Start exam");
  await poll("the attempt starts on the server", exam.attempt, (attempt) => attempt?.state === "in_progress");
  expect((await exam.attempt())?.started_at).toBeTruthy();
  await expect.poll(() => examText(app)).toContain("Which invented number is even?");
  // Local runs keep test windows inactive behind the developer's own; only the
  // foreground run (CI) can promise that Windows really gives it the screen.
  if (process.env.E2E_FOREGROUND === "1") {
    await expect.poll(() => inExam<boolean>(app, "Boolean(document.fullscreenElement)")).toBe(true);
  }
});

test("a tracker that refuses full screen without answering (2.0.24) still starts the exam", async () => {
  test.setTimeout(240_000);
  const exam = await prepareExam();
  const app = await openDetails(exam);
  // The permission handler of 2.0.24, already installed on employees' computers.
  await app.app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows().find((entry: any) => entry.webContents.getURL().includes("/exam"));
    if (!win) throw new Error("The exam window is not open");
    (globalThis as any).__e2eRefused = [];
    win.webContents.session.setPermissionRequestHandler((_contents: unknown, permission: string, callback: (allowed: boolean) => void) => {
      (globalThis as any).__e2eRefused.push(permission);
      callback(false);
    });
  });

  await tick(app);
  await press(app, "Start exam");
  // While it waits, the button says so.
  expect(
    await inExam<string>(app, `document.querySelector(".xs-start")?.textContent ?? "exam open"`),
  ).toMatch(/Starting…|exam open/);
  await poll("the attempt starts on the server", exam.attempt, (attempt) => attempt?.state === "in_progress");
  await expect.poll(() => examText(app)).toContain("Which invented number is even?");
  // Full screen really was asked for and refused: this is the path that hung.
  expect(await app.app.evaluate(() => (globalThis as any).__e2eRefused)).toContain("fullscreen");
});
