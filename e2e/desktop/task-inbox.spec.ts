import crypto from "node:crypto";
import { expect, test } from "@playwright/test";
import { asAdmin, seed } from "../fixtures/api.ts";
import {
  launchDesktop,
  newDesktopProfile,
  signIn,
  swal,
  type Desktop,
} from "../fixtures/desktop.ts";

let desktop: Desktop | undefined;
test.afterEach(async ({}, info) => {
  if (desktop && info.status !== info.expectedStatus) {
    await info.attach("desktop-state", { body: await desktop.window.locator("body").innerText().catch(() => "Renderer unavailable"), contentType: "text/plain" });
    await info.attach("desktop-screen", { body: await desktop.window.screenshot(), contentType: "image/png" });
  }
  desktop?.kill();
});

test("desktop light default, task badge, scoped rows and authenticated portal handoff", async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const admin = await asAdmin("super");
  test.skip(
    !(await admin.get("/task-delivery/status")).enabled,
    "Opt-in points workflow is disabled.",
  );
  const project = await admin.post("/projects", {
    team_id: seed().teams.a.id,
    name: `Desktop points ${crypto.randomUUID()}`,
  });
  const task = await admin.post("/tasks", {
    project_id: project.id,
    name: `Desktop assignment ${crypto.randomUUID()}`,
    assignee_employee_id: seed().employees.day.id,
    delivery: {
      points: 10,
      acceptance_criteria: "Deliver all requested outputs.",
    },
  });
  const auction = await admin.post("/tasks", {
    project_id: project.id,
    name: `Desktop auction ${crypto.randomUUID()}`,
    delivery: {
      mode: "selected_auction",
      points: 50,
      acceptance_criteria: "Verified output by the agreed deadline.",
      eligible_employee_ids: [seed().employees.day.id],
    },
  });
  desktop = await launchDesktop(newDesktopProfile("task-inbox"));
  const { window } = desktop;
  await expect
    .poll(() => window.evaluate(() => localStorage.getItem("khaliduo-theme")))
    .toBe("light");
  // The existing acknowledged native seam captures external browser handoffs.
  await signIn(window, seed().employees.day.email, seed().employeePassword);
  await swal(window).click("Not working");
  await expect
    .poll(() =>
      window.evaluate(
        async () =>
          (await (window as any).khaliduo.getTaskNotifications()).enabled,
      ),
    )
    .toBe(true);
  await window.getByRole("button", { name: "Tasks", exact: true }).click();
  const inbox = window.locator(".task-inbox");
  const ownRow = inbox
    .locator(".task-inbox-row")
    .filter({ hasText: task.name });
  await expect(ownRow).toBeVisible();
  await expect(ownRow).toContainText("10");
  // A contained grid item with automatic margins can shrink to its padding.
  // Text visibility alone missed task names rendering one character per line.
  for (const width of [1280, 980, 2560]) {
    await desktop.app.evaluate(({ BrowserWindow }, contentWidth) => {
      BrowserWindow.getAllWindows()[0].setContentSize(contentWidth, 820);
    }, width);
    await expect.poll(() => window.evaluate(() => window.innerWidth)).toBe(width);
    await expect.poll(async () => {
      const title = await ownRow.locator("h2").boundingBox();
      return title?.width ?? 0;
    }, { message: "Task names need enough horizontal space to remain readable" }).toBeGreaterThan(240);
    await expect.poll(async () => {
      return ownRow.locator("h2").evaluate((title) =>
        title.getBoundingClientRect().height / Number.parseFloat(getComputedStyle(title).lineHeight),
      );
    }, { message: "A normal task name should fit within three lines" }).toBeLessThanOrEqual(3);
    const action = ownRow.getByRole("button", { name: "Open task" });
    await expect(action).toBeInViewport({ ratio: 1 });
    expect(await inbox.evaluate((page) => page.scrollWidth - page.clientWidth)).toBeLessThanOrEqual(1);
  }
  await ownRow.getByRole("button", { name: "Open task" }).click();
  await expect
    .poll(() => desktop!.openedUrls().then((urls) => urls.length))
    .toBe(1);
  const handoff = (await desktop.openedUrls())[0];
  expect(new URL(handoff).searchParams.get("task_id")).toBe(task.id);
  const portalContext = await browser.newContext();
  const portal = await portalContext.newPage();
  await portal.goto(handoff);
  await expect(
    portal.getByRole("region", { name: "Achievement points and submission" }),
  ).toContainText("10");
  await expect
    .poll(() =>
      window.evaluate(
        async (id) =>
          (await (window as any).khaliduo.getTaskNotifications()).items.some(
            (item: any) => item.task_id === id,
          ),
        task.id,
      ),
    )
    .toBe(false);
  await inbox.getByRole("tab", { name: "Available auctions" }).click();
  const auctionRow = inbox
    .locator(".task-inbox-row")
    .filter({ hasText: auction.name });
  await expect(auctionRow).toBeVisible();
  await auctionRow.getByRole("button", { name: "View and offer" }).click();
  await expect
    .poll(() => desktop!.openedUrls().then((urls) => urls.length))
    .toBe(2);
  const auctionHandoff = (await desktop.openedUrls())[1];
  expect(new URL(auctionHandoff).searchParams.get("view")).toBe("auctions");
  await portal.goto(auctionHandoff);
  await portal.getByLabel("Your points offer").fill("32");
  await portal.getByRole("button", { name: "Save offer" }).click();
  await expect(
    portal.getByRole("region", { name: "Available team auctions" }),
  ).toContainText("Your offer: 32 points");
  expect(desktop.pageErrors).toEqual([]);
  await portalContext.close();
});
