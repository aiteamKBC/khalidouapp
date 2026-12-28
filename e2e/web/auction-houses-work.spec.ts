// More of the work inside a house (spec 023, section 15): sharing it, a manager who bids, what an acceptor
// sees, files on a bid and on a delivery, and changing a house rule from the publish form.
import crypto from "node:crypto";
import fs from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { asAdmin, employeeLogin, request, seed, type EmployeeKey } from "../fixtures/api.ts";
import { accept, award, bid, employee, handIn, houses, manager, needsHouses, openWork, publish, received } from "../fixtures/houses.ts";

test.beforeEach(() => needsHouses());

const named = (what: string) => `${what} ${crypto.randomUUID().slice(0, 8)}`;
const HOUSES = "/auction-houses";
const file = (name: string, text: string) => ({ name, mimeType: "text/plain", buffer: Buffer.from(text) });
const rule = async (house: "design" | "ai", set: Record<string, unknown>, clear: string[] = []) =>
  (await asAdmin("super")).put(`${HOUSES}/settings`, { level: "house", owner_id: houses()[house].id, set, clear });
const balance = async (key: EmployeeKey) =>
  Number((await request("GET", "/employee-portal/auction-houses/points", { token: await employeeLogin(key) })).balance);
/** Opens the one offer about this task. */
async function answer(page: Page, title: string) {
  const work = await openWork(page);
  await work.getByRole("button", { name: /^See the offers?$/ }).click();
  await work.getByRole("list", { name: "Offers" }).getByRole("button", { name: title }).click();
  return work.getByRole("article", { name: title });
}
async function downloaded(page: Page, press: () => Promise<void>) {
  const waiting = page.waitForEvent("download");
  await press();
  return fs.readFileSync(await (await waiting).path(), "utf8");
}

test("houses: a helper declines, the shares are set again and the points follow them", async ({ browser }) => {
  const title = named("Trade fair stand");
  const api = await asAdmin("mona");
  const { id } = await publish(api, title);
  await bid(id, "karim", { points: 40 });
  await award(api, id, "karim");
  const before = { karim: await balance("karim"), yara: await balance("yara"), nour: await balance("nour") };

  const karim = await employee(browser, "karim");
  const offerTo = async (work: Awaited<ReturnType<typeof openWork>>, name: string, percent: number) => {
    await work.getByRole("group", { name: "Add a helper" }).getByRole("button", { name }).click();
    await work.getByRole("slider", { name: `Share for ${name}` }).fill(String(percent));
    await work.getByRole("button", { name: "Send the offer" }).click();
    await expect(work.getByText("Shares offered", { exact: true }).first()).toBeVisible();
  };
  const shares = async () => {
    const work = await openWork(karim.page);
    await work.getByRole("button", { name: title }).click();
    await work.getByRole("dialog", { name: title }).getByRole("button", { name: /^(Share this work|Change the shares)$/ }).click();
    return work;
  };
  await offerTo(await shares(), "Nour Nabil", 25);

  const nour = await employee(browser, "nour");
  const asked = await answer(nour.page, title);
  await expect(asked).toContainText("for you, 25% of 40");
  await asked.getByRole("button", { name: "Decline", exact: true }).click();
  await asked.getByRole("textbox", { name: "Reason (optional)" }).fill("Away that week");
  await asked.getByRole("button", { name: "Decline the share" }).click();
  await expect(nour.page.getByText("Share declined", { exact: true }).first()).toBeVisible();

  // The offer that was refused has to be settled before the work can be handed in.
  let work = await shares();
  await expect(work).toContainText("Nour Nabil declined.");
  await expect(work).toContainText("Away that week");
  await expect(handIn(id, "karim")).rejects.toThrow(/HTTP 4/);
  await work.getByRole("button", { name: "Keep it myself" }).click();
  await expect(work.getByText("You keep this part", { exact: true }).first()).toBeVisible();
  await offerTo(work, "Yara Younes", 30);
  const yara = await employee(browser, "yara");
  await (await answer(yara.page, title)).getByRole("button", { name: "Accept the share" }).click();
  await expect(yara.page.getByText("Share accepted", { exact: true }).first()).toBeVisible();
  work = await shares();
  await expect(work).toContainText("Every share is accepted");

  await handIn(id, "karim");
  await accept(api, id);
  // 40 points: 30 % is 12, the holder keeps 28, and who declined gets nothing.
  expect(await balance("karim")).toBe(before.karim + 28);
  expect(await balance("yara")).toBe(before.yara + 12);
  expect(await balance("nour")).toBe(before.nour);
  for (const [who, visit] of Object.entries({ karim, nour, yara })) visit.assertClean(who);
});

