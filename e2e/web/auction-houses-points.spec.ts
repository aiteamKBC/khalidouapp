// The leaderboard and the statistics against points worked out by hand. The seed posted, in Studio house and
// in the month before this one: Yara 80 + 30 = 110, Nour 55, Karim 35. Nothing a test does changes that month.
//   average of the three   200 / 3 = 66.67
//   Yara    110 / 66.67 = 165 %      Karim   35 / 66.67 = 52.5 %
import { expect, test, type Locator, type Page } from "@playwright/test";
import { companyToday, seed } from "../fixtures/api.ts";
import { employee, houses, manager, needsHouses, openWork } from "../fixtures/houses.ts";

test.beforeEach(() => needsHouses());

/** "Show November 2026", the button that goes one month back, in the company's month. */
function lastMonth() {
  const [year, month] = companyToday().split("-").map(Number);
  const at = new Date(year!, month! - 2, 1);
  return {
    name: at.toLocaleDateString("en-GB", { month: "long", year: "numeric" }),
    key: `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, "0")}`,
  };
}
const ranking = (page: Page | Locator) => page.getByRole("list", { name: "Full ranking" }).getByRole("listitem");
const scoreOf = async (row: Locator) => Number((await row.locator(".rank-score .num").innerText()).replace(/,/g, ""));

test("houses: last month's leaderboard differs from all time, on the dashboard and in the portal", async ({ browser }) => {
  const { design } = houses();
  const { name } = lastMonth();
  const mona = await manager(browser, "mona");
  await mona.page.goto(`/auction-houses/leaderboard?house=${design.id}`);
  await mona.page.getByRole("button", { name: `Show ${name}` }).click();
  const rows = ranking(mona.page);
  await expect(rows.locator(".rank-score .num")).toHaveText(["110", "55", "35"]);
  for (const [i, who] of ["Yara Younes", "Nour Nabil", "Karim Kamal"].entries()) await expect(rows.nth(i)).toContainText(who);
  // The month before that, Nour led with 40 + 35 = 75 and Yara had nothing.
  await expect(rows.nth(0)).toContainText("New");
  await expect(rows.nth(1)).toContainText("Down 1 place");

  await mona.page.getByRole("button", { name: "All time", exact: true }).click();
  // Salma worked in other months only. Other tests may add points to this month, never take any away.
  await expect(rows.filter({ hasText: "Salma Samir" })).toHaveCount(1);
  await expect(rows.nth(0)).toContainText("Yara Younes");
  expect(await scoreOf(rows.nth(0))).toBeGreaterThanOrEqual(80 + 45 + 30 + 40 + 30 + 90);
  expect(await scoreOf(rows.filter({ hasText: "Nour Nabil" }))).toBeGreaterThanOrEqual(60 + 55 + 40 + 25 + 35);
  await expect(mona.page).toHaveURL(/period=all/);

  const karim = await employee(browser, "karim");
  const work = await openWork(karim.page);
  await work.getByRole("button", { name: "Leaderboard", exact: true }).filter({ visible: true }).click();
  const board = work.locator('[data-view="leaderboard"]');
  await board.getByRole("button", { name: "Studio house" }).click();
  await board.getByRole("button", { name: `Show ${name}` }).click();
  await expect(ranking(board).locator(".rank-score .num")).toHaveText(["110", "55", "35"]);
  await expect(ranking(board).nth(2)).toContainText("You");
  await expect(ranking(board).nth(2)).toHaveAttribute("aria-current", "true");
  mona.assertClean("leaderboard on the dashboard");
  karim.assertClean("leaderboard in the portal");
});

test("houses: a person stands against the average of the house, for the manager and for themselves", async ({ browser }) => {
  const { design } = houses();
  const { name, key } = lastMonth();
  const mona = await manager(browser, "mona");
  await mona.page.goto(`/auction-houses/statistics?house=${design.id}&period=${key}&who=${seed().employees.yara.id}`);
  const person = mona.page.getByRole("region", { name: "Yara Younes" });
  await expect(person.getByRole("img", { name: "165% of the average" })).toBeVisible();
  await expect(person).toContainText("points, average 66.67");
  await expect(person).toContainText("Far above average");
  await expect(mona.page.locator('.standing[data-group="ahead"]').getByRole("button", { name: "Yara Younes: 110" })).toBeVisible();
  await mona.page.locator('.standing[data-group="behind"]').getByRole("button", { name: "Karim Kamal: 35" }).click();
  await expect(mona.page.getByRole("region", { name: "Karim Kamal" }).getByRole("img", { name: "52.5% of the average" })).toBeVisible();

  // Karim reads the same about themselves, and nobody else's numbers.
  const karim = await employee(browser, "karim");
  const work = await openWork(karim.page);
  await work.getByRole("button", { name: "My statistics", exact: true }).filter({ visible: true }).click();
  const own = work.locator('[data-view="statistics"]');
  await own.getByRole("button", { name: "Studio house" }).click();
  await own.getByRole("button", { name: `Show ${name}` }).click();
  await expect(own.getByRole("img", { name: "52.5% of the average" })).toBeVisible();
  await expect(own).toContainText("points, average 66.67");
  await expect(own).not.toContainText(/Yara Younes|Nour Nabil/);
  mona.assertClean("statistics on the dashboard");
  karim.assertClean("statistics in the portal");
});
