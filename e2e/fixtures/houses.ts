import { expect, test, type Browser, type BrowserContext, type Locator, type Page } from "@playwright/test";
import { ApiError, asAdmin, employeeLogin, request, seed, type AdminApi, type AdminKey, type EmployeeKey } from "./api.ts";
import { signInAs } from "./web.ts";
import { API_URL, PROXY_PORT, WEB_URL } from "../lib/env.ts";

export type Lang = "en" | "ar";
export const houses = () => seed().houses!;

/**
 * These specs belong to the stage that restarts the backend with (or without) the feature. In the ordinary web
 * and desktop runs they are skipped; the stage's contracts in quality_report.py refuse a skipped one.
 */
export async function needsHouses(on = true) {
  const status = await (await asAdmin("super")).get("/auction-houses/status");
  test.skip(status.enabled !== on || !seed().houses, `Runs in the stage "auction houses ${on ? "on" : "off"}".`);
}

/** Collects what a visitor would not see: uncaught errors, console errors, failed requests, and movement from
 *  the side. The design rule is that things appear in place: up, down or by fading, never from left or right. */
export async function watch(page: Page) {
  const problems: string[] = [];
  page.on("pageerror", (error) => problems.push(`uncaught: ${error.message}`));
  page.on("console", (message) => {
    if (message.type() === "error") problems.push(`console: ${message.text().slice(0, 400)}`);
  });
  page.on("response", (response) => {
    if (response.status() >= 400 && response.url().includes("/api/v1/")) {
      problems.push(`HTTP ${response.status()} ${response.request().method()} ${new URL(response.url()).pathname}`);
    }
  });
  await page.exposeFunction("__e2eSlide", (what: string) => void problems.push(`slides in from the side: ${what}`));
  await page.addInitScript(() => {
    const seen = new Set<string>();
    const pixels = (value: string, size: number) => (value.endsWith("%") ? (parseFloat(value) * size) / 100 : parseFloat(value) || 0);
    const sideways = (transform: unknown, element: Element) => {
      if (typeof transform !== "string" || transform === "none") return 0;
      const width = element.getBoundingClientRect().width;
      const moved = [...transform.matchAll(/translate(?:X|3d)?\(\s*(-?[\d.]+(?:px|%)?)/g)].reduce((sum, one) => sum + pixels(one[1]!, width), 0);
      const matrix = /^matrix\(([^)]+)\)$/.exec(transform);
      return matrix ? Number(matrix[1]!.split(",")[4]) : moved;
    };
    const look = (event: Event) => {
      const element = event.target as Element;
      if (!(element instanceof Element) || !element.closest(".ah")) return;
      for (const animation of element.getAnimations({ subtree: false })) {
        const frames = (animation.effect as KeyframeEffect | null)?.getKeyframes() ?? [];
        const at = frames.map((frame) => sideways(frame.transform, element) + (parseFloat(String(frame.left ?? 0)) || 0) - (parseFloat(String(frame.right ?? 0)) || 0));
        const moved = at.length ? Math.max(...at) - Math.min(...at) : 0;
        const name = `${element.tagName.toLowerCase()}.${element.getAttribute("class") ?? ""} by ${Math.round(moved)}px`;
        if (moved > 8 && !seen.has(name)) {
          seen.add(name);
          (window as any).__e2eSlide(name);
        }
      }
    };
    addEventListener("animationstart", look, true);
    addEventListener("transitionrun", look, true);
  });
  return {
    problems,
    assertClean(where: string) {
      expect(problems, where).toEqual([]);
    },
  };
}

const LANGUAGE = { dashboard: "khaliduo.assessments.adminLanguage", portal: "khaliduo.profile.language" };

/** A signed-in dashboard page in a browser of its own. */
export async function manager(browser: Browser, key: AdminKey, lang: Lang = "en") {
  const context = await browser.newContext({ baseURL: WEB_URL, viewport: { width: 1440, height: 1000 } });
  const page = await context.newPage();
  const watched = await watch(page);
  await signInAs(page, key);
  await page.addInitScript(([name, value]) => localStorage.getItem(name!) ?? localStorage.setItem(name!, value!), [LANGUAGE.dashboard, lang]);
  return { context, page, ...watched };
}

