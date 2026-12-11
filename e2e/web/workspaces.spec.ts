import { expect, test } from "@playwright/test";
import { employeeLogin, seed } from "../fixtures/api.ts";
import { fillLoginForm, signInAs, watchPage } from "../fixtures/web.ts";

for (const path of [
  "/",
  "/workspace",
  "/hci",
  "/hci/content",
  "/hci/employees/old-bookmark",
  "/hci/settings",
]) {
  test(`HR-only admin entry redirects ${path} without HCI requests`, async ({
    page,
  }) => {
    const watch = watchPage(page);
    await signInAs(page, "hr");
    const hciRequests: string[] = [];
    page.on("request", (request) => {
      if (new URL(request.url()).pathname.startsWith("/api/v1/hci/"))
        hciRequests.push(request.url());
    });
    await page.goto(path);
    await expect(page).toHaveURL(/\/dashboard$/);
    await expect(page.locator("main").first()).toBeVisible();
    await expect(
      page.getByRole("link", { name: "Workspaces", exact: true }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("heading", { name: "Choose your workspace", exact: true }),
    ).toHaveCount(0);
    await page.reload();
    await expect(page).toHaveURL(/\/dashboard$/);
    expect(hciRequests).toEqual([]);
    await watch.assertClean();
  });
}

test("restricted admin opens its HR profile and explicit dashboard access remains denied", async ({
  page,
}) => {
  await signInAs(page, "custom");
  await page.route("**/api/v1/auth/me", async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    body.data.permissions = [];
    body.data.is_super_admin = false;
    await route.fulfill({ response, json: body });
  });
  await page.goto("/workspace");
  await expect(page).toHaveURL(/\/profile$/);
  await page.goto("/dashboard");
  await expect(
    page.getByRole("heading", { name: "Access denied" }),
  ).toBeVisible();
});

for (const path of ["/", "/hci", "/dashboard"]) {
  test(`HR session recovery retains credentials at ${path}`, async ({
    page,
  }) => {
    await signInAs(page, "lead");
    let unavailable = true;
    await page.route("**/api/v1/auth/me", (route) =>
      unavailable
        ? route.fulfill({
            status: 503,
            json: { error: { message: "Temporary test outage" } },
          })
        : route.continue(),
    );
    await page.goto(path);
    await expect(
      page.getByRole("heading", { name: /reach the server/ }),
    ).toBeVisible();
    expect(
      await page.evaluate(() => Boolean(localStorage.getItem("khaliduo.auth"))),
    ).toBe(true);
    unavailable = false;
    await page.getByRole("button", { name: "Try again", exact: true }).click();
    await expect(page).toHaveURL(/\/dashboard$/);
    await expect(
      page.getByRole("heading", { name: /reach the server/ }),
    ).toHaveCount(0);
  });
}

test("retired HCI bookmarks still require sign-in and explicit HR returns survive", async ({
  page,
}) => {
  await page.goto("/hci/content");
  await expect(page).toHaveURL(/\/login(?:\?|$)/);
  expect(new URL(page.url()).searchParams.get("redirect")).toBeNull();
  await signInAs(page, "hr");
  await page.goto("/login?redirect=%2Fhci%2Fcontent");
  await expect(page).toHaveURL(/\/dashboard$/);
  await page.goto("/login?redirect=%2Fprofile");
  await expect(page).toHaveURL(/\/profile$/);
});

test("signed-out HR entry chooses the permitted home after form sign-in", async ({
  page,
}) => {
  await page.route(
    (url) => ["/api/v1/auth/login", "/api/v1/auth/me"].includes(url.pathname),
    async (route) => {
      const response = await route.fetch();
      const body = await response.json();
      const user = body.data.user ?? body.data;
      user.permissions = [];
      user.is_super_admin = false;
      await route.fulfill({ response, json: body });
    },
  );
  await page.goto("/");
  await expect(page).toHaveURL(/\/login/);
  expect(new URL(page.url()).searchParams.get("redirect")).toBeNull();
  await fillLoginForm(page, seed().admins.custom.email, seed().adminPassword);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL(/\/profile$/);
  await expect(
    page.getByRole("heading", { name: "Access denied" }),
  ).toHaveCount(0);
});

test("employee portal and employee deep links remain separate from admin workspaces", async ({
  page,
}) => {
  const token = await employeeLogin("day");
  await page.addInitScript(
    (value) => sessionStorage.setItem("khaliduo.employee.auth", value),
    token,
  );
  await page.goto("/app/");
  await expect(
    page.getByRole("region", {
      name: `${seed().employees.day.name}'s tracking workspace`,
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    page.getByText(seed().employees.day.name, { exact: true }).first(),
  ).toBeVisible();
  expect(new URL(page.url()).pathname).toMatch(/^\/app\/?$/);
  await expect(
    page.getByRole("heading", { name: "Choose your workspace", exact: true }),
  ).not.toBeVisible();
  await page.reload();
  expect(new URL(page.url()).pathname).toMatch(/^\/app\/?$/);
  await page.goto("/workspace");
  await expect(page).toHaveURL(/\/login/);
});

test("admin sign-in from the employee entry opens HR", async ({ page }) => {
  await page.goto("/employee");
  await page.getByRole("tab", { name: "Admin", exact: true }).click();
  await expect(
    page.getByRole("tab", { name: "Admin", exact: true }),
  ).toHaveAttribute("aria-selected", "true");
  await page.getByLabel("Email", { exact: true }).fill(seed().admins.hr.email);
  await page.getByLabel("Password", { exact: true }).fill(seed().adminPassword);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
  await expect(
    page.getByRole("heading", { name: "Choose your workspace", exact: true }),
  ).not.toBeVisible();
});

test("employee sign-in from the shared login keeps the employee portal destination", async ({
  page,
}) => {
  // The existing helper waits for the SSR form to hydrate before interaction.
  await fillLoginForm(
    page,
    seed().employees.day.email,
    seed().employeePassword,
  );
  await page.getByRole("tab", { name: "Employee", exact: true }).click();
  await expect(
    page.getByRole("tab", { name: "Employee", exact: true }),
  ).toHaveAttribute("aria-selected", "true");
  await page
    .getByLabel("Email", { exact: true })
    .fill(seed().employees.day.email);
  await page
    .getByLabel("Password", { exact: true })
    .fill(seed().employeePassword);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL(/\/app\/?$/);
  await expect(
    page.getByRole("region", {
      name: `${seed().employees.day.name}'s tracking workspace`,
      exact: true,
    }),
  ).toBeVisible();
});
