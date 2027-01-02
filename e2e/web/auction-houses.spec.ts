// The main journeys of auction houses (spec 023, section 15) in the dashboard and the portal, against the
// real server. Every test that changes something makes its own task; the seeded ones are only looked at.
// The journey that goes through the tracker is in desktop/auction-houses.spec.ts.
import crypto from "node:crypto";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { ApiError, asAdmin, employeeLogin, request, seed, type EmployeeKey } from "../fixtures/api.ts";
import { accept, award, bid, employee, handIn, houses, manager, needsHouses, openWork, publish, received } from "../fixtures/houses.ts";

test.beforeEach(() => needsHouses());

const named = (what: string) => `${what} ${crypto.randomUUID().slice(0, 8)}`;
const HOUSES = "/auction-houses";
const PORTAL = "/employee-portal/auction-houses";
const bidsPage = (taskId: string) => `/auction-houses/task/${taskId}/bids`;
const panelOf = async (page: Page, taskId: string, title: string) => {
  await page.goto(`/auction-houses/${houses().design.id}?task=${taskId}`);
  const panel = page.getByRole("dialog", { name: title });
  await expect(panel).toBeVisible();
  return panel;
};
const refusal = async (work: Promise<unknown>) => {
  const error = await work.then(() => null, (caught) => caught);
  expect(error, "the server has to refuse this").toBeInstanceOf(ApiError);
  return error as ApiError;
};
const closeRound = async (page: Page) => {
  await page.getByRole("button", { name: "Close now" }).click();
  await page.getByRole("button", { name: "Close the auction" }).click();
  await expect(page.getByText("Auction closed", { exact: true })).toBeVisible();
};

test("houses: dictation from the board keeps Arabic text after a microphone error without publishing", async ({ browser }) => {
  const { page, context, assertClean } = await manager(browser, "mona");
  try {
    // Use the real document permissions, but never the runner's device or an external speech service.
    await page.addInitScript(() => {
      let attempts = 0;
      Object.defineProperty(window, "SpeechRecognition", { value: class {
        onstart!: () => void;
        onresult!: (event: unknown) => void;
        onerror!: (event: unknown) => void;
        onend!: () => void;
        start() {
          this.onstart();
          if (++attempts === 1) {
            this.onresult({ resultIndex: 0, results: [{ 0: { transcript: "مراجعة تصميم الصفحة" }, isFinal: true }] });
          } else {
            this.onerror({ error: "not-allowed" });
            this.onend();
          }
        }
        stop() { this.onend(); }
        abort() { this.onend(); }
      }});
    });
    const board = `/auction-houses/${houses().design.id}`;
    await page.goto(board);
    await page.getByRole("link", { name: "New task", exact: true }).first().click();
    await page.getByRole("button", { name: /Voice & AI draft/ }).click();
    const writes: string[] = [];
    page.on("request", (r) => {
      if (r.method() === "POST" && r.url().includes("/auction-houses/")) writes.push(r.url());
    });
    const start = page.getByRole("button", { name: "Start dictation" });
    const text = page.getByLabel("Task instructions");
    await start.click();
    await page.getByRole("button", { name: "Stop dictation" }).click();
    await expect(text).toHaveValue("مراجعة تصميم الصفحة");
    await start.click();
    await expect(page.getByText(/Microphone access blocked/)).toBeVisible();
    await expect(text).toHaveValue("مراجعة تصميم الصفحة");
    await expect(page.getByRole("button", { name: "Generate draft" })).toBeEnabled();
    expect(writes).toEqual([]);
    assertClean("task dictation");
  } finally {
    await context.close();
  }
});

