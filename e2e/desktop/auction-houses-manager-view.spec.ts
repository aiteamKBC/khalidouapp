// Manage houses inside the tracker (spec 023): however it closes, the tracker's window stays and time goes on, and
// nothing of the person who was signed in there is left behind.
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { asAdmin, poll, seed, type EmployeeKey } from "../fixtures/api.ts";
import { launchDesktop, nav, newDesktopProfile, signInInTurn, swal, type Desktop } from "../fixtures/desktop.ts";
import { houses, needsHouses } from "../fixtures/houses.ts";
import { WEB_URL } from "../lib/env.ts";

let desktop: Desktop | undefined;
test.beforeEach(() => needsHouses());
test.afterEach(async ({}, info) => {
  if (desktop && info.status !== info.expectedStatus) {
    await info.attach("desktop-console", { body: desktop.consoleLog.join("\n"), contentType: "text/plain" });
  }
  desktop?.kill();
  desktop = undefined;
});

const work = () => desktop!.window.locator(".work-view");
const screens = () => work().locator(".manage-houses");
const openWork = () =>
  desktop!.window.getByRole("navigation", { name: "Primary navigation" }).getByRole("button", { name: "Work", exact: true }).click();

/** A signed-in tracker that counts time, on the Work view. */
async function working(key: EmployeeKey) {
  desktop = await launchDesktop(newDesktopProfile(`manage-${key}`));
  const { app, window, status } = desktop;
  await app.evaluate(({ app: electronApp, BrowserWindow }) => {
    const g = globalThis as any;
    g.__gone = [];
    g.__asked = [];
    BrowserWindow.getAllWindows()[0]!.webContents.on("render-process-gone", (_event: unknown, details: any) => g.__gone.push(details.reason));
    // Every address the managers' view goes to or loads from, and the sign-in it was given.
    electronApp.on("web-contents-created", (_event: unknown, contents: any) => {
      if (contents.getType() !== "webview") return;
      g.__guestSession = contents.session;
      if (g.__route) void contents.session.setProxy({ proxyRules: g.__route, proxyBypassRules: "<-loopback>" });
      contents.on("did-start-navigation", (details: any) => {
        const token = new URLSearchParams(new URL(details.url).hash.slice(1)).get("handoff");
        if (token) g.__handoff = token;
      });
      contents.session.webRequest.onBeforeRequest((details: any, answer: any) => {
        g.__asked.push(details.url);
        answer({});
      });
    });
  });
  await signInInTurn(window, seed().employees[key].email, seed().employeePassword);
  await swal(window).click("Start work");
  await poll("tracking", status, (one) => one.trackingStatus === "active" && Boolean(one.sessionStartedAt));
  await openWork();
}
/** Opens the managers' screens and gives back the page in there. */
async function enter(): Promise<Page> {
  await work().getByRole("button", { name: /^Manage houses/ }).click();
  await expect(work().locator('.manage-houses[data-state="open"]')).toBeVisible({ timeout: 60_000 });
  const page = desktop!.app.windows().find((one) => one.url().includes("/auction-houses"))!;
  await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible({ timeout: 30_000 });
  return page;
}
const guests = () => desktop!.app.evaluate(({ webContents }) => webContents.getAllWebContents().filter((one: any) => one.getType() === "webview").length);
/** The same window, the same session, and the clock goes on. */
async function stillWorking(before: any) {
  expect(await desktop!.app.evaluate(() => (globalThis as any).__gone)).toEqual([]);
  await expect.poll(guests).toBe(0);
  const now = await poll("time goes on", desktop!.status, (one) => one.workedTodaySeconds > before.workedTodaySeconds);
  expect([now.trackingStatus, now.trackingPaused, now.sessionStartedAt]).toEqual(["active", false, before.sessionStartedAt]);
  await expect(desktop!.window.getByRole("navigation", { name: "Primary navigation" })).toBeVisible();
}

