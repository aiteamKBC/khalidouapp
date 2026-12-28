// The whole life of one task (spec 023, section 15): published in the dashboard, bid on in the portal and in
// the tracker, awarded, done and handed in from the tracker, sent back with a ticket, accepted, points posted.
import crypto from "node:crypto";
import { expect, test } from "@playwright/test";
import { asAdmin, employeeLogin, poll, request, seed } from "../fixtures/api.ts";
import { launchDesktop, newDesktopProfile, signIn, swal, type Desktop } from "../fixtures/desktop.ts";
import { employee, manager, needsHouses, openWork, publish, trackerReceived } from "../fixtures/houses.ts";

let desktop: Desktop | undefined;
test.beforeEach(() => needsHouses());
test.afterEach(async ({}, info) => {
  if (desktop && info.status !== info.expectedStatus) {
    await info.attach("desktop-state", { body: await desktop.window.locator("body").innerText().catch(() => "Renderer unavailable"), contentType: "text/plain" });
    await info.attach("desktop-console", { body: desktop.consoleLog.join("\n"), contentType: "text/plain" });
  }
  desktop?.kill();
  desktop = undefined;
});

const PORTAL = "/employee-portal/auction-houses";

async function openTracker(name: string) {
  desktop = await launchDesktop(newDesktopProfile(name));
  const { window } = desktop;
  await signIn(window, seed().employees.karim.email, seed().employeePassword);
  await swal(window).click("Not working");
  const nav = window.getByRole("navigation", { name: "Primary navigation" });
  const work = window.locator(".work-view");
  return {
    window,
    nav,
    work,
    /** Leaving and coming back asks the server again. */
    async open(view: "My work" | "Auctions") {
      // An open task covers the window: nothing behind it can be pressed.
      const task = work.getByRole("dialog");
      if (await task.count()) await task.getByRole("button", { name: "Close", exact: true }).click();
      await expect(task).toHaveCount(0);
      await nav.getByRole("button", { name: "Tracker", exact: true }).click();
      await nav.getByRole("button", { name: "Work", exact: true }).click();
      await expect(work.getByRole("heading", { level: 1, name: "My work" })).toBeVisible();
      if (view === "Auctions") await work.getByRole("button", { name: /^Auctions/ }).click();
    },
  };
}

