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
import { API_URL } from "../lib/env.ts";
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
  // The web bundle uses the direct loopback API. The exam partition sends
  // its window key only to the tracker's exact API origin. The default
  // chaos proxy is a different origin and never sees the page's requests.
  desktop = await launchDesktop(newDesktopProfile("exam-start"), { VITE_API_BASE_URL: API_URL });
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

/** The covers on the other screens: their page is the only data: page of the app. */
const coverWindows = (app: Desktop) =>
  app.app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()
      .filter((win: any) => !win.isDestroyed() && !win.webContents.isDestroyed() &&
        win.webContents.getURL().startsWith("data:text/html"))
      .map((win: any) => ({ x: win.getBounds().x, visible: win.isVisible(), focusable: win.isFocusable() })),
  ) as Promise<{ x: number; visible: boolean; focusable: boolean }[]>;

test("with a second screen, it is covered while the exam window is open and released after", async () => {
  test.setTimeout(240_000);
  const exam = await prepareExam();
  const app = await openDetails(exam);
  const real = await app.app.evaluate(({ screen }) => screen.getAllDisplays().length);
  await expect.poll(async () => (await coverWindows(app)).length).toBe(real - 1);

  // Plug in an invented screen to the right of the real ones.
  const x = await app.app.evaluate(({ screen }) => {
    const g = globalThis as any;
    g.__e2eRealDisplays = screen.getAllDisplays;
    const displays = screen.getAllDisplays();
    const right = Math.max(...displays.map((display: any) => display.bounds.x + display.bounds.width));
    const extra = { ...displays[0], id: 990_001, bounds: { x: right + 50, y: 0, width: 640, height: 480 } };
    screen.getAllDisplays = () => [...displays, extra];
    screen.emit("display-added", {}, extra);
    return right + 50;
  });
  await expect.poll(async () => (await coverWindows(app)).length).toBe(real);
  const covers = await coverWindows(app);
  expect(covers.every((cover) => cover.visible && !cover.focusable)).toBe(true);
  expect(covers.some((cover) => Math.abs(cover.x - x) <= 2)).toBe(true);

  // The exam itself is unaffected.
  await tick(app);
  await press(app, "Start exam");
  await poll("the attempt starts on the server", exam.attempt, (attempt) => attempt?.state === "in_progress");

  // Unplugged and plugged in again during the exam.
  await app.app.evaluate(({ screen }) => {
    const g = globalThis as any;
    g.__e2eTwoDisplays = screen.getAllDisplays;
    screen.getAllDisplays = g.__e2eRealDisplays;
    screen.emit("display-removed", {}, {});
  });
  await expect.poll(async () => (await coverWindows(app)).length).toBe(real - 1);
  await app.app.evaluate(({ screen }) => {
    screen.getAllDisplays = (globalThis as any).__e2eTwoDisplays;
    screen.emit("display-added", {}, {});
  });
  await expect.poll(async () => (await coverWindows(app)).length).toBe(real);

  // The page also registers a beforeunload warning. Electron owns that
  // decision, and Chromium reports the dialog to CDP after it has already
  // gone. Observe it here so Playwright won't send a second answer via CDP.
  const dialogs: string[] = [];
  app.app.context().on("dialog", (dialog) => dialogs.push(dialog.type()));
  const count = (await app.dialogLog()).length;
  const requestClose = async (answer: 0 | 1) => {
    await app.answerNextDialog(answer);
    return app.app.evaluate(({ BrowserWindow }, leave) => {
      const win = BrowserWindow.getAllWindows().find((w: any) => w.webContents.getURL().includes("/exam"));
      if (!win) throw new Error("The exam window is not open");
      // Answer the page's additional Leave prompt through Electron, only
      // for the explicit Close choice. The app's own confirmation still runs.
      if (leave) {
        win.webContents.once("will-prevent-unload", (event: { preventDefault(): void }) => event.preventDefault());
      }
      const id = win.id;
      win.close();
      return id;
    }, answer === 1);
  };
  await requestClose(0); // Stay
  await expect.poll(async () => (await app.dialogLog()).length).toBe(count + 1);
  expect((await coverWindows(app)).length).toBe(real);
  await expect.poll(() => examText(app)).toContain("Which invented number is even?");

  const examId = await requestClose(1); // Close the window
  await expect.poll(async () => (await app.dialogLog()).length).toBe(count + 2);
  // During teardown a window can outlive its webContents. Wait for that exact
  // window to disappear without reading a URL from a destroyed renderer.
  await expect.poll(() => app.app.evaluate(
    ({ BrowserWindow }, id) => BrowserWindow.fromId(id) === null, examId,
  )).toBe(true);
  await expect.poll(async () => (await coverWindows(app)).length).toBe(0);
  expect(dialogs.filter((kind) => kind !== "beforeunload")).toEqual([]);
});