test("manage houses: Back leads to Work and time goes on", async () => {
  test.setTimeout(4 * 60_000);
  await working("laila");
  const page = await enter();
  const before = await desktop!.status();
  // The page goes away with its own click, so nothing in there can report back.
  await page.getByRole("link", { name: "Back to my portal" }).evaluate((link) => void setTimeout(() => (link as HTMLElement).click()));
  await expect(screens()).toHaveCount(0);
  await expect(work().getByRole("heading", { level: 1, name: "My work" })).toBeVisible();
  await stillWorking(before);
});

test("manage houses: leaving Work closes it and time goes on", async () => {
  test.setTimeout(4 * 60_000);
  await working("laila");
  await enter();
  const before = await desktop!.status();
  await nav(desktop!.window, "Tracker");
  await expect(screens()).toHaveCount(0);
  await stillWorking(before);
});

test("manage houses: a page that closes itself leads back to Work and time goes on", async () => {
  test.setTimeout(4 * 60_000);
  await working("laila");
  await enter();
  const before = await desktop!.status();
  await desktop!.app.evaluate(({ webContents }) => {
    const guest = webContents.getAllWebContents().find((one: any) => one.getType() === "webview")!;
    void guest.executeJavaScript("setTimeout(() => window.close()), 1").catch(() => undefined);
  });
  await expect(screens()).toHaveCount(0);
  await expect(work().getByRole("heading", { level: 1, name: "My work" })).toBeVisible();
  await stillWorking(before);
});

test("manage houses: a page that crashes says so, opens again, and time goes on", async () => {
  test.setTimeout(4 * 60_000);
  await working("laila");
  await enter();
  const before = await desktop!.status();
  await desktop!.stopFilming();
  await desktop!.app.evaluate(({ webContents }) =>
    webContents.getAllWebContents().find((one: any) => one.getType() === "webview")!.forcefullyCrashRenderer());
  await expect(work().getByText("The managers' screens did not open.")).toBeVisible();
  await stillWorking(before);
  await work().getByRole("button", { name: "Try again" }).click();
  await expect(work().locator('.manage-houses[data-state="open"]')).toBeVisible({ timeout: 60_000 });
});

