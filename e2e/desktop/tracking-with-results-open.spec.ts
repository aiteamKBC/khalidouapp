/**
 * Spec 024: reading your own results must never slow or stop tracking.
 *
 * One employee, one session, two equal parts: first on the Tracker page, then
 * with the questionnaire section open and in use. Tracked time, screenshots and
 * the main process's own clock must be the same in both. A network drop with
 * the page open is part of it.
 *
 * E2E_TRACKING_SESSION_MINUTES sets the length of each part (default 2).
 * The pixels are synthetic: the real screen of the test machine is never taken.
 */
import { expect, test } from "@playwright/test";
import { asAdmin, poll, seed, type AdminApi } from "../fixtures/api.ts";
import { launchDesktop, newDesktopProfile, setNetwork, signIn, swal, type Desktop } from "../fixtures/desktop.ts";

const PART_MS = Number(process.env.E2E_TRACKING_SESSION_MINUTES ?? 2) * 60_000;
let desktop: Desktop | undefined;
let admin: AdminApi | undefined;

test.skip(!("questionnaires" in (seed() as object)), "The questionnaire seed is off (E2E_QUESTIONNAIRES=0).");

test.afterEach(async () => {
  await setNetwork({ kind: "online" }).catch(() => {});
  await admin?.patch("/settings/tracking", { screenshot_enabled: false, screenshot_interval_minutes: 10 }).catch(() => {});
  // Quit as a person does, also after a failure: later specs use the same
  // employee and need the work session closed.
  const open = desktop;
  desktop = undefined;
  await open?.quit().catch(() => open.kill());
});

type Counters = { captures: number; worstLagMs: number; times: number[] };

/** Longest time without a picture, counting from the start and to the end of the part. */
const longestGap = (times: number[], from: number, to: number) =>
  Math.round(Math.max(...[...times, to].map((at, index) => at - (index ? times[index - 1] : from))) / 1000);