test("houses: a published task takes one sealed bid each, and a dearer bid wins only with a reason", async ({ browser }) => {
  const title = named("Event poster");
  const mona = await manager(browser, "mona");
  await mona.page.goto(`/auction-houses/${houses().design.id}/new`);
  await mona.page.getByRole("textbox", { name: "Title (required)" }).fill(title);
  await mona.page.getByRole("textbox", { name: "Minimum points (required)" }).fill("10");
  await mona.page.getByRole("textbox", { name: "Maximum points (required)" }).fill("50");
  await expect(mona.page.getByRole("region", { name: "Execution plan" })).toBeVisible();
  await mona.page.getByRole("textbox", { name: "Maximum points (required)" }).fill("101");
  await mona.page.getByRole("button", {name: "Publish", exact: true}).click();
  await expect(mona.page.getByRole("region", { name: "Execution plan" })).toContainText("Use whole points from 1 to 100.");
  await mona.page.getByRole("textbox", { name: "Maximum points (required)" }).fill("50");
  const sent = mona.page.waitForResponse((r) => r.request().method() === "POST" && r.url().endsWith(`${houses().design.id}/tasks`));
  await mona.page.getByRole("button", { name: "Publish", exact: true }).click();
  const taskId = (await (await sent).json()).data.id as string;
  await expect(mona.page.getByText("Published", { exact: true })).toBeVisible();
  await expect(mona.page.getByRole("region", { name: "Task board" })).toBeVisible();
  // The board draws the first ten of a column and this one has no deadline, so it is looked for among all of them.
  await mona.page.goto(`/auction-houses/${houses().design.id}/column/c1?q=${encodeURIComponent(title)}`);
  await expect(mona.page.getByRole("button", { name: title })).toBeVisible();

  const karim = await employee(browser, "karim");
  const work = await openWork(karim.page, "Auctions");
  await work.getByRole("button", { name: `Prepare a bid : ${title}` }).click();
  const points = work.getByRole("textbox", { name: "I will do it for" });
  // Outside the limits the form keeps the bid back, and so does the server.
  await points.fill("51");
  await work.getByRole("button", { name: "Review my bid" }).click();
  await expect(points).toHaveAttribute("aria-invalid", "true");
  expect((await refusal(bid(taskId, "nour", { points: 9 }))).status).toBeLessThan(500);
  await points.fill("31");
  await work.getByRole("button", { name: "Review my bid" }).click();
  await expect(work.getByRole("heading", { name: "Check your bid" })).toBeVisible();
  await work.getByRole("button", { name: "Seal my bid of 31 points" }).click();
  await expect(work.getByRole("heading", { name: "Your bid is sealed" })).toBeVisible();
  await bid(taskId, "nour", { points: 26 });
  await refusal(bid(taskId, "karim", { points: 12 }));

  await mona.page.goto(bidsPage(taskId));
  await closeRound(mona.page);
  await mona.page.getByRole("article", { name: "Karim Kamal" }).getByRole("button", { name: "Choose this bid" }).click();
  const form = mona.page.getByRole("form", { name: "Award the task" });
  await expect(form).toContainText("Award to Karim Kamal for 31 points");
  await form.getByRole("button", { name: "Award the task" }).click();
  const why = form.getByRole("textbox", { name: "Why not the lowest bid of 26?" });
  await expect(why).toHaveAttribute("aria-invalid", "true");
  await why.fill("Knows the printer");
  await form.getByRole("button", { name: "Award the task" }).click();
  await expect(mona.page.getByText("Task awarded", { exact: true })).toBeVisible();

  // Each hears what became of their own bid, and nothing about the other.
  const won = await openWork(karim.page);
  await expect(won.getByRole("button", { name: title })).toBeVisible();
  const nour = await employee(browser, "nour");
  const past = (await openWork(nour.page, "Auctions")).getByRole("group", { name: "Your past bids" });
  const lost = past.getByRole("button", { name: new RegExp(title) });
  await expect(lost).toContainText("Not chosen");
  await expect(lost).not.toContainText("31 points");
  for (const [who, visit] of Object.entries({ mona, karim, nour })) visit.assertClean(who);
});

/** Everything the server sent to this page while `visit` ran. */
async function traffic(browser: Browser, key: EmployeeKey, visit: (page: Page) => Promise<void>) {
  const { context, page } = await employee(browser, key);
  const answers = received(page);
  await visit(page);
  const text = await answers();
  await context.close();
  return text;
}

