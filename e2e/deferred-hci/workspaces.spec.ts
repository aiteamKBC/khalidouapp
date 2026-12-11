import { expect, test } from "@playwright/test";
import { createHash } from "node:crypto";
import { employeeLogin, seed } from "../fixtures/api.ts";
import { fillLoginForm, signInAs, watchPage } from "../fixtures/web.ts";

test("default entry opens two workspaces; HCI adds no data-list or assessment requests", async ({
  page,
}) => {
  const watch = watchPage(page);
  await signInAs(page, "super");
  const calls: string[] = [];
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (path.startsWith("/api/v1/")) calls.push(path);
  });
  await page.goto("/");
  await expect(page).toHaveURL(/\/workspace$/);
  await expect(
    page.getByRole("heading", { name: "Choose your workspace", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: /Open HR Manager/ }),
  ).toHaveAttribute("href", "/dashboard");
  expect(calls.filter((path) => path.startsWith("/api/v1/hci/"))).toEqual([]);
  const hci = page.getByRole("link", { name: /Open HCI/ });
  await hci.focus();
  await expect(hci).toBeFocused();
  const contextResponse = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === "/api/v1/hci/context" &&
      response.ok(),
  );
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/hci$/);
  expect((await (await contextResponse).json()).data.collection_enabled).toBe(
    true,
  );
  await expect(
    page.getByRole("link", { name: "Assign assessments", exact: true }),
  ).toBeVisible();
  await page.getByText("Workspace tools", { exact: true }).click();
  await expect(
    page.getByRole("link", { name: "Campaigns", exact: true }).first(),
  ).toBeVisible();
  await page.reload();
  await expect(
    page.getByRole("heading", {
      name: "Overview",
      exact: true,
    }),
  ).toBeVisible();
  await page
    .getByRole("link", { name: "Back to workspaces", exact: true })
    .click();
  await expect(page).toHaveURL(/\/workspace$/);
  await page.goBack();
  await expect(page).toHaveURL(/\/hci$/);
  expect(calls.length).toBeGreaterThan(0);
  // The landing selector still fetches no HCI data. Opening HCI permits only
  // its bounded operational summary, never a directory, question bank or keys.
  expect(
    calls.filter(
      (path) =>
        ![
          "/api/v1/auth/me",
          "/api/v1/hci/context",
          "/api/v1/hci/workspace/overview",
        ].includes(path),
    ),
  ).toEqual([]);
  expect(calls).toContain("/api/v1/hci/context");
  expect(calls).toContain("/api/v1/hci/workspace/overview");
  await watch.assertClean();
});

test("HR card preserves the existing dashboard and return navigation", async ({
  page,
}) => {
  await signInAs(page, "hr");
  await page.goto("/workspace");
  // The heading is part of the same navigation surface, not just the CTA text.
  await page.getByRole("heading", { name: "HR Manager", exact: true }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
  await expect(page.locator("main").first()).toBeVisible();
  await page.getByRole("link", { name: "Workspaces", exact: true }).click();
  await expect(page).toHaveURL(/\/workspace$/);
});

test("restricted admin gets an existing permitted HR profile without dashboard access", async ({
  page,
}) => {
  await signInAs(page, "custom");
  // Only the browser's permission response is restricted here; this verifies UI
  // fallback/denial. The unchanged API authority has its own permission suite.
  await page.route("**/api/v1/auth/me", async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    body.data.permissions = [];
    body.data.is_super_admin = false;
    await route.fulfill({ response, json: body });
  });
  await page.goto("/workspace");
  await expect(
    page.getByRole("link", { name: /Open HR Manager/ }),
  ).toHaveAttribute("href", "/profile");
  await page.getByRole("link", { name: /Open HR Manager/ }).click();
  await expect(page).toHaveURL(/\/profile$/);
  await page.goto("/dashboard");
  await expect(
    page.getByRole("heading", { name: "Access denied" }),
  ).toBeVisible();
  await page.goto("/hci");
  await expect(
    page.getByRole("heading", {
      name: "Overview",
      exact: true,
    }),
  ).toBeVisible();
});

for (const path of ["/", "/hci", "/dashboard"]) {
  test(`temporary session-restore failure retains credentials and recovers at ${path}`, async ({
    page,
  }) => {
    await signInAs(page, "lead");
    let unavailable = true;
    await page.route("**/api/v1/auth/me", (route) =>
      unavailable
        ? route.fulfill({
            status: 503,
            contentType: "application/json",
            body: JSON.stringify({
              error: { message: "Temporary test outage" },
            }),
          })
        : route.continue(),
    );
    await page.goto(path);
    await expect(
      page.getByRole("heading", { name: "Can’t reach the server" }),
    ).toBeVisible();
    expect(
      await page.evaluate(() => Boolean(localStorage.getItem("khaliduo.auth"))),
    ).toBe(true);
    expect(new URL(page.url()).pathname).toBe(path);
    unavailable = false;
    await page.getByRole("button", { name: "Try again", exact: true }).click();
    await expect(page).toHaveURL(
      new RegExp(`${path === "/" ? "/workspace" : path}$`),
    );
    await expect(
      page.getByRole("heading", { name: "Can’t reach the server" }),
    ).not.toBeVisible();
  });
}

