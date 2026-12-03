import { expect, test } from "@playwright/test";
import { launchDesktop, newDesktopProfile } from "../fixtures/desktop.ts";

test("paid shift and daily goal include approved rest absent from recorded sessions", async () => {
  // Renderer-only fixture in a throwaway profile; the main process stays
  // un-enrolled and never sends fabricated attendance to the test backend.
  const desktop = await launchDesktop(newDesktopProfile("paid-rest-display"));
  try {
    const baseline = await desktop.status();
    const period = {
      active_seconds: 24302, tracked_active_seconds: 7638, idle_seconds: 391,
      tracked_seconds: 24693, adjustment_seconds: 16664,
      manual_approved_seconds: 16664, manual_pending_seconds: 0,
      manual_rejected_seconds: 0, deducted_seconds: 0, screenshot_count: 0,
      points: 0, paid_break_seconds: 1800, paid_rest_seconds: 2191,
    };
    let cursor = Date.parse("2026-12-03T13:07:44Z");
    const blocks = [["worked", 3400], ["idle", 289], ["worked", 2000], ["idle", 102], ["worked", 2238]] as const;
    const intervals = blocks.map(([type, duration_seconds], index) => {
      const started_at = new Date(cursor).toISOString();
      cursor += duration_seconds * 1000;
      return {
        type, duration_seconds, started_at,
        ended_at: index === blocks.length - 1 ? null : new Date(cursor).toISOString(),
        is_current: index === blocks.length - 1,
        session_id: "fixture-session", saved_break_cover: type === "idle",
        project_name: null, task_name: null, work_category: "normal",
      };
    });
    const fixture = {
      ...baseline, enrolled: true, employeeName: "Test employee",
      deviceId: "fixture-device", serverTime: "2026-12-03T15:21:33Z",
      trackingStatus: "active", trackingPaused: false, trackingHealth: undefined,
      connectionStatus: "online", sessionStartedAt: "2026-12-03T13:07:44Z",
      workedTodaySeconds: 7638, normalSeconds: 7638, extraSeconds: 0,
      activeSeconds: 7638, idleSeconds: 391, eligibleIdleSeconds: 391,
      currentIdleSeconds: 0, dailyTargetSeconds: 28800,
      timeSummary: { today: period, week: period, month: period },
      requestPolicy: {
        timezone: "Africa/Cairo", shift_start: "10:00", shift_end: "18:00",
        working_days: [0, 1, 2, 3, 4], weekly_off_days: [5, 6],
        break_rules: [], approved_leave_today: false,
      },
      todayTimeline: {
        date: "2026-12-03", timezone: "Africa/Cairo",
        first_started_at: "2026-12-03T13:07:44Z", is_running: true,
        worked_seconds: 7638, idle_seconds: 391, locked_seconds: 0,
        sleeping_seconds: 0, last_activity_at: "2026-12-03T15:21:33Z",
        last_ended_at: null, intervals,
      },
    };
    await desktop.app.evaluate(({ ipcMain, BrowserWindow }, status) => {
      (globalThis as any).__paidRestDisplayFixture = status;
      ipcMain.removeHandler("agent:get-status");
      ipcMain.handle("agent:get-status", () => (globalThis as any).__paidRestDisplayFixture);
      ipcMain.removeHandler("agent:get-recent-screenshots");
      ipcMain.handle("agent:get-recent-screenshots", () => ({ success: true, screenshots: [] }));
      // Native background status events must use the same renderer fixture as
      // status polling; otherwise the real un-enrolled process signs the UI out.
      const contents = BrowserWindow.getAllWindows()[0].webContents;
      const send = contents.send.bind(contents);
      contents.send = (channel, ...values) => send(channel, ...(
        channel === "agent:status-changed"
          ? [(globalThis as any).__paidRestDisplayFixture]
          : values
      ));
    }, fixture);
    await expect.poll(() => desktop.status()).toMatchObject({ enrolled: true });
    await desktop.window.reload();
    await expect(desktop.window.locator(".tp-hero-timer")).toHaveAttribute(
      "aria-label", "Paid today 07:21:33; 07:21:33 counts toward the 08:00:00 target",
    );
    await expect(desktop.window.getByText("07:21:33 of 08:00:00", { exact: true })).toBeVisible();

    // A later authoritative zero must replace the earlier paid-rest total.
    await desktop.app.evaluate(() => {
      (globalThis as any).__paidRestDisplayFixture.timeSummary.today.paid_rest_seconds = 0;
    });
    await expect(desktop.window.locator(".tp-hero-timer")).toHaveAttribute(
      "aria-label", "Paid today 06:45:02; 06:45:02 counts toward the 08:00:00 target",
    );
    expect(desktop.pageErrors).toEqual([]);
  } finally {
    desktop.kill();
  }
});