test("houses: nothing an employee's browser receives holds another person's bid", async ({ browser }) => {
  const { design } = houses();
  const mona = await asAdmin("mona");
  // Open, closed, for a quantity and in parts: every kind of round that still waits for a decision.
  const rounds: string[] = [design.tasks.open, design.tasks.waiting, design.tasks.bulk_waiting, design.tasks.split_waiting];
  const sent = (await Promise.all(rounds.map((id) => mona.get(`${HOUSES}/tasks/${id}/bids`)))).flatMap((round) => round.bids);
  expect(sent.length, "the seed has bids to hide").toBeGreaterThanOrEqual(10);
  const of = (key: EmployeeKey) => sent.filter((one) => one.person.id === seed().employees[key].id);

  const look = async (page: Page) => {
    const work = await openWork(page, "Auctions");
    await work.getByRole("button", { name: /: Poster for the winter fair$/ }).click();
    await expect(work.getByRole("heading", { level: 1, name: "Poster for the winter fair" })).toBeVisible();
    await expect(work).toContainText(/2\s*sealed bids/);
    await work.getByRole("button", { name: "Back to all auctions" }).click();
    await work.getByRole("button", { name: /^My work/ }).click();
    await work.getByRole("button", { name: "My points" }).click();
    await expect(work.getByRole("heading", { level: 1, name: "My points" })).toBeVisible();
    // The rounds by their address too, for a page nobody drew.
    await page.evaluate(async ([base, ids]) => {
      const token = sessionStorage.getItem("khaliduo.employee.auth");
      await Promise.all((ids as string[]).map((id) => fetch(`${base}/auctions/${id}`, { headers: { authorization: `Bearer ${token}` } }).then((r) => r.text())));
    }, [new URL(`/api/v1${PORTAL}`, await apiOrigin(page)).href, rounds] as const);
  };

  const outsider = await traffic(browser, "karim", look);
  expect(outsider, "the visit did read the auctions").toContain("Poster for the winter fair");
  for (const one of sent) expect(outsider, `the bid of ${one.person.name}`).not.toContain(one.id);
  expect(outsider).not.toMatch(/(YARA|SALMA)-SEALED-PROPOSAL/);

  // A bidder reads their own bid back, which also shows that the check above can find one.
  const bidder = await traffic(browser, "yara", look);
  expect(bidder).toContain("YARA-SEALED-PROPOSAL");
  expect(bidder).not.toContain("SALMA-SEALED-PROPOSAL");
  const others = sent.filter((one) => !of("yara").includes(one));
  for (const one of others) expect(bidder, `the bid of ${one.person.name}`).not.toContain(one.id);
});

/** Where this page's own requests go: the development server or the API itself. */
async function apiOrigin(page: Page) {
  const urls = await page.evaluate(() => performance.getEntriesByType("resource").map((one) => one.name));
  const own = urls.find((url) => url.includes("/api/v1/"));
  expect(own, "the portal has spoken to the server").toBeTruthy();
  return new URL(own!).origin;
}

test("houses: a quantity is divided between bidders and what is left goes back to auction", async ({ browser }) => {
  const title = named("600 product photos");
  const mona = await manager(browser, "mona");
  const unit = { en: "photos", ar: "صورة" };
  const { id } = await publish(await asAdmin("mona"), title, { min_points: 0.3, max_points: 0.5, bulk: { units: 600, unit, least: 50, most: null } });

  const karim = await employee(browser, "karim");
  const work = await openWork(karim.page, "Auctions");
  await work.getByRole("button", { name: `Prepare a bid : ${title}` }).click();
  await work.getByRole("textbox", { name: "How many photos" }).fill("200");
  await work.getByRole("textbox", { name: "Points for each one" }).fill("0.4");
  await expect(work).toContainText(/80\s*points for 200 photos/);
  await work.getByRole("button", { name: "Review and seal" }).click();
  await work.getByRole("button", { name: /^Seal my bid of / }).click();
  await expect(work.getByRole("heading", { name: "Your bid is sealed" })).toBeVisible();
  await bid(id, "nour", { points: null, units: 300, unit_points: 0.35, take_fewer: false });

  await mona.page.goto(bidsPage(id));
  await closeRound(mona.page);
  await mona.page.getByRole("button", { name: "Nour Nabil: accept 300 of 300" }).click();
  await mona.page.getByRole("button", { name: "Karim Kamal: accept 200 of 200" }).click();
  const form = mona.page.getByRole("form", { name: "Award the task" });
  // 300 × 0.35 + 200 × 0.40 = 185
  await expect(form).toContainText("500 photos for 185 points");
  await expect(form).toContainText("100 left");
  await form.getByRole("button", { name: "Award these 2 bids" }).click();

  await expect(mona.page.getByRole("heading", { name: "100 photos left" })).toBeVisible();
  await mona.page.getByRole("button", { name: "Put back in auction" }).click();
  await mona.page.getByRole("button", { name: /^Publish \d+ lots?$/ }).click();
  const pieces = mona.page.getByRole("region", { name: "Given out so far" });
  await expect(pieces.getByRole("link", { name: /^300 photos Nour Nabil, 105 points/ })).toBeVisible();
  await expect(pieces.getByRole("link", { name: /^200 photos Karim Kamal, 80 points/ })).toBeVisible();
  await expect(pieces.getByRole("link", { name: /Nobody yet In auction/ }).first()).toBeVisible();
  mona.assertClean("bulk award");
  karim.assertClean("bulk bid");
});

