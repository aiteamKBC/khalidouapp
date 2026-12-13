import { expect, test } from "@playwright/test";
import { request, seed } from "../fixtures/api.ts";
import { signInAs, signInWithForm } from "../fixtures/web.ts";

type Pair = { access_token: string; refresh_token: string };

function gate<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

test("lost refresh response survives document navigation without losing the session", async ({ page }) => {
  const original = await signInAs(page, "super");
  await page.goto("/dashboard");
  await expect(page.getByRole("button", { name: "Logout", exact: true })).toBeVisible();
  let committed!: () => void;
  let rejectCommit!: (error: unknown) => void;
  const firstCommit = new Promise<void>((resolve, reject) => { committed = resolve; rejectCommit = reject; });
  let first = true;
  let retries = 0;
  await page.route("**/api/v1/auth/refresh", async (route) => {
    if (!first) { retries += 1; await route.continue(); return; }
    first = false;
    try {
      const response = await route.fetch();
      expect(response.status(), "refresh really committed before its response was lost").toBe(200);
      await route.abort("connectionreset");
      committed();
    } catch (error) { rejectCommit(error); throw error; }
  });
  await page.addInitScript(() => {
    if (sessionStorage.getItem("e2e.refresh-expired-once")) return;
    const raw = localStorage.getItem("khaliduo.auth");
    if (!raw) return;
    const auth = JSON.parse(raw);
    auth.accessToken = `${auth.accessToken.slice(0, -6)}broken`;
    localStorage.setItem("khaliduo.auth", JSON.stringify(auth));
    sessionStorage.setItem("e2e.refresh-expired-once", "1");
  });
  await page.goto("/employees");
  await firstCommit;
  await page.goto("/employees");
  await expect(page.getByText(seed().employees.day.name).first()).toBeVisible({ timeout: 30_000 });
  await expect(page).not.toHaveURL(/\/login/);
  expect(retries).toBeGreaterThanOrEqual(1);
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem("khaliduo.auth")!));
  expect(saved.accessToken).not.toContain("broken");
  expect(saved.refreshToken).not.toBe(original.refreshToken);
});

test("logout while the first refresh response is delayed cannot restore its child session", async ({ page }) => {
  await signInWithForm(page, "super");
  await page.goto("/employees");
  await expect(page.getByText(seed().employees.day.name).first()).toBeVisible();
  const committed = gate<Pair>();
  const release = gate<void>();
  let first = true;
  await page.route("**/api/v1/auth/refresh", async (route) => {
    if (!first) { await route.continue(); return; }
    first = false;
    const response = await route.fetch();
    expect(response.status()).toBe(200);
    committed.resolve((await response.json()).data as Pair);
    await release.promise;
    await route.fulfill({ response }).catch(() => {});
  });
  try {
    await page.evaluate(() => {
      const auth = JSON.parse(localStorage.getItem("khaliduo.auth")!);
      auth.accessToken = `${auth.accessToken.slice(0, -6)}broken`;
      localStorage.setItem("khaliduo.auth", JSON.stringify(auth));
    });
    await page.locator('a[href="/teams"]').first().click();
    const child = await committed.promise;
    const logoutResponse = page.waitForResponse((response) =>
      response.url().endsWith("/api/v1/auth/logout") && response.request().method() === "POST");
    await page.getByRole("button", { name: "Logout", exact: true }).click();
    await expect(page).toHaveURL(/\/login/);
    expect((await logoutResponse).status()).toBe(200);
    release.resolve();
    const invalid = await request<Response>("POST", "/auth/refresh", {
      body: { refresh_token: child.refresh_token, request_id: crypto.randomUUID() }, raw: true,
    });
    expect(invalid.status).toBe(401);
    await expect.poll(() => page.evaluate(() => localStorage.getItem("khaliduo.auth"))).toBeNull();
    expect(await page.evaluate(() => sessionStorage.getItem("khaliduo.auth"))).toBeNull();
  } finally { release.resolve(); }
});

test("delayed same-account profile refresh keeps the newer pair adopted from another tab", async ({ page, context }) => {
  await signInWithForm(page, "super");
  await page.goto("/employees");
  await expect(page.getByText(seed().employees.day.name).first()).toBeVisible();
  const delayed = gate<void>();
  const release = gate<void>();
  let rotating: Pair | null = null;
  let held = false;
  const marker = "Delayed profile verification";
  await page.route("**/api/v1/auth/refresh", async (route) => {
    const response = await route.fetch();
    expect(response.status()).toBe(200);
    rotating = (await response.json()).data as Pair;
    await route.fulfill({ response });
  });
  await page.route("**/api/v1/auth/me", async (route) => {
    if (held || !rotating || route.request().headers().authorization !== `Bearer ${rotating.access_token}`) {
      await route.continue(); return;
    }
    held = true;
    const response = await route.fetch();
    expect(response.status()).toBe(200);
    const body = await response.json();
    delayed.resolve();
    await release.promise;
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({
      ...body, data: { ...body.data, name: marker },
    }) });
  });
  let other: Awaited<ReturnType<typeof context.newPage>> | undefined;
  try {
    await page.evaluate(() => {
      const auth = JSON.parse(localStorage.getItem("khaliduo.auth")!);
      auth.accessToken = `${auth.accessToken.slice(0, -6)}broken`;
      localStorage.setItem("khaliduo.auth", JSON.stringify(auth));
    });
    await page.locator('a[href="/teams"]').first().click();
    await delayed.promise;
    if (!rotating) throw new Error("Expected the real first rotation");
    const newer = await request<Pair>("POST", "/auth/refresh", {
      body: { refresh_token: (rotating as Pair).refresh_token, request_id: crypto.randomUUID() },
    });
    other = await context.newPage();
    await other.goto("/login");
    await expect(other.getByRole("button", { name: "Logout", exact: true })).toBeVisible();
    await other.evaluate((pair) => {
      const saved = JSON.parse(localStorage.getItem("khaliduo.auth")!);
      localStorage.setItem("khaliduo.auth", JSON.stringify({
        ...saved, accessToken: pair.access_token, refreshToken: pair.refresh_token,
      }));
    }, newer);
    release.resolve();
    await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem("khaliduo.auth")!).user.name)).toBe(marker);
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem("khaliduo.auth")!));
    expect(saved.accessToken).toBe(newer.access_token);
    expect(saved.refreshToken).toBe(newer.refresh_token);
  } finally { release.resolve(); await other?.close(); }
});
