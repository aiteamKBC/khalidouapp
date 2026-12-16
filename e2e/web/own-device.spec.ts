// Spec 022: exams on the employee's own tracked computer, without an HR code.
//
// This test plays the Khaliduo tracker the way frontend/desktop-agent does it:
// it enrolls a device with the employee's portal login, asks for a ticket
// (POST /agent/exam-ticket) with a random window key, and opens
// `<web>/exam?source=tracker#ticket=<ticket>` in a browser context that adds
// `X-Khaliduo-Window: <key>` ONLY to requests for the API origin (as the
// tracker's exam window does with onBeforeSendHeaders). The exam page never
// sees the key. Everything here is invented.
//
// Optional: OWN_DEVICE_SHOTS_DIR=<folder> saves English and Arabic screenshots
// of the exam list opened the tracker way (1280 px wide).
import { test, expect, type Browser, type BrowserContext } from "@playwright/test";
import crypto from "node:crypto";
import path from "node:path";
import { API_URL } from "../lib/env.ts";
import { ApiError, asAdmin, employeeLogin, request, seed, type AdminApi } from "../fixtures/api.ts";
import { watchPage } from "../fixtures/web.ts";

const TRACKER_VERSION = "2.0.24";
const API_ORIGIN = new URL(API_URL).origin;
const TRACKER_REFUSED = "This exam can only be opened from the Khaliduo tracker.";
const SHOTS = process.env.OWN_DEVICE_SHOTS_DIR;
// "other" (Omar Other): the assessments and exits journeys use "day" and "late".
const WHO = "other" as const;