test("houses: a task in parts is awarded part by part", async ({ browser }) => {
  const title = named("Product launch");
  const mona = await manager(browser, "mona");
  const part = (name: string) => ({ title: name, min_points: 10, max_points: 100 });
  const { id } = await publish(await asAdmin("mona"), title, { parts: [part("Header"), part("Footer"), part("Pages")] });
  const lot = await request("GET", `${PORTAL}/auctions/${id}`, { token: await employeeLogin("nour") });
  const parts = Object.fromEntries(lot.parts.map((one: any) => [one.title, one.id]));
  const offer = (prices: Record<string, number>) =>
    ({ points: null, parts: Object.entries(prices).map(([name, points]) => ({ part_id: parts[name], points, proposed_deadline: null })) });
  await bid(id, "nour", offer({ Header: 20, Footer: 25 }));
  await bid(id, "karim", offer({ Header: 30, Pages: 40 }));

  await mona.page.goto(bidsPage(id));
  await closeRound(mona.page);
  await mona.page.getByRole("button", { name: /^Nour Nabil\s*Lowest\s*20$/ }).click();
  await mona.page.getByRole("button", { name: "Nour Nabil 25" }).click();
  await mona.page.getByRole("button", { name: "Karim Kamal 40" }).click();
  // 20 + 25 + 40 = 85
  const form = mona.page.getByRole("form", { name: "Award the task" });
  await expect(form).toContainText("85 points");
  await form.getByRole("button", { name: "Award these 3 parts" }).click();
  const pieces = mona.page.getByRole("region", { name: "Given out so far" });
  await expect(pieces).toContainText("Karim Kamal, 40 points");
  await expect(pieces).toContainText("Nour Nabil");
  mona.assertClean("award by parts");
});

test("houses: the next version of a routine is published from the last one", async ({ browser }) => {
  const title = named("Weekly banner");
  const api = await asAdmin("mona");
  const first = await publish(api, title, undefined, { new_routine: { en: title, ar: title }, description: "One banner, two sizes." });
  await bid(first.id, "karim", { points: 20 });
  await award(api, first.id, "karim");
  await handIn(first.id, "karim");
  await accept(api, first.id);

  const mona = await manager(browser, "mona");
  await mona.page.goto(`/auction-houses/routines/${first.routine.id}`);
  await mona.page.getByRole("link", { name: "Publish version 2" }).first().click();
  await expect(mona.page.getByRole("heading", { level: 1, name: "Publish version 2" })).toBeVisible();
  // What the first version said is already there.
  await expect(mona.page.getByRole("textbox", { name: "Title (required)" })).toHaveValue(title);
  await expect(mona.page.getByRole("textbox", { name: "Description" })).toHaveValue("One banner, two sizes.");
  await mona.page.getByRole("button", { name: "Publish version 2" }).click();
  await expect(mona.page.getByText("Version 2 published", { exact: true })).toBeVisible();

  await mona.page.goto(`/auction-houses/routines/${first.routine.id}`);
  await expect(mona.page.getByRole("button", { name: "Version 1: Points 20, Karim Kamal" })).toBeVisible();
  await expect(mona.page.getByRole("button", { name: "Version 2: In auction" })).toBeVisible();
  mona.assertClean("next version");
});