/** The way of the managers' view to the portal, over a line this test can cut. */
async function line() {
  let onPage: ((response: http.ServerResponse) => void) | null = null;
  const server = http.createServer((request, response) => {
    if (onPage && request.headers["sec-fetch-dest"]?.toString().match(/document|webview|iframe/)) return void onPage(response);
    const { host, pathname, search, port } = new URL(request.url!);
    const onward = http.request({ host: host.split(":")[0], port, path: pathname + search, method: request.method, headers: request.headers }, (answer) => {
      response.writeHead(answer.statusCode!, answer.headers);
      answer.pipe(response);
    });
    onward.on("error", () => response.destroy());
    request.pipe(onward);
  });
  server.on("connect", (request, socket) => {
    const [host, port] = request.url!.split(":");
    const onward = net.connect(Number(port), host, () => {
      socket.write("HTTP/1.1 200 OK\r\n\r\n");
      onward.pipe(socket);
      socket.pipe(onward);
    });
    onward.on("error", () => socket.destroy());
    socket.on("error", () => onward.destroy());
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    address: `127.0.0.1:${(server.address() as net.AddressInfo).port}`,
    /** Resolves when the page is asked for; it then waits for an answer that never comes. */
    hold: () => new Promise<http.ServerResponse>((resolve) => { onPage = resolve; }),
    mend: () => { onPage = null; },
    close: () => { server.closeAllConnections(); server.close(); },
  };
}

test("manage houses: a network drop while it loads says so and time goes on", async () => {
  test.setTimeout(5 * 60_000);
  const wire = await line();
  try {
    await working("laila");
    await desktop!.app.evaluate((_electron, address) => void ((globalThis as any).__route = address), wire.address);
    const manage = () => work().getByRole("button", { name: /^Manage houses/ }).click();
    const failed = work().getByText("The managers' screens did not open.");
    const again = work().getByRole("button", { name: "Try again" });

    // The line goes dead before the page answers.
    let asked = wire.hold();
    await manage();
    let response = await asked;
    const before = await desktop!.status();
    await expect(work().getByText("Opening the houses you manage")).toBeVisible();
    response.destroy();
    await expect(failed).toBeVisible();
    await stillWorking(before);
    // The failure may be in the log, the sign-in is not.
    await expectNoSignInKept();

    // Half a page arrives and nothing after it.
    asked = wire.hold();
    await again.click();
    response = await asked;
    response.writeHead(200, { "content-type": "text/html", "content-length": "90000" });
    response.write("<!doctype html><title>Half</title><p>Half a page");
    await desktop!.window.waitForTimeout(1_000);
    response.destroy();
    await expect(failed).toBeVisible({ timeout: 60_000 });
    await stillWorking(before);

    // Going back while the page is still awaited.
    asked = wire.hold();
    await again.click();
    await asked;
    await work().getByRole("button", { name: "Back to my work" }).click();
    await expect(screens()).toHaveCount(0);
    await stillWorking(before);

    // The line is back, and so are the houses.
    wire.mend();
    await enter();
  } finally {
    wire.close();
  }
});

test("manage houses: signing out closes it, and the next person finds only their own houses", async () => {
  test.setTimeout(6 * 60_000);
  // Lamia Late manages one house that nobody else does.
  const admin = await asAdmin("super");
  const { houses: known } = await admin.get<any>("/auction-houses");
  if (!known.some((one: any) => one.name.en === "Reading house")) {
    const team = await admin.post<any>("/teams", { name: "Reading team" });
    await admin.post("/auction-houses", { name: { en: "Reading house", ar: "بيت القراءة" }, team_ids: [team.id], manager_ids: [seed().employees.late.id] });
  }
  await working("laila");
  let page = await enter();
  const laila = await desktop!.status();
  await expect(page.getByText(houses().design.name).first()).toBeVisible();
  expect(await page.evaluate(() => sessionStorage.length)).toBeGreaterThan(0);
  await desktop!.app.evaluate(() => void ((globalThis as any).__lailaSession = (globalThis as any).__guestSession));

  // The view is gone as soon as signing out starts, not when the last sync ends.
  await desktop!.window.evaluate(() => void (window as any).khaliduo.logout());
  await expect.poll(guests, { timeout: 5_000 }).toBe(0);
  await expect(desktop!.window.locator('input[type="email"]')).toBeVisible({ timeout: 60_000 });
  expect(await desktop!.app.evaluate(() => (globalThis as any).__gone)).toEqual([]);
  // What it kept is gone too: a page in the very same session finds nothing.
  const kept = await desktop!.app.evaluate(async ({ BrowserWindow }, address) => {
    const session = (globalThis as any).__lailaSession;
    session.webRequest.onBeforeRequest(null);
    const probe = new BrowserWindow({ show: false, webPreferences: { session } });
    await probe.loadURL(`${address}/favicon.ico`).catch(() => undefined);
    const found = await probe.webContents.executeJavaScript("[localStorage.length, sessionStorage.length, document.cookie]");
    probe.destroy();
    return { found, cookies: (await session.cookies.get({})).length, disk: session.getStoragePath() };
  }, WEB_URL);
  expect(kept).toEqual({ found: [0, 0, ""], cookies: 0, disk: null });

  // A computer belongs to one person until HR hands it over.
  const { deviceId } = laila;
  const handOver = (key: EmployeeKey) =>
    admin.post(`/devices/${deviceId}/reassign`, { employee_id: seed().employees[key].id });
  await handOver("late");
  try {
  const answers: string[] = [];
  await signInInTurn(desktop!.window, seed().employees.late.email, seed().employeePassword);
  await swal(desktop!.window).click("Not working");
  await openWork();
  page = await enter();
  page.on("response", (response) => void response.text().then((text) => answers.push(text), () => undefined));
  await expect(page.getByText("Reading house").first()).toBeVisible();
  await page.getByRole("navigation", { name: "Manage houses" }).getByRole("link", { name: /^Requests/ }).click();
  await page.getByRole("navigation", { name: "Manage houses" }).getByRole("link", { name: /^Houses/ }).click();
  await expect(page.getByText("Reading house").first()).toBeVisible();
  await expect(page.locator("body")).not.toContainText(houses().design.name);
  await expect(page.locator("body")).not.toContainText("Laila");
  expect(answers.join("\n")).not.toContain(houses().design.id);
  } finally {
    await handOver("laila");
  }
});

test("manage houses: quitting the tracker with it open ends cleanly and keeps the time", async () => {
  test.setTimeout(4 * 60_000);
  await working("laila");
  await enter();
  const before = await poll("some time", desktop!.status, (one) => one.workedTodaySeconds > 2);
  const child = desktop!.app.process();
  await desktop!.quit();
  expect(child.exitCode).toBe(0);
  const { profile } = desktop!;
  desktop = await launchDesktop(profile);
  await swal(desktop.window).click("Start work");
  const after = await poll("the time is still there", desktop.status, (one) => one.enrolled && one.workedTodaySeconds >= before.workedTodaySeconds, { timeoutMs: 60_000 });
  expect(after.employeeName).toBe(seed().employees["laila"].name);
});

test("manage houses: a tracker window that crashes with it open comes back by itself and time goes on", async () => {
  test.setTimeout(4 * 60_000);
  await working("laila");
  await enter();
  const { app } = desktop!;
  const read = () => app.evaluate(async ({ BrowserWindow }) => {
    const { webContents } = BrowserWindow.getAllWindows()[0]!;
    if (webContents.isCrashed() || webContents.isLoading()) return null;
    // A page that goes away never answers.
    return Promise.race([
      webContents.executeJavaScript("window.khaliduo.getAgentStatus()").catch(() => null),
      new Promise((resolve) => setTimeout(() => resolve(null), 2_000)),
    ]);
  }) as Promise<any>;
  const before = await read();
  await desktop!.stopFilming();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.webContents.forcefullyCrashRenderer());
  const after = await poll("the window is back", read, (one) => one !== null && one.workedTodaySeconds > before.workedTodaySeconds);
  expect([after.trackingStatus, after.sessionStartedAt]).toEqual(["active", before.sessionStartedAt]);
  expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.webContents.executeJavaScript("document.querySelector('#root').innerText.length > 0"))).toBe(true);
  expect(await guests()).toBe(0);
});