test("signed-out HCI is protected; an authenticated explicit login return is preserved", async ({
  page,
}) => {
  await page.goto("/hci");
  await expect(page).toHaveURL(/\/login\?/);
  expect(new URL(page.url()).searchParams.get("redirect")).toBe("/hci");
  await expect(
    page.getByRole("heading", {
      name: "Overview",
      exact: true,
    }),
  ).not.toBeVisible();
  await signInAs(page, "hr");
  await page.goto("/login?redirect=%2Fhci");
  await expect(page).toHaveURL(/\/hci$/);
});

test("mobile, dark theme and keyboard navigation keep the entry usable", async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await signInAs(page, "super");
  await page.goto("/workspace");
  await expect(
    page.getByRole("heading", { name: "Choose your workspace", exact: true }),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  await page.getByRole("button", { name: "Switch to dark mode" }).click();
  await expect(page.locator("html")).toHaveClass(/dark/);
  const hr = page.getByRole("link", { name: /Open HR Manager/ });
  await hr.focus();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: /Open HCI/ })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/hci$/);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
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

test("admin sign-in from the employee entry opens the workspace selector", async ({
  page,
}) => {
  await page.goto("/employee");
  await page.getByRole("tab", { name: "Admin", exact: true }).click();
  await expect(
    page.getByRole("tab", { name: "Admin", exact: true }),
  ).toHaveAttribute("aria-selected", "true");
  await page.getByLabel("Email", { exact: true }).fill(seed().admins.hr.email);
  await page.getByLabel("Password", { exact: true }).fill(seed().adminPassword);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL(/\/workspace$/);
  await expect(
    page.getByRole("heading", { name: "Choose your workspace", exact: true }),
  ).toBeVisible();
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

test("workspace interface is English and uses the unchanged approved logo", async ({
  page,
}) => {
  await signInAs(page, "super");
  await page.goto("/workspace");
  await expect(
    page.getByRole("heading", { name: "Choose your workspace", exact: true }),
  ).toBeVisible();
  const logo = page.getByRole("banner").getByRole("img");
  await expect(logo).toHaveCount(1);
  const source = await logo.getAttribute("src");
  expect(source).toBeTruthy();
  const response = await page.request.get(new URL(source!, page.url()).href);
  expect(response.ok()).toBe(true);
  // Approved original asset supplied for the design revision, not a newly generated mark.
  expect(
    createHash("sha256")
      .update(await response.body())
      .digest("hex"),
  ).toBe("a1e0b1b37e5e819f86f7c1347053be49289cc9e015554d3dbed800a0489d8edd");
  await expect(page.locator("main")).not.toContainText(/[\u0600-\u06ff]/);
  const cards = page.locator("main").getByRole("link");
  await expect(cards).toHaveCount(2);
  for (const card of await cards.all()) {
    await expect(card.locator("a, button")).toHaveCount(0);
  }
  await page.getByRole("link", { name: /Open HCI/ }).click();
  await expect(
    page.getByRole("heading", {
      name: "Overview",
      exact: true,
    }),
  ).toBeVisible();
  await expect(page.locator("main")).not.toContainText(/[\u0600-\u06ff]/);
});

test("reduced motion keeps card content visible with a static keyboard focus state", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await signInAs(page, "hr");
  await page.goto("/workspace");
  const hr = page.getByRole("link", { name: /Open HR Manager/ });
  await expect(
    page.getByText("Manage people, time tracking and HR operations.", {
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    page.getByText(
      "Connect employee profiles, reviewed assessments and development plans.",
      {
        exact: true,
      },
    ),
  ).toBeVisible();
  await hr.focus();
  await hr.hover();
  await expect(hr).toBeFocused();
  await expect
    .poll(() => hr.evaluate((element) => getComputedStyle(element).transform))
    .toBe("none");
  expect(
    await hr.evaluate(
      (element) => element.getAnimations({ subtree: true }).length,
    ),
  ).toBe(0);
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/dashboard$/);
});

test("both choices fit a laptop viewport and remain usable with doubled text", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await signInAs(page, "super");
  await page.goto("/workspace");
  await expect(
    page.getByRole("link", { name: /Open HR Manager/ }),
  ).toBeInViewport();
  await expect(page.getByRole("link", { name: /Open HCI/ })).toBeInViewport();
  const description = page.getByText(
    "Manage people, time tracking and HR operations.",
    { exact: true },
  );
  const initialSize = await description.evaluate((element) =>
    parseFloat(getComputedStyle(element).fontSize),
  );
  expect(initialSize).toBeGreaterThanOrEqual(18);
  await page.evaluate(() => {
    const size = parseFloat(
      getComputedStyle(document.documentElement).fontSize,
    );
    document.documentElement.style.fontSize = `${size * 2}px`;
  });
  expect(
    await description.evaluate((element) =>
      parseFloat(getComputedStyle(element).fontSize),
    ),
  ).toBeGreaterThanOrEqual(initialSize * 2 - 0.1);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page.getByRole("link", { name: /Open HCI/ }).click();
  await expect(
    page.getByRole("heading", {
      name: "Overview",
      exact: true,
    }),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});