test("houses: a manager who bids never receives the other bids", async ({ browser }) => {
  const title = named("Prompt review");
  await rule("ai", { "auction.managers_may_bid": true });
  try {
    const owner = await asAdmin("super");
    const { id } = await publish(owner, title, undefined, {}, "ai");
    await bid(id, "huda", { points: 24, proposal: "HUDA-SEALED-PROPOSAL" });

    const omar = await manager(browser, "omar");
    const answers = received(omar.page);
    await omar.page.goto(`/auction-houses/task/${id}/bids`);
    await expect(omar.page.getByRole("heading", { name: "1 bid, still sealed" })).toBeVisible();
    await expect(omar.page.getByRole("button", { name: /^Read the bids/ })).toBeVisible();

    // The same person bids with their employee account; from then on another manager or an admin decides.
    await bid(id, "omar", { points: 30, proposal: "OMAR-OWN-PROPOSAL" });
    await omar.page.reload();
    await expect(omar.page.getByText("You bid on this task, so another manager or an admin decides.")).toBeVisible();
    await expect(omar.page.getByText("OMAR-OWN-PROPOSAL")).toBeVisible();
    const all = await owner.get(`${HOUSES}/tasks/${id}/bids`);
    const other = all.bids.find((one: any) => one.person.id === seed().employees.huda.id);
    const text = await answers();
    expect(text, "the page did read this auction").toContain(title);
    expect(text).not.toContain("HUDA-SEALED-PROPOSAL");
    expect(text).not.toContain(other.id);
    const api = await asAdmin("omar");
    expect(await api.status("POST", `${HOUSES}/tasks/${id}/bids/read`)).toBeGreaterThanOrEqual(400);
    await owner.post(`${HOUSES}/tasks/${id}/auction/close`);
    expect(await api.status("POST", `${HOUSES}/tasks/${id}/award`, { bid_id: other.id })).toBeGreaterThanOrEqual(400);
    // An admin of the company reads both.
    expect(all.bids.map((one: any) => one.proposal).sort()).toEqual(["HUDA-SEALED-PROPOSAL", "OMAR-OWN-PROPOSAL"]);
    omar.assertClean("a manager who bids");
  } finally {
    await rule("ai", {}, ["auction.managers_may_bid"]);
  }
});

test("houses: an acceptor sees the screenshots only where the house shows them", async ({ browser }) => {
  // The seed left one invented picture on "Data labels". Huda accepts it before the managers do.
  const taskId = houses().ai.tasks.tester;
  const picture = /^Open the screenshot of Nour Nabil/;
  const omar = await manager(browser, "omar");
  await omar.page.goto(`/auction-houses/${houses().ai.id}?task=${taskId}`);
  await expect(omar.page.getByRole("dialog", { name: "Data labels" })).toBeVisible();

  const huda = await employee(browser, "huda");
  const review = async () => {
    const work = await openWork(huda.page);
    await work.getByRole("button", { name: /^To review/ }).filter({ visible: true }).click();
    await expect(work.getByText("Labels are done")).toBeVisible();
    return work;
  };
  const token = await employeeLogin("huda");
  const status = async () =>
    (await request<Response>("GET", `/employee-portal/auction-houses/reviews/${taskId}/screenshots`, { token, raw: true })).status;
  await expect((await review()).getByRole("button", { name: picture })).toHaveCount(0);
  expect(await status()).toBe(404);

  await rule("ai", { "acceptance.employee_screenshots": true });
  try {
    const work = await review();
    await expect(work).toContainText("1 screenshot");
    await work.getByRole("button", { name: picture }).click();
    const large = work.getByRole("dialog", { name: "Screenshot" }).getByRole("img", { name: /^Screen of Nour Nabil/ });
    // Drawn, not only present: the invented picture is 64 by 48.
    await expect.poll(() => large.evaluate((image: HTMLImageElement) => [image.naturalWidth, image.naturalHeight])).toEqual([64, 48]);
  } finally {
    await rule("ai", {}, ["acceptance.employee_screenshots"]);
  }
  expect(await status()).toBe(404);
  huda.assertClean("acceptor in the portal");
  omar.assertClean("manager's panel");
});