test("manage houses: only the houses open in there, no window, no file, and the sign-in is kept nowhere", async () => {
  test.setTimeout(5 * 60_000);
  await working("laila");
  const page = await enter();
  const at = () => page.url();
  for (const address of ["/payroll", "/attendance/daily", "/employees", "/overview", "https://example.com/", "file:///C:/Windows/win.ini"]) {
    await page.evaluate((to) => { setTimeout(() => { location.href = to; }); }, address);
    await page.waitForTimeout(400);
    expect(new URL(at()).pathname, address).toBe("/auction-houses");
    expect(new URL(at()).origin, address).toBe(new URL(WEB_URL).origin);
  }
  // A new window is refused, and so is a file. The person is told where these open.
  // As a bidder's own link does.
  await page.evaluate(() => {
    const link = document.createElement("a");
    link.href = "https://example.com/";
    link.target = "_blank";
    link.click();
  });
  const told = work().getByText("Links and files open only in the browser.");
  await expect(told).toBeVisible();
  const dismiss = work().locator(".manage-refused").getByRole("button", { name: "Close" });
  // Electron's guest has a separate input surface. A visible host button must also be outside it.
  await expect.poll(() => dismiss.evaluate((button) => {
    const view = button.closest(".manage-houses")!.querySelector("webview")!;
    return button.getBoundingClientRect().bottom <= view.getBoundingClientRect().top;
  })).toBe(true);
  // CDP mouse dispatch can stall when focus crosses from an Electron guest after a denied popup.
  // On the dedicated foreground VM send a real down/up to the host at the verified screen position.
  // Never activate the developer's machine when running this test in the background.
  if (process.env.E2E_FOREGROUND === "1") {
    await desktop!.showWindow();
    await expect(dismiss).toBeEnabled();
    const point = await dismiss.evaluate((button) => {
      const box = button.getBoundingClientRect();
      const x = Math.round(box.left + box.width / 2);
      const y = Math.round(box.top + box.height / 2);
      if (!button.contains(document.elementFromPoint(x, y))) throw new Error("Close button covered");
      return { x, y };
    });
    await desktop!.app.evaluate(({ BrowserWindow }, center) => {
      const host = BrowserWindow.getAllWindows()[0]!.webContents;
      host.focus();
      const zoom = host.getZoomFactor();
      const x = Math.round(center.x * zoom), y = Math.round(center.y * zoom);
      host.sendInputEvent({ type: "mouseMove", x, y });
      host.sendInputEvent({ type: "mouseDown", x, y, button: "left", clickCount: 1 });
      host.sendInputEvent({ type: "mouseUp", x, y, button: "left", clickCount: 1 });
    }, point);
  } else {
    await dismiss.click();
  }
  await expect(told).toHaveCount(0);
  await expect(screens().locator("webview")).toBeVisible();
  await page.evaluate(() => {
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob(["invented"]));
    link.download = "should-not-arrive.txt";
    link.click();
  });
  await expect(told).toBeVisible();
  expect(filesUnder(desktop!.profile.root).filter((one) => one.includes("should-not-arrive"))).toEqual([]);
  // A frame of another page inside the page.
  await page.evaluate((to) => {
    const frame = document.createElement("iframe");
    frame.src = to;
    document.body.append(frame);
  }, `${WEB_URL}/payroll`);
  await page.waitForTimeout(800);
  expect(page.frames().map((one) => one.url()).filter((url) => url.includes("/payroll"))).toEqual([]);
  expect(await desktop!.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)).toBe(1);
  expect(await desktop!.openedUrls()).toEqual([]);

  const history = await desktop!.app.evaluate(({ webContents }) =>
    webContents.getAllWebContents().find((one: any) => one.getType() === "webview")!.navigationHistory.getAllEntries().map((one: any) => one.url));
  expect(history.length).toBeGreaterThan(0);
  expect(history.filter((url: string) => url.includes("handoff"))).toEqual([]);
  expect(await page.evaluate(() => location.href + document.referrer)).not.toContain("handoff");
  await expectNoSignInKept();
});

function filesUnder(root: string): string[] {
  return fs.readdirSync(root, { recursive: true, encoding: "utf8" }).map((name) => path.join(root, name));
}
/** The value is known from the first address of the view. It is in no request address and in no file of the tracker. */
async function expectNoSignInKept() {
  const { token, asked, logs } = await desktop!.app.evaluate(({ app }) => {
    const g = globalThis as any;
    return { token: g.__handoff as string, asked: g.__asked as string[], logs: app.getPath("logs") };
  });
  expect(token?.length).toBeGreaterThan(20);
  expect(asked.length).toBeGreaterThan(0);
  expect(asked.filter((url) => url.split("#")[0]!.includes(token))).toEqual([]);
  const kept = [...new Set([...filesUnder(desktop!.profile.root), ...(fs.existsSync(logs) ? filesUnder(logs) : [])])].filter((file) => {
    try {
      return fs.statSync(file).isFile() && fs.readFileSync(file).includes(token);
    } catch {
      return false; // A file the running tracker keeps locked.
    }
  });
  expect(kept).toEqual([]);
  expect(desktop!.consoleLog.join("\n")).not.toContain(token);
}