test("houses: work taken back shows who bid before and goes to one of them", async ({ browser }) => {
  const title = named("Shelf labels");
  const api = await asAdmin("mona");
  const { id } = await publish(api, title);
  await bid(id, "nour", { points: 20 });
  await bid(id, "karim", { points: 24 });
  await award(api, id, "nour");

  const mona = await manager(browser, "mona");
  const panel = await panelOf(mona.page, id, title);
  await panel.getByRole("button", { name: "Take the work back" }).click();
  await panel.getByRole("textbox", { name: "Why it did not work out" }).fill("Not started in time");
  await panel.getByRole("button", { name: "Take the work back" }).click();
  const back = panel.getByRole("region", { name: "Work that came back" });
  await expect(back).toContainText("Nour Nabil did not finish this.");
  await expect(back).toContainText("Not started in time");
  await expect(back.getByRole("button", { name: /^Nour Nabil had it before/ })).toBeVisible();
  // The earlier bid fills the form; taking the work back gave no strike and no points.
  await back.getByRole("button", { name: /^Karim Kamal.* 24 points$/ }).click();
  await expect(back.getByRole("textbox", { name: "Points" })).toHaveValue("24");
  await back.getByRole("button", { name: "Give it to Karim Kamal" }).click();
  await expect(mona.page.getByText("Work given", { exact: true }).first()).toBeVisible();

  const holder = (await api.get(`${HOUSES}/tasks/${id}`)).holder;
  expect(holder.id).toBe(seed().employees.karim.id);
  const nour = await employee(browser, "nour");
  await expect((await openWork(nour.page)).getByRole("button", { name: title })).toHaveCount(0);
  const board = await api.get(`${HOUSES}/strikes`);
  expect([...board.banned, ...board.marked].map((one: any) => one.person.id)).not.toContain(seed().employees.nour.id);
  mona.assertClean("take back");
});

test("houses: an admin lifts a ban, and the third strike of a manager bans again", async ({ browser }) => {
  const { design } = houses();
  const tarek = seed().employees.tarek;
  const boss = await manager(browser, "super");
  const cardOf = (page: Page) => page.getByRole("article").filter({ hasText: "Tarek Taha" });

  // The seed left Tarek banned. A manager reads that but cannot change it.
  const mona = await manager(browser, "mona");
  await mona.page.goto("/auction-houses/strikes");
  await expect(cardOf(mona.page)).toContainText("Only an admin can lift the ban.");
  await expect(mona.page.getByRole("button", { name: "Lift the ban" })).toHaveCount(0);
  const api = await asAdmin("mona");
  expect(await api.status("POST", `${HOUSES}/bans/${tarek.id}/lift`, {})).toBe(403);
  const person = await employee(browser, "tarek");
  let work = await openWork(person.page, "Auctions");
  await expect(work.getByRole("group", { name: "You cannot bid at the moment" })).toBeVisible();
  await expect(work.getByRole("button", { name: /^Prepare a bid/ })).toHaveCount(0);

  await boss.page.goto("/auction-houses/strikes");
  await cardOf(boss.page).getByRole("button", { name: "Lift the ban" }).click();
  const lift = boss.page.getByRole("dialog", { name: "Lift the ban on Tarek Taha" });
  await lift.getByRole("textbox", { name: "Note for them (optional)" }).fill("A fresh start");
  await lift.getByRole("button", { name: "Lift the ban" }).click();
  await expect(boss.page.getByText("Ban lifted", { exact: true })).toBeVisible();
  work = await openWork(person.page, "Auctions");
  await expect(work.getByRole("button", { name: /^Prepare a bid/ }).first()).toBeVisible();

  // From zero again: two strikes leave the person free to bid, the third does not.
  for (const seen of [0, 1]) await api.post(`${HOUSES}/strikes`, { employee_id: tarek.id, house_id: design.id, reason: "Invented reason", seen });
  await mona.page.goto("/auction-houses/strikes");
  await mona.page.getByRole("button", { name: "Give Tarek Taha another strike" }).click();
  const give = mona.page.getByRole("dialog");
  await give.getByRole("textbox", { name: "What happened" }).fill("Left without a word");
  await give.getByRole("button", { name: "Give the strike" }).click();
  await expect(mona.page.getByText("Tarek Taha is banned from bidding", { exact: true }).first()).toBeVisible();
  await expect(cardOf(mona.page)).toContainText("Left without a word");
  work = await openWork(person.page, "Auctions");
  await expect(work.getByRole("group", { name: "You cannot bid at the moment" })).toBeVisible();
  for (const [who, visit] of Object.entries({ boss, mona, person })) visit.assertClean(who);
});