test("houses: a file travels with a bid and with a delivery", async ({ browser }) => {
  const title = named("Coffee label");
  const mona = await manager(browser, "mona");
  const { id } = await publish(await asAdmin("mona"), title);
  const karim = await employee(browser, "karim");
  let work = await openWork(karim.page, "Auctions");
  await work.getByRole("button", { name: `Prepare a bid : ${title}` }).click();
  await work.getByRole("textbox", { name: "I will do it for" }).fill("20");
  await work.locator('input[type="file"][data-field="files"]').setInputFiles(file("sketch.txt", "Invented sketch"));
  await work.getByRole("button", { name: "Review my bid" }).click();
  await expect(work).toContainText("sketch.txt");
  await work.getByRole("button", { name: "Seal my bid of 20 points" }).click();
  await expect(work.getByRole("heading", { name: "Your bid is sealed" })).toBeVisible();

  await mona.page.goto(`/auction-houses/task/${id}/bids`);
  const press = () => mona.page.getByRole("article", { name: "Karim Kamal" }).getByRole("button", { name: "Download sketch.txt" }).click();
  expect(await downloaded(mona.page, press)).toBe("Invented sketch");
  await award(await asAdmin("mona"), id, "karim");

  work = await openWork(karim.page);
  await work.getByRole("button", { name: title }).click();
  const task = work.getByRole("dialog", { name: title });
  await task.getByRole("button", { name: "Hand in the work" }).click();
  await task.getByRole("textbox", { name: "What you did" }).fill("Label with a border");
  await task.locator('input[type="file"]').first().setInputFiles(file("label.txt", "Invented label"));
  await expect(task).toContainText("label.txt");
  await task.getByRole("button", { name: "Hand in the work" }).click();
  await expect(work.getByText("Work handed in", { exact: true }).first()).toBeVisible();

  await mona.page.goto(`/auction-houses/reviews?task=${id}`);
  await expect(mona.page.getByRole("button", { name: /^label\.txt/ })).toBeVisible();
  const api = await asAdmin("mona");
  const [delivery] = (await api.get(`${HOUSES}/reviews/${id}`)).submissions;
  const path = `${HOUSES}/reviews/${id}/submissions/${delivery.id}/files/${delivery.files[0].id}`;
  const got = await request<Response>("GET", path, { token: api.session.accessToken, raw: true });
  expect(await got.text()).toBe("Invented label");
  // Somebody who neither did the work nor accepts it cannot read either file.
  const theirs = await request<Response>("GET", `/employee-portal/auction-houses/tasks/${id}/submissions/${delivery.id}/files/${delivery.files[0].id}`,
    { token: await employeeLogin("nour"), raw: true });
  expect(theirs.status).toBe(404);
  mona.assertClean("files on the dashboard");
  karim.assertClean("files in the portal");
});

test("houses: a rule changed while publishing stays with the task, or becomes the house default", async ({ browser }) => {
  const { design } = houses();
  const mona = await manager(browser, "mona");
  const { page } = mona;
  const length = (hours: string) => page.getByRole("group", { name: "Auction length" }).last().getByRole("button", { name: hours });
  const open = async () => {
    await page.goto(`/auction-houses/${design.id}/new`);
    await expect(length("24 hours")).toBeVisible();
  };
  const publishFor48 = async (scope: "This task only" | "House default") => {
    await page.getByRole("textbox", { name: "Title (required)" }).fill(named("Sale banner"));
    await page.getByRole("textbox", { name: "Minimum points (required)" }).fill("10");
    await page.getByRole("textbox", { name: "Maximum points (required)" }).fill("50");
    await length("48 hours").click();
    await expect(page.getByText("Changed from the house default. Use it for:")).toBeVisible();
    await page.getByRole("button", { name: scope, exact: true }).click();
    await page.getByRole("button", { name: "Publish", exact: true }).click();
    await expect(page.getByText("Published", { exact: true })).toBeVisible();
  };
  try {
    await open();
    await expect(length("24 hours")).toHaveAttribute("aria-pressed", "true");
    await publishFor48("This task only");
    await open();
    await expect(length("24 hours")).toHaveAttribute("aria-pressed", "true");
    await publishFor48("House default");
    await open();
    await expect(length("48 hours")).toHaveAttribute("aria-pressed", "true");
  } finally {
    await rule("design", {}, ["auction.length_hours"]);
  }
  mona.assertClean("publish form");
});