/** A signed-in employee portal page in a browser of its own. The caller opens an address. */
export async function employee(browser: Browser, key: EmployeeKey, lang: Lang = "en") {
  const context = await browser.newContext({ baseURL: WEB_URL, viewport: { width: 1440, height: 1000 } });
  const page = await context.newPage();
  const watched = await watch(page);
  const token = await employeeLogin(key);
  // The first visit of a day creates that day's attendance row, and two requests at once can collide there
  // (HTTP 500 from /employee-portal/summary, an older fault outside this feature). One quiet request first.
  await request("GET", "/employee-portal/summary", { token });
  await page.addInitScript(([auth, name, value]) => {
    sessionStorage.setItem("khaliduo.employee.auth", auth!);
    localStorage.getItem(name!) ?? localStorage.setItem(name!, value!);
  }, [token, LANGUAGE.portal, lang]);
  return { context, page, token, ...watched };
}

/** Every answer of the server this page receives from now on. Read it before the page closes. */
export function received(page: Page) {
  const answers: Promise<string>[] = [];
  page.on("response", (response) => {
    if (response.url().includes("/api/v1/")) answers.push(response.text().catch(() => ""));
  });
  return async () => (await Promise.all(answers)).join("\n");
}

/** The same for the tracker: its proxy keeps every answer that passes. */
export async function trackerReceived() {
  const at = `http://127.0.0.1:${PROXY_PORT}/__e2e/record`;
  const switchTo = (on: boolean) => fetch(at, { method: "POST", body: JSON.stringify({ on }) });
  await switchTo(true);
  return { read: async () => (await fetch(at)).text(), stop: () => switchTo(false) };
}

/** The houses screens inside the portal. */
export async function openWork(page: Page, view: "My work" | "Auctions" = "My work") {
  await page.goto("/employee");
  // The first load of the day compiles the portal on the development server.
  await page.getByRole("tab", { name: /^My work/ }).click({ timeout: 60_000 });
  const work = page.locator(".ah");
  await expect(work.getByRole("heading", { level: 1, name: "My work" })).toBeVisible({ timeout: 30_000 });
  if (view === "Auctions") await work.getByRole("button", { name: /^Auctions/ }).click();
  return work;
}

/* ---- setting the scene by the server's own addresses, where the scene is not what the test is about ---- */

const HOUSES = "/auction-houses";
const PORTAL = "/employee-portal/auction-houses";

/** One multipart request: a part of JSON, as the screens send it. */
async function form<T = any>(path: string, token: string, part: string, body: unknown): Promise<T> {
  const parts = new FormData();
  parts.set(part, JSON.stringify(body));
  const response = await fetch(`${API_URL}${path}`, { method: "POST", headers: { authorization: `Bearer ${token}` }, body: parts });
  const answer = await response.json();
  if (!response.ok) throw new ApiError(response.status, answer, `POST ${path}`);
  return answer.data;
}

export const publish = (by: AdminApi, title: string, auction: object = { min_points: 10, max_points: 50 }, more: object = {}, house: "design" | "ai" = "design") =>
  form(`${HOUSES}/${houses()[house].id}/tasks`, by.session.accessToken, "task", { title, auction, ...more });

export async function bid(taskId: string, key: EmployeeKey, offer: object) {
  return form(`${PORTAL}/auctions/${taskId}/bid`, await employeeLogin(key), "bid", offer);
}

export async function handIn(taskId: string, key: EmployeeKey) {
  return form(`${PORTAL}/tasks/${taskId}/hand-in`, await employeeLogin(key), "delivery", { note: "Invented note" });
}

/** Close the round and give the task to one bidder. */
export async function award(by: AdminApi, taskId: string, key: EmployeeKey) {
  await by.post(`${HOUSES}/tasks/${taskId}/auction/close`);
  const { bids } = await by.get(`${HOUSES}/tasks/${taskId}/bids`);
  const chosen = bids.find((one: any) => one.person.id === seed().employees[key].id);
  return by.post(`${HOUSES}/tasks/${taskId}/award`, { bid_id: chosen.id });
}

export async function accept(by: AdminApi, taskId: string) {
  const work = await by.get(`${HOUSES}/reviews/${taskId}`);
  const last = work.submissions.reduce((a: any, b: any) => (b.revision > a.revision ? b : a));
  const step = work.chain.find((one: any) => one.state === "now");
  return by.post(`${HOUSES}/reviews/${taskId}/accept`, { submission_id: last.id, step_id: step.id });
}

/* ---- a column with 150 tasks ---- */

