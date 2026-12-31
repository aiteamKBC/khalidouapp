// A tracker that is already on somebody's computer, against the server without the old projects and tasks (M8).
// It must go on counting time, meetings and screenshots, and answer its old task screens in plain words.
import { expect, test } from "@playwright/test";
import { asAdmin, poll, seed } from "../fixtures/api.ts";
import { launchDesktop, newDesktopProfile, signIn, swal, type Desktop } from "../fixtures/desktop.ts";

const OLD_TASK = "0b5f3c1e-6d0c-4a7e-9a55-6f0f5a1c2d3e"; // a task that no longer exists
let desktop: Desktop | undefined;
test.afterEach(async ({}, info) => {
  if (desktop && info.status !== info.expectedStatus)
    await info.attach("tracker", { body: await desktop.window.screenshot(), contentType: "image/png" });
  desktop?.kill();
});

test("an installed tracker keeps counting and says to update where tasks were", async ({}, info) => {
  test.skip(!process.env.KHALIDUO_E2E_DESKTOP_DIR, "Needs the folder of an earlier tracker.");
  test.setTimeout(240_000);
  const admin = await asAdmin("super");
  const person = seed().employees.day;
  const sessions = async () => {
    const rows = await admin.get<any>(`/employees/${person.id}/sessions`);
    return (Array.isArray(rows) ? rows : (rows.items ?? rows.sessions ?? [])) as any[];
  };
  const before = new Set((await sessions()).map((row) => row.id));
  desktop = await launchDesktop(newDesktopProfile("installed"));
  const { window } = desktop;
  const call = (name: string, ...args: unknown[]) =>
    window.evaluate(
      async ([key, values]) => {
        try {
          return { value: await (window as any).khaliduo[key as string](...(values as unknown[])) };
        } catch (error) {
          return { error: String((error as Error).message) };
        }
      },
      [name, args] as const,
    ) as Promise<{ value?: any; error?: string }>;

  await signIn(window, person.email, seed().employeePassword);
  await swal(window).click("Start work");
  const own = await poll("the session reaches the server", async () => (await sessions()).find((row) => !before.has(row.id)), Boolean);
  expect(own!.task_id ?? null).toBeNull();

  // It names a task that is gone: refused or taken, the time goes on.
  const named = await call("setCurrentTask", OLD_TASK);
  info.annotations.push({ type: "old task chosen", description: JSON.stringify(named).slice(0, 300) });
  const status = await desktop.status();
  expect(status.trackingState ?? status.status ?? "").not.toMatch(/error/i);

  // Its old task screens.
  const feed = await call("getTaskNotifications");
  expect(feed.error).toBeUndefined();
  const board = await call("getTaskBoard", "tasks", 1);
  expect(board.error).toBeUndefined();
  expect(JSON.stringify(await call("createTask", { name: "Made in an old tracker" }))).toContain("Update Khaliduo");
  // It refuses these itself when the task is not on its list, or passes on what the server says. Never a server error.
  for (const [name, ...args] of [
    ["updateTaskStage", OLD_TASK, "in_progress"],
    ["createTaskChecklistItem", OLD_TASK, "A step"],
    ["updateTaskChecklistItem", OLD_TASK, OLD_TASK, true],
    ["deleteTaskChecklistItems", OLD_TASK, [OLD_TASK]],
  ] as [string, ...unknown[]][])
  {
    const said = JSON.stringify(await call(name, ...args));
    info.annotations.push({ type: name, description: said });
    expect(said, name).toMatch(/"success":false,"message":"[A-Z][^"]{15,}\."|Update Khaliduo/);
    expect(said, name).not.toMatch(/\b5\d\d\b|server error/i);
  }

  // A meeting that names the old task.
  const meeting = await call("startMeeting", { title: "Planning", reason: "Weekly planning", expectedEndMinutes: 30, taskId: OLD_TASK });
  expect(meeting.error).toBeUndefined();
  await window.waitForTimeout(12_000);
  expect((await call("endMeeting")).error).toBeUndefined();
  await poll("the meeting reaches the server", async () => JSON.stringify(await admin.get<any>("/meetings")), (text) => text.includes("Planning"));

  // Pictures and time arrive, and nothing is left waiting.
  await desktop.syncNow();
  await poll("time is counted", async () => (await sessions()).filter((row) => !before.has(row.id)), (rows) =>
    rows.reduce((sum, row) => sum + (row.active_seconds ?? 0), 0) >= 20, { timeoutMs: 90_000 });
  await window.screenshot({ path: info.outputPath("tracker.png") });
  await window.getByRole("navigation", { name: "Primary navigation" }).getByRole("button", { name: /^(Tasks|Work)/ }).first().click();
  await window.waitForTimeout(2_500);
  await window.screenshot({ path: info.outputPath("tasks.png") });
  await expect(window.locator("body")).not.toContainText(/Internal server error|\bNaN\b|Invalid Date/);
  expect(desktop.pageErrors).toEqual([]);
});