test("a full tracking session is the same with the results page open", async () => {
  test.setTimeout(2 * PART_MS + 5 * 60_000);
  admin = await asAdmin("super");
  await admin.patch("/settings/tracking", { screenshot_enabled: true, screenshot_interval_minutes: 1, screenshots_per_interval: 1 });
  const person = seed().employees.day;
  desktop = await launchDesktop(newDesktopProfile("tracking-results"));
  const { window, app } = desktop;

  await app.evaluate(({ desktopCapturer, nativeImage, powerMonitor }) => {
    const counters = { captures: 0, worstLagMs: 0, times: [] as number[] };
    (globalThis as any).__k024 = counters;
    const pixels = Buffer.alloc(1280 * 720 * 4, 90);
    const thumbnail = nativeImage.createFromBitmap(pixels, { width: 1280, height: 720 });
    desktopCapturer.getSources = (async () => {
      counters.captures += 1;
      counters.times.push(Date.now());
      return [{ id: "screen:0:0", name: "Synthetic", display_id: "0", thumbnail, appIcon: null }];
    }) as any;
    // Nobody types on the test machine; the person counts as active.
    powerMonitor.getSystemIdleTime = () => 0;
    let last = Date.now();
    setInterval(() => {
      counters.worstLagMs = Math.max(counters.worstLagMs, Date.now() - last - 100);
      last = Date.now();
    }, 100);
  });
  const counters = () =>
    app.evaluate(() => {
      const now = { ...(globalThis as any).__k024 } as Counters;
      (globalThis as any).__k024.worstLagMs = 0;
      return now;
    });

  await signIn(window, person.email, seed().employeePassword);
  await poll("enrolled", () => desktop!.status(), (s) => s.enrolled === true);
  await swal(window).click("Start work");
  await poll("tracking", () => desktop!.status(), (s) => s.trackingStatus === "active");
  await poll("capture allowed", () => desktop!.status(), (s) => s.screenshotCaptureActive === true, { timeoutMs: 90_000 });

  const session = async () => {
    const rows = await admin!.get<any>(`/employees/${person.id}/sessions`);
    return (Array.isArray(rows) ? rows : rows.items ?? []).find((row: any) => !row.ended_at);
  };
  const shots = async () => {
    const rows = await admin!.get<any>(`/screenshots?employee_id=${person.id}&page_size=100`);
    return ((Array.isArray(rows) ? rows : rows.items) ?? []).length;
  };
  const read = async () => ({ at: Date.now(), active: Number((await session()).active_seconds), shots: await shots(), ...(await counters()) });

  async function part(work: (until: number) => Promise<void>) {
    await poll("session on the server", async () => (await session()) ?? null, (row) => row !== null, { timeoutMs: 60_000 });
    // Start just after a server update, so both parts are read the same way.
    const from = Number((await session()).active_seconds);
    await poll("next server update", session, (row) => Number(row.active_seconds) > from, { timeoutMs: 60_000 });
    const before = await read();
    await work(Date.now() + PART_MS);
    const mark = Number((await session()).active_seconds);
    await poll("last server update", session, (row) => Number(row.active_seconds) > mark, { timeoutMs: 60_000 });
    const after = await read();
    const seconds = (after.at - before.at) / 1000;
    return {
      seconds: Math.round(seconds),
      tracked: after.active - before.active,
      missing: Math.round(seconds - (after.active - before.active)),
      captures: after.captures - before.captures,
      stored: after.shots - before.shots,
      worstLagMs: after.worstLagMs,
      longestGapSeconds: longestGap(after.times.filter((at) => at >= before.at), before.at, after.at),
    };
  }

  const tracker = await part(async (until) => {
    while (Date.now() < until) await window.waitForTimeout(1_000);
  });

  await window.getByRole("navigation", { name: "Primary navigation" }).getByRole("button", { name: /Assessments/ }).click();
  const own = window.locator(".s24-own");
  await expect(own.getByRole("heading", { name: "Trends", exact: true })).toBeVisible();
  const results = await part(async (until) => {
    const middle = until - PART_MS / 2;
    let dropped = false;
    while (Date.now() < until) {
      // Read charts, open tables and results, scroll: what a person does here.
      const plots = own.locator(".s24-plot-area");
      for (let index = 0; index < Math.min(4, await plots.count()); index += 1) {
        await plots.nth(index).focus();
        await window.keyboard.press("Home");
        await window.keyboard.press("End");
      }
      const figure = own.locator(".s24-figure").first();
      await figure.getByRole("button", { name: "Table" }).click();
      await figure.getByRole("button", { name: "Chart" }).click();
      await window.evaluate(async () => { await (window as any).khaliduo.questionnaireResults(); });
      if (!dropped && Date.now() > middle) {
        dropped = true;
        await setNetwork({ kind: "offline" });
        await window.waitForTimeout(15_000);
        await expect(own.getByRole("heading", { name: "Trends", exact: true })).toBeVisible();
        await setNetwork({ kind: "online" });
      }
      await window.waitForTimeout(1_000);
    }
  });
  console.log("TRACKING", JSON.stringify({ tracker, results }));

  expect((await desktop.status()).trackingStatus).toBe("active");
  for (const measured of [tracker, results]) {
    // The server is told every 10 seconds, so one update either way.
    expect(Math.abs(measured.missing)).toBeLessThanOrEqual(12);
    expect(measured.captures).toBeGreaterThanOrEqual(1);
    // One picture at a random moment (10% to 90%) of every minute: 108 seconds apart at most.
    expect(measured.longestGapSeconds).toBeLessThanOrEqual(112);
    expect(measured.worstLagMs).toBeLessThan(1_500);
  }
  // Every picture taken arrives, also those taken while offline.
  const taken = (await counters()).captures;
  await poll("all screenshots stored", shots, (count) => count >= taken, { timeoutMs: 90_000 });

  // Quitting ends the work session on the server.
  const { pageErrors } = desktop;
  await desktop.quit();
  desktop = undefined;
  await poll("session ended", async () => (await session()) ?? null, (open) => open === null);
  expect(pageErrors).toEqual([]);
});