async function publishExam(hr: AdminApi, code: string, title: string) {
  let created = await hr.post("/assessments/bank", { code, title, track: "exam", assessment_kind: "exam" });
  created = await hr.patch(`/assessments/bank/${created.instrument_id}`, {
    expected_revision: created.revision,
    time_limit_minutes: 15,
  });
  await hr.put(`/assessments/bank/${created.instrument_id}/draft`, {
    expected_revision: created.current_version ? created.current_version.revision : 0,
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
  let detail = await hr.get(`/assessments/bank/${created.instrument_id}`);
  await hr.put(`/assessments/bank/${created.instrument_id}/versions/${detail.current_version.id}/keys`, {
    expected_revision: detail.current_version.revision,
    answer_keys: [{ item_id: "Q1", answer: "A", rationale: "" }],
  });
  detail = await hr.get(`/assessments/bank/${created.instrument_id}`);
  return hr.post(`/assessments/bank/${created.instrument_id}/publish`, {
    expected_revision: detail.current_version.revision,
  });
}

/** HR assigns the exam directly (approved at once); optional availability window. */
async function assign(hr: AdminApi, instrumentId: string, window: { from?: Date; until?: Date } = {}) {
  const rows = await hr.post("/assessments/exam-assignments", {
    instrument_id: instrumentId,
    employee_ids: [seed().employees[WHO].id],
    request_key: `e2e-own-device-${crypto.randomUUID()}`,
    ...(window.from ? { available_from: window.from.toISOString() } : {}),
    ...(window.until ? { available_until: window.until.toISOString() } : {}),
  });
  return rows[0] as { id: string };
}

/**
 * The tracker signs in with the employee's portal login on a fresh computer.
 * Spec 022 rule: with one active computer it is his exam device; with two or
 * more none is, until HR marks one. When an earlier journey left another
 * computer of his active, this checks the refusal and then HR marks this one.
 */
async function enrollTracker(hr: AdminApi) {
  const employeeToken = await employeeLogin(WHO);
  const enrollment = await request("POST", "/agent/enroll-authenticated", {
    token: employeeToken,
    body: {
      device: {
        installation_id: `e2e-own-device-${crypto.randomUUID()}`,
        device_name: "E2E invented laptop",
        operating_system: "Windows 11 (E2E)",
        agent_version: TRACKER_VERSION,
        timezone: seed().timezone,
      },
    },
  });
  const token: string = enrollment.device_token;
  const deviceId: string = enrollment.device.id;
  const ticket = (windowKey: string, agentVersion = TRACKER_VERSION) =>
    request<{ ticket: string; expires_at: string; exam_path: string }>("POST", "/agent/exam-ticket", {
      token,
      body: { window_key: windowKey, agent_version: agentVersion },
    });
  const active = await hr.get<{ id: string }[]>(
    `/devices?employee_id=${seed().employees[WHO].id}&status=active&page_size=100`,
  );
  if (active.length > 1) {
    const refused = await ticket(newWindowKey()).catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(ApiError);
    expect((refused as ApiError).status).toBe(403);
    expect(JSON.stringify((refused as ApiError).body)).toContain("EXAM_DEVICE_NOT_CONFIRMED");
    const marked = await hr.post<{ exam_device_marked: boolean }>(`/devices/${deviceId}/exam-device`);
    expect(marked.exam_device_marked).toBe(true);
  }
  return {
    /** agentApi.createExamTicket */
    ticket: (windowKey: string, agentVersion = TRACKER_VERSION) =>
      request<{ ticket: string; expires_at: string; exam_path: string }>("POST", "/agent/exam-ticket", {
        token,
        body: { window_key: windowKey, agent_version: agentVersion },
      }),
  };
}

/** As the tracker: 32 random bytes, base64url. */
const newWindowKey = () => crypto.randomBytes(32).toString("base64url");

const examUrl = (ticket: string) => `/exam?source=tracker#ticket=${encodeURIComponent(ticket)}`;

/** The tracker's exam window: the key goes only to the API origin. */
async function trackerWindow(browser: Browser, windowKey: string | null): Promise<BrowserContext> {
  const context = await browser.newContext({ viewport: { width: 1280, height: 860 } });
  if (windowKey) {
    await context.route(`${API_ORIGIN}/**`, async (route) => {
      // Scoped by origin: the web origin and anything else never get the key.
      if (new URL(route.request().url()).origin !== API_ORIGIN) return route.continue();
      await route.continue({ headers: { ...route.request().headers(), "x-khaliduo-window": windowKey } });
    });
  }
  return context;
}

async function expectRefused(context: BrowserContext, ticket: string) {
  const page = await context.newPage();
  await page.goto(examUrl(ticket));
  await expect(page.getByRole("heading", { name: "This exam can't open here", exact: true })).toBeVisible();
  await expect(page.getByRole("alert")).toContainText(TRACKER_REFUSED);
  await expect(page.getByRole("textbox", { name: "Exam code", exact: true })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Open the exam link", exact: true })).toHaveAttribute("href", "/exam");
  await page.close();
}

test("own device: the tracker opens the exam list without a code; start, answer, submit", async ({ browser }) => {
  test.setTimeout(240_000);
  const suffix = crypto.randomBytes(3).toString("hex").toUpperCase();
  const hr = await asAdmin("hr");
  const person = seed().employees[WHO];
  const published = await publishExam(hr, `OWN${suffix}`, `Invented own-device exam ${suffix}`);
  await assign(hr, published.instrument_id); // no availability window
  const tracker = await enrollTracker(hr);

  // An older tracker is refused with the code the tracker maps to "update Khaliduo".
  const tooOld = await tracker.ticket(newWindowKey(), "2.0.23").catch((error: unknown) => error);
  expect(tooOld).toBeInstanceOf(ApiError);
  expect((tooOld as ApiError).status).toBe(403);
  expect((tooOld as ApiError).body).toMatchObject({ error: { code: "TRACKER_TOO_OLD", details: { minimum: TRACKER_VERSION } } });

  const windowKey = newWindowKey();
  const issued = await tracker.ticket(windowKey);
  expect(issued.exam_path).toBe("/exam");
  expect(issued.ticket).toMatch(/^kxt_[A-Za-z0-9_-]{20,190}$/);

  const context = await trackerWindow(browser, windowKey);
  const exam = await context.newPage();
  const watch = watchPage(exam);
  await exam.goto(examUrl(issued.ticket));

  // Straight to his list: no sign-in, no code screen, and the ticket left the address.
  const start = exam.getByRole("button", { name: `Start ${published.title}`, exact: true });
  await expect(start).toBeVisible();
  await expect(exam.getByRole("textbox", { name: "Exam code", exact: true })).toHaveCount(0);
  await expect(exam.getByLabel("Password", { exact: true })).toHaveCount(0);
  expect(new URL(exam.url()).hash).toBe("");
  await expect(exam.getByText(`Signed in as ${person.name}`, { exact: false })).toBeVisible();
  // No code step in the progress line either: the tracker's computer needs none.
  const steps = exam.getByRole("list", { name: "Exam steps" });
  await expect(steps).toContainText("Your exams");
  await expect(steps).not.toContainText("Exam code");

  if (SHOTS) {
    await exam.screenshot({ path: path.join(SHOTS, "own-device-exam-list-en.png"), fullPage: true });
    await exam.getByRole("button", { name: "العربية", exact: true }).click();
    await expect(exam.locator("[dir=rtl]").first()).toBeVisible();
    await exam.screenshot({ path: path.join(SHOTS, "own-device-exam-list-ar.png"), fullPage: true });
    await exam.getByRole("button", { name: "English", exact: true }).click();
  }

  await start.click();
  await expect(exam.getByRole("heading", { name: published.title })).toBeVisible();
  await exam.getByRole("button", { name: "Start exam", exact: true }).click();
  await expect(exam.getByText("Which invented number is even?")).toBeVisible();
  await exam.getByRole("radio").first().check();
  await expect(exam.getByText("Saved", { exact: false }).first()).toBeVisible();
  await exam.getByRole("button", { name: "Review and submit", exact: true }).last().click();
  await exam.getByRole("button", { name: "Submit exam", exact: true }).click();
  await exam.getByRole("alertdialog").getByRole("button", { name: "Yes, submit", exact: true }).click();
  await expect(exam.getByText(`Thank you, ${person.name}.`, { exact: false })).toBeVisible();
  await expect(exam.getByText(/correct answer/i)).toHaveCount(0);
  await watch.assertClean();

  // The same ticket again, even with the right key: refused (single use).
  await expectRefused(context, issued.ticket);
  await context.close();

  // A fresh ticket opened in a browser without the tracker's key: refused.
  const fresh = await tracker.ticket(newWindowKey());
  const plainBrowser = await trackerWindow(browser, null);
  await expectRefused(plainBrowser, fresh.ticket);
  await plainBrowser.close();
});

test("own device: a browser sign-in still needs HR's code; a future window is listed as not open yet and cannot start", async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const suffix = crypto.randomBytes(3).toString("hex").toUpperCase();
  const hr = await asAdmin("hr");
  const person = seed().employees[WHO];
  const published = await publishExam(hr, `OWNW${suffix}`, `Invented scheduled exam ${suffix}`);
  const opens = new Date(Date.now() + 2 * 24 * 60 * 60_000);
  const scheduled = await assign(hr, published.instrument_id, {
    from: opens,
    until: new Date(opens.getTime() + 3 * 60 * 60_000),
  });

  // An ordinary browser at /exam: email and password, then the HR code screen.
  const browserContext = await browser.newContext();
  const plain = await browserContext.newPage();
  await plain.goto("/exam");
  await plain.getByRole("textbox", { name: "Email", exact: true }).fill(person.email);
  await plain.getByLabel("Password", { exact: true }).fill(seed().employeePassword);
  await plain.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(plain.getByRole("textbox", { name: "Exam code", exact: true })).toBeVisible();
  await expect(plain.getByRole("button", { name: `Start ${published.title}`, exact: true })).toHaveCount(0);
  await browserContext.close();

  // From the tracker: listed, "Not open yet", no Start button.
  const tracker = await enrollTracker(hr);
  const windowKey = newWindowKey();
  const issued = await tracker.ticket(windowKey);
  const context = await trackerWindow(browser, windowKey);
  const exam = await context.newPage();
  await exam.goto(examUrl(issued.ticket));
  const row = exam.getByRole("listitem").filter({ hasText: published.title });
  await expect(row).toBeVisible();
  await expect(row).toContainText("Not open yet");
  await expect(row).toContainText(/Opens /);
  await expect(exam.getByRole("button", { name: `Start ${published.title}`, exact: true })).toHaveCount(0);
  await expect(exam.getByRole("textbox", { name: "Exam code", exact: true })).toHaveCount(0);
  await context.close();

  // Start is refused by the server too (the tracker's session, with its key).
  const directKey = newWindowKey();
  const direct = await tracker.ticket(directKey);
  const session = await request<{ session_token: string; access: string }>("POST", "/exam-station/sign-in/ticket", {
    body: { ticket: direct.ticket },
    headers: { "x-khaliduo-window": directKey },
  });
  expect(session.access).toBe("own_device");
  const opened = await request("POST", `/exam-station/exams/${scheduled.id}/open`, {
    token: session.session_token,
    headers: { "x-khaliduo-window": directKey },
  }).catch((error: unknown) => error);
  expect(opened).toBeInstanceOf(ApiError);
  expect((opened as ApiError).status).toBe(409);
  expect((opened as ApiError).body).toMatchObject({ error: { code: "EXAM_NOT_AVAILABLE_YET" } });
  await request("POST", "/exam-station/sign-out", {
    token: session.session_token,
    headers: { "x-khaliduo-window": directKey },
  });
});