const PACKED = "Packing house";
export const PACKED_TASKS = 150;
/** One house whose Taken column holds 150 tasks of Omar Other, who has no other house. Made once for a stack. */
export async function packedHouse(): Promise<{ id: string; column: string }> {
  const admin = await asAdmin("super");
  const { houses: known } = await admin.get(HOUSES);
  const found = known.find((house: any) => house.name.en === PACKED);
  const { id } = found ?? await admin.post(HOUSES, {
    name: { en: PACKED, ar: "بيت التغليف" }, team_ids: [seed().teams.b.id], manager_ids: [seed().employees["mona" as EmployeeKey].id],
  });
  const board = await admin.get(`${HOUSES}/${id}/board`);
  const column = board.columns.find((one: any) => one.meaning === "held").id;
  const missing = Array.from({ length: PACKED_TASKS - board.counts[column] }, (_, at) => PACKED_TASKS - at);
  const day = (from: number) => new Date(Date.now() + from * 86_400_000).toISOString().slice(0, 10);
  const add = async (at: number) => form(`${HOUSES}/${id}/tasks`, admin.session.accessToken, "task", {
    title: `Pack order ${String(at).padStart(3, "0")}`,
    // Every third is urgent and labelled, every tenth is late, and the rest have a month.
    ...(at % 3 === 0 && { priority: "urgent", labels: ["fragile"] }),
    deadline: at % 10 === 0 ? day(-2) : day(30),
    assignment: { employee_id: seed().employees.other.id, points: at },
  });
  await Promise.all(Array.from({ length: 5 }, async () => {
    for (let at = missing.pop(); at !== undefined; at = missing.pop()) await add(at);
  }));
  return { id, column };
}

/** The board's capped column and the column's own page, the same in the dashboard, the portal and the tracker.
 *  `root` holds the board of the packed house. */
export async function walkPackedColumn(root: Locator, page: Page) {
  const column = root.locator(".column", { has: page.locator("[data-more]") });
  await expect(column.locator("[data-card]")).toHaveCount(10);
  await expect(column.getByRole("heading", { level: 2 })).toContainText(String(PACKED_TASKS));
  // Late work comes first, the urgent of it before the rest.
  await expect(column.locator("[data-card]").first()).toContainText("Pack order 030");
  await column.getByRole("button", { name: /^See more \(140 more\)/ }).click();

  await expect(root.getByRole("heading", { level: 1, name: "All work in Taken" })).toBeVisible();
  const count = root.locator(".column-count");
  await expect(count).toContainText("150 of 150 tasks");
  const cards = root.locator(".column-cards [data-card]"), rows = root.locator(".column-rows tbody tr");
  await expect(cards).toHaveCount(50);
  const view = (name: "Cards" | "List") => root.getByRole("group", { name: "Choose how to show the work" }).getByRole("button", { name });
  await view("List").click();
  await expect(rows).toHaveCount(50);
  // Fifty at a time as the page scrolls, until all of them are there.
  for (const loaded of [100, 150]) {
    await rows.last().scrollIntoViewIfNeeded();
    await expect(rows).toHaveCount(loaded);
  }
  await expect(root.getByRole("button", { name: "Load more" })).toHaveCount(0);

  // A task opens in the middle of the screen, and closing it leads back to the same row.
  const last = rows.last();
  await last.scrollIntoViewIfNeeded();
  const before = (await last.boundingBox())!.y;
  const title = (await last.locator(".row-title").textContent())!;
  await last.getByRole("button", { name: title }).click();
  await expect(page.getByRole("dialog", { name: title })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(rows).toHaveCount(150);
  expect(Math.abs((await last.boundingBox())!.y - before)).toBeLessThan(4);

  // A heading orders by itself, both ways.
  const points = root.getByRole("columnheader", { name: "Points" });
  await points.getByRole("button").click();
  await expect(points).toHaveAttribute("aria-sort", "descending");
  await expect(rows.first()).toContainText("Pack order 150");
  await points.getByRole("button").click();
  await expect(rows.first()).toContainText("Pack order 001");

  // Filters and search say how much they leave.
  await root.getByRole("combobox", { name: "Deadline" }).selectOption("overdue");
  await expect(count).toContainText("15 of 150 tasks");
  await root.getByRole("combobox", { name: "Priority" }).selectOption("urgent");
  await expect(count).toContainText("5 of 150 tasks");
  await root.getByRole("button", { name: "Clear search and filters" }).click();
  await root.getByRole("searchbox").fill("order 14");
  await expect(count).toContainText("10 of 150 tasks");
  await expect(rows).toHaveCount(10);
  await root.getByRole("searchbox").fill("nothing like this");
  await expect(root.getByText("No task matches")).toBeVisible();
  await root.locator(".empty").getByRole("button", { name: "Clear search and filters" }).click();
  await expect(count).toContainText("150 of 150 tasks");
}