test("houses: one task from the sealed bid in the tracker to its posted points", async ({ browser }) => {
  test.setTimeout(6 * 60_000);
  const title = `Window sticker ${crypto.randomUUID().slice(0, 8)}`;
  const { id } = await publish(await asAdmin("mona"), title);
  const token = await employeeLogin("karim");
  const balance = async () => Number((await request("GET", `${PORTAL}/points`, { token })).balance);
  const before = await balance();

  // Bid: Nour in the portal, Karim in the tracker. Each sees a number of bids and no more.
  const nour = await employee(browser, "nour");
  const portal = await openWork(nour.page, "Auctions");
  await portal.getByRole("button", { name: `Prepare a bid : ${title}` }).click();
  await portal.getByRole("textbox", { name: "I will do it for" }).fill("28");
  await portal.getByRole("textbox", { name: "Why you (optional)" }).fill("NOUR-SEALED-PROPOSAL");
  await portal.getByRole("button", { name: "Review my bid" }).click();
  await portal.getByRole("button", { name: "Seal my bid of 28 points" }).click();
  await expect(portal.getByRole("heading", { name: "Your bid is sealed" })).toBeVisible();

  const answers = await trackerReceived();
  const { window, work, open } = await openTracker("houses-journey");
  await open("Auctions");
  await work.getByRole("button", { name: `Prepare a bid : ${title}` }).click();
  await expect(work).toContainText(/1\s*sealed bid/);
  await work.getByRole("textbox", { name: "I will do it for" }).fill("22");
  await work.getByRole("button", { name: "Review my bid" }).click();
  await work.getByRole("button", { name: "Seal my bid of 22 points" }).click();
  await expect(work.getByRole("heading", { name: "Your bid is sealed" })).toBeVisible();
  await expect(window.locator("body")).not.toContainText(/NOUR-SEALED-PROPOSAL|Nour Nabil/);
  // Nor did the server send it: every answer the tracker received until now.
  const sent = await answers.read();
  await answers.stop();
  expect(sent, "the tracker did read this auction").toContain(title);
  expect(sent).not.toContain("NOUR-SEALED-PROPOSAL");
  const { bids } = await (await asAdmin("mona")).get(`/auction-houses/tasks/${id}/bids`);
  const other = bids.find((one: any) => one.person.id === seed().employees.nour.id);
  expect(sent).not.toContain(other.id);

  // Compare and award in the dashboard.
  const mona = await manager(browser, "mona");
  await mona.page.goto(`/auction-houses/task/${id}/bids`);
  await expect(mona.page.getByRole("article", { name: "Nour Nabil" })).toContainText("NOUR-SEALED-PROPOSAL");
  await mona.page.getByRole("button", { name: "Close now" }).click();
  await mona.page.getByRole("button", { name: "Close the auction" }).click();
  await mona.page.getByRole("article", { name: "Karim Kamal" }).getByRole("button", { name: "Choose this bid" }).click();
  await mona.page.getByRole("form", { name: "Award the task" }).getByRole("button", { name: "Award the task" }).click();
  await expect(mona.page.getByText("Task awarded", { exact: true })).toBeVisible();

  // Take over and hand in, in the tracker.
  await open("My work");
  await work.getByRole("button", { name: title }).click();
  const task = work.getByRole("dialog", { name: title });
  await expect(task).toContainText("22 points");
  await task.getByRole("button", { name: "Start work" }).click();
  await expect(task).toContainText("In progress");
  await task.getByRole("button", { name: "Hand in the work" }).click();
  await task.getByRole("textbox", { name: "What you did" }).fill("First sticker");
  await task.getByRole("button", { name: "Hand in the work" }).click();
  await expect(work.getByText("Work handed in", { exact: true }).first()).toBeVisible();

  // The manager finds something wrong.
  await mona.page.goto(`/auction-houses/reviews?task=${id}`);
  await expect(mona.page.getByText("First sticker").first()).toBeVisible();
  await mona.page.getByRole("button", { name: "Open a ticket" }).first().click();
  await mona.page.getByRole("textbox", { name: "What is wrong" }).fill("Wrong colour");
  await mona.page.getByRole("textbox", { name: "What to change" }).fill("Use the plum of the house.");
  await mona.page.getByRole("button", { name: "Open the ticket" }).click();
  await expect(mona.page.getByText("Ticket opened", { exact: true })).toBeVisible();
  await expect(mona.page.getByRole("button", { name: /^Accept and post/ })).toHaveCount(0);
  expect(await balance(), "nothing is posted before acceptance").toBe(before);

  // Karim fixes it and hands in again.
  await open("My work");
  await work.getByRole("button", { name: title }).click();
  const tickets = task.getByRole("group", { name: "Tickets" });
  await expect(tickets).toContainText("Use the plum of the house.");
  await tickets.getByRole("textbox", { name: "Your reply" }).fill("Plum now");
  await tickets.getByRole("button", { name: "Mark fixed" }).click();
  await expect(tickets).toContainText("Plum now");
  await task.getByRole("button", { name: "Hand in again" }).first().click();
  await task.getByRole("textbox", { name: "What you did" }).fill("Second sticker");
  await task.getByRole("button", { name: "Hand in again" }).last().click();
  await expect(work.getByText("Work handed in", { exact: true }).first()).toBeVisible();

  // The ticket is closed, the work accepted, and the points are posted once.
  await mona.page.goto(`/auction-houses/reviews?task=${id}`);
  await expect(mona.page.getByText("Second sticker").first()).toBeVisible();
  await mona.page.getByRole("button", { name: "Close ticket" }).click();
  await mona.page.getByRole("button", { name: "Accept and post 22 points" }).click();
  await expect(mona.page.getByText("Work accepted", { exact: true }).first()).toBeVisible();
  await poll("the points to arrive", balance, (value) => value === before + 22);
  await open("My work");
  await work.getByRole("button", { name: "My points" }).click();
  await expect(work).toContainText(new RegExp(`${before + 22}\\s*points in your balance`));

  expect(desktop!.pageErrors).toEqual([]);
  mona.assertClean("dashboard");
  nour.assertClean("portal");
});

test("houses: the work screens of the tracker open in Arabic too", async () => {
  const { work, open } = await openTracker("houses-arabic");
  await open("My work");
  const english = work.getByRole("group", { name: "Choose a view" });
  await english.getByRole("button", { name: "Leaderboard" }).click();
  await expect(work.getByRole("list", { name: "Full ranking" })).toBeVisible();
  await english.getByRole("button", { name: "My statistics" }).click();
  await expect(work.getByRole("region", { name: "Karim Kamal" })).toBeVisible();
  await expect(work.locator(".ah")).toHaveAttribute("dir", "ltr");
  await work.getByRole("group", { name: "Language" }).getByRole("button", { name: "العربية" }).click();
  await expect(work.locator(".ah")).toHaveAttribute("dir", "rtl");
  const views = work.getByRole("group", { name: "اختيار القسم" });
  await views.getByRole("button").nth(1).click();
  await expect(work).toContainText("بيت الاستوديو");
  await views.getByRole("button", { name: "لوحة الصدارة" }).click();
  await expect(work.getByRole("list", { name: "الترتيب الكامل" })).toBeVisible();
  await views.getByRole("button", { name: "إحصائياتي" }).click();
  await expect(work.getByRole("heading", { level: 1, name: "إحصائياتي" })).toBeVisible();
  await expect(work).not.toContainText(/\bNaN\b|Invalid Date|undefined/);
  expect(desktop!.pageErrors).toEqual([]);
});
