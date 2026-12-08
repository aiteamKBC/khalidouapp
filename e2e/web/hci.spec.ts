import { expect, test } from "@playwright/test";
import crypto from "node:crypto";
import { asAdmin, seed } from "../fixtures/api.ts";
import { signInAs, watchPage } from "../fixtures/web.ts";
import { API_URL } from "../lib/env.ts";

const unique = () => crypto.randomUUID().slice(0, 8);
const syntheticDraft = (label: string) => ({ label, source: { document_name: "Synthetic UI source", document_path: "test-only/original.docx", source_version: "fixture-1", sha256: "c".repeat(64), scientific_references: ["Synthetic reference, not a scientific claim"], instructions: "Synthetic original instructions" }, items: [{ original_id: "ORIG-001", prompt: "Synthetic original question", kind: "single_choice", choices: [{ id: "A", text: "Original first option" }, { id: "B", text: "Original second option" }] }] });

test("HCI profiles reuse HR identity and reject a stale save without overwriting", async ({ page }) => {
  const owner = await asAdmin("super"); const dept = await owner.post("/hci/departments", { name: `HCI Engineering ${unique()}` });
  const before = await owner.get(`/hci/employees/${seed().employees.day.id}`);
  await signInAs(page, "super"); const watch = watchPage(page);
  await page.goto(`/hci/employees/${seed().employees.day.id}`);
  await expect(page.getByRole("heading", { name: seed().employees.day.name, exact: true })).toBeVisible();
  await page.getByLabel("Specialization", { exact: true }).selectOption("backend");
  await page.getByLabel("Seniority", { exact: true }).selectOption("senior");
  await page.getByRole("button", { name: /^Department / }).click();
  await page.getByLabel("Search departments", { exact: true }).fill(dept.name);
  await page.getByRole("button", { name: dept.name, exact: true }).click();
  await page.getByRole("button", { name: "Save details", exact: true }).click();
  await expect(page.getByText("Saved.", { exact: true })).toBeVisible();
  const saved = await owner.get(`/hci/employees/${before.id}`);
  expect(saved).toMatchObject({ id: before.id, name: before.name, employee_code: before.employee_code, job_title: before.job_title, specialization: "backend", seniority: "senior", department_id: dept.id, revision: before.revision + 1 });
  await owner.put(`/hci/employees/${before.id}`, { expected_revision: saved.revision, department_id: dept.id, specialization: "qa", seniority: "lead" });
  await page.getByLabel("Seniority", { exact: true }).selectOption("mid");
  await page.getByRole("button", { name: "Save details", exact: true }).click();
  await expect(page.getByText("Not saved: this profile changed elsewhere", { exact: true })).toBeVisible();
  expect((await owner.get(`/hci/employees/${before.id}`)).seniority).toBe("lead");
  await page.getByRole("button", { name: "Load latest version", exact: true }).click();
  await expect(page.getByLabel("Specialization", { exact: true })).toHaveValue("qa");
  await expect(page.getByLabel("Seniority", { exact: true })).toHaveValue("lead");
  await watch.assertClean();
});

test("HCI HR authority does not preload or unlock content and lead identity stays scoped", async ({ page, browser }) => {
  await signInAs(page, "hr"); const calls: string[] = []; const completed: string[] = [];
  page.on("response", response => { if (response.ok() && new URL(response.url()).pathname === "/api/v1/hci/context") completed.push("context"); });
  page.on("request", req => { const path = new URL(req.url()).pathname; if (path.startsWith("/api/v1/hci/")) calls.push(path); });
  await page.goto("/hci"); await expect(page.getByRole("heading", { name: "Overview", exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "Content library", exact: true })).toHaveCount(0);
  expect([...new Set(calls)]).toEqual(["/api/v1/hci/context"]);
  // Development remount may abort the first fetch; only one context completes.
  expect(completed).toEqual(["context"]);
  expect(calls.length).toBeLessThanOrEqual(2);
  await page.goto("/hci/content"); await expect(page.getByText("You do not have access to this section. Ask the workspace owner for access.", { exact: true })).toBeVisible();
  expect(calls.some(path => path.includes("/content/"))).toBe(false);
  const leadContext = await browser.newContext(); const lead = await leadContext.newPage();
  try {
    await signInAs(lead, "lead"); await lead.goto("/hci/employees");
    await expect(lead.getByRole("link", { name: seed().employees.day.name, exact: true })).toBeVisible();
    await expect(lead.getByRole("link", { name: seed().employees.other.name, exact: true })).toHaveCount(0);
    await lead.goto(`/hci/employees/${seed().employees.other.id}`);
    await expect(lead.getByRole("alert")).toBeVisible();
    await expect(lead.locator("main")).not.toContainText(seed().employees.other.name);
  } finally { await leadContext.close(); }
});

test("departments create, archive and restore through actual revision checked requests", async ({ page }) => {
  await signInAs(page, "super"); await page.goto("/hci/departments");
  const name = `Department ${unique()}`;
  await page.getByRole("button", { name: "New department", exact: true }).click();
  await page.getByLabel("Department name", { exact: true }).fill(name);
  await page.getByRole("button", { name: "Save department", exact: true }).click();
  const row = page.getByRole("listitem").filter({ has: page.getByText(name, { exact: true }) });
  await expect(row.getByText("Active", { exact: true })).toBeVisible();
  await row.getByRole("button", { name: /^Edit/ }).click();
  await page.getByRole("checkbox", { name: /Active \(archived departments/ }).uncheck();
  await page.getByRole("button", { name: "Save department", exact: true }).click();
  await expect(row.getByText("Archived", { exact: true })).toBeVisible();
  await row.getByRole("button", { name: /^Edit/ }).click();
  await page.getByRole("checkbox", { name: /Active \(archived departments/ }).check();
  await page.getByRole("button", { name: "Save department", exact: true }).click();
  await expect(row.getByText("Active", { exact: true })).toBeVisible();
});

test("content preserves original IDs and options, uploads keys separately and publishes an immutable revision", async ({ page }) => {
  const owner = await asAdmin("super");
  const parent = await owner.post("/hci/content/instruments", { code: `UI_${unique().toUpperCase()}`, title: `Original content ${unique()}`, module: "M1", classification: "identified" });
  const draft = await owner.post(`/hci/content/instruments/${parent.id}/versions`, syntheticDraft("Original edition"));
  await signInAs(page, "super"); const watch = watchPage(page); const requests: { method: string; path: string }[] = [];
  page.on("request", req => requests.push({ method: req.method(), path: new URL(req.url()).pathname }));
  await page.goto(`/hci/content/${draft.id}`);
  await expect(page.getByRole("heading", { name: parent.title, exact: true })).toBeVisible();
  await expect(page.getByText("ORIG-001", { exact: true })).toBeVisible();
  await expect(page.getByText("Original second option", { exact: true })).toBeVisible();
  expect(requests.some(req => /\/assessor$|\/editor$|\/assets\//.test(req.path))).toBe(false);
  await page.getByRole("button", { name: "Open restricted scoring controls", exact: true }).click();
  expect(requests.some(req => /\/assessor$/.test(req.path))).toBe(false);
  const sentinel = "SYNTHETIC-PRIVATE-KEY-NOT-FOR-DOM";
  await page.getByLabel("Restricted scoring package", { exact: true }).setInputFiles({ name: "synthetic-assessor.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify({ scoring_methodology: sentinel, rubric: "Synthetic rubric", answer_keys: [{ item_id: "ORIG-001", answer: "B" }] })) });
  await page.getByRole("button", { name: "Upload reviewed scoring package", exact: true }).click();
  await expect(page.getByText("Scoring package reviewed for this draft revision.", { exact: true })).toBeVisible();
  await expect(page.locator("body")).not.toContainText(sentinel);
  expect(requests.filter(req => /\/assessor$/.test(req.path)).every(req => req.method === "PUT")).toBe(true);
  await page.getByRole("button", { name: "Submit for review", exact: true }).click();
  await expect(page.getByRole("button", { name: "Return to draft", exact: true })).toBeVisible();
  await page.getByRole("checkbox", { name: "I have checked this version against the recorded source.", exact: true }).check();
  await page.getByRole("checkbox", { name: /I have confirmed the organisation/ }).check();
  await page.getByLabel("Approval reference", { exact: true }).fill("SYNTHETIC-UI-REVIEW");
  await page.getByRole("button", { name: "Publish content version", exact: true }).click();
  await expect(page.getByRole("button", { name: "Retire version", exact: true })).toBeVisible();
  expect((await owner.get(`/hci/content/versions/${draft.id}`)).status).toBe("published");
  await expect(page.getByRole("button", { name: "Edit source and questions", exact: true })).toHaveCount(0);
  await watch.assertClean();
});

test("content editing is lazy and preserves source bounds without fabricating a default scale", async ({ page }) => {
  const owner = await asAdmin("super");
  const parent = await owner.post("/hci/content/instruments", { code: `EDIT_${unique().toUpperCase()}`, title: `Editable content ${unique()}`, module: "M2", classification: "restricted" });
  const draft = await owner.post(`/hci/content/instruments/${parent.id}/versions`, { ...syntheticDraft("Source draft"), items: [{ original_id: "S-4", prompt: "Synthetic four-point source question", kind: "scale", scale_min: 0, scale_max: 3 }] });
  await signInAs(page, "super"); await page.goto(`/hci/content/${draft.id}`);
  await page.getByRole("button", { name: "Edit source and questions", exact: true }).click();
  await expect(page.getByLabel("Original lower bound", { exact: true })).toHaveValue("0");
  await expect(page.getByLabel("Original upper bound", { exact: true })).toHaveValue("3");
  await page.getByLabel("Original question wording", { exact: true }).fill("Preserved source wording after review");
  await page.getByRole("button", { name: "Save draft", exact: true }).click();
  await expect(page.getByText("Preserved source wording after review", { exact: true })).toBeVisible();
  const items = await owner.get(`/hci/content/versions/${draft.id}/questions`);
  expect(items[0]).toMatchObject({ original_id: "S-4", scale_min: 0, scale_max: 3, prompt: "Preserved source wording after review" });
});

test("failed directory reads show retry and do not replace an error with an empty roster", async ({ page }) => {
  await signInAs(page, "super"); let fail = true;
  await page.route("**/api/v1/hci/employees?**", route => fail ? route.fulfill({ status: 403, contentType: "application/json", json: { error: { message: "Synthetic denied directory" } } }) : route.continue());
  await page.goto("/hci/employees"); await expect(page.getByRole("alert")).toContainText("Synthetic denied directory");
  await expect(page.getByText("No employees to show", { exact: true })).toHaveCount(0);
  fail = false; await page.getByRole("button", { name: "Try again", exact: true }).click();
  await expect(page.getByRole("link", { name: seed().employees.day.name, exact: true })).toBeVisible();
});

test("a late broad-scope profile response cannot appear after a cross-tab switch to a team lead", async ({ page }) => {
  const ownerSession = await signInAs(page, "super"); const lead = await asAdmin("lead");
  const profileUrl = `**/api/v1/hci/employees/${seed().employees.other.id}`;
  let release: () => void = () => {}; const held = new Promise<void>(resolve => { release = resolve; });
  let arrived: () => void = () => {}; const ready = new Promise<void>(resolve => { arrived = resolve; });
  await page.route(profileUrl, async route => {
    if (route.request().headers().authorization !== `Bearer ${ownerSession.accessToken}`) { await route.continue(); return; }
    const response = await route.fetch(); arrived(); await held;
    await route.fulfill({ response }).catch(() => {}); // A cancelled obsolete request may no longer have a route.
  });
  await page.goto(`/hci/employees/${seed().employees.other.id}`); await ready;
  await expect(page.getByRole("status")).toContainText("Loading employee profile");
  await page.evaluate(payload => {
    const value = JSON.stringify(payload); localStorage.setItem("khaliduo.auth", value);
    window.dispatchEvent(new StorageEvent("storage", { key: "khaliduo.auth", newValue: value, storageArea: localStorage }));
  }, lead.session);
  await expect(page.getByRole("banner")).toContainText(seed().admins.lead.name);
  await expect(page.getByRole("alert")).toBeVisible();
  release();
  await expect(page.locator("main")).not.toContainText(seed().employees.other.name);
  await page.getByRole("link", { name: "Employees", exact: true }).click();
  await expect(page.getByRole("link", { name: seed().employees.day.name, exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: seed().employees.other.name, exact: true })).toHaveCount(0);
});

test("original source figures use an authenticated lazy request and preserve their image orientation", async ({ page }) => {
  const owner = await asAdmin("super"); await signInAs(page, "super"); await page.goto("/hci");
  const encoded = await page.evaluate(() => { const canvas = document.createElement("canvas"); canvas.width = 40; canvas.height = 20; const context = canvas.getContext("2d")!; context.fillStyle = "#cc2244"; context.fillRect(0, 0, 20, 20); context.fillStyle = "#2244cc"; context.fillRect(20, 0, 20, 20); return canvas.toDataURL("image/png").split(",")[1]; });
  const parent = await owner.post("/hci/content/instruments", { code: `FIG_${unique().toUpperCase()}`, title: `Original figure ${unique()}`, module: "M1", classification: "identified" });
  const upload = await page.request.post(`${API_URL}/hci/content/instruments/${parent.id}/assets?filename=original.png`, { headers: { authorization: `Bearer ${owner.session.accessToken}`, "content-type": "image/png" }, data: Buffer.from(encoded, "base64") });
  expect(upload.status()).toBe(201); const asset = (await upload.json()).data;
  const definition = syntheticDraft("Figure edition");
  const draft = await owner.post(`/hci/content/instruments/${parent.id}/versions`, { ...definition, items: definition.items.map(item => ({ ...item, stimulus_asset_id: asset.id, media_required: true })) });
  const reads: boolean[] = []; let completed = 0;
  page.on("request", request => { if (request.method() === "GET" && request.url().includes(`/hci/content/assets/${asset.id}`)) reads.push(Boolean(request.headers().authorization?.startsWith("Bearer "))); });
  page.on("response", response => { if (response.ok() && response.url().includes(`/hci/content/assets/${asset.id}`)) completed += 1; });
  await page.goto(`/hci/content/${draft.id}`); await expect(page.getByText("ORIG-001", { exact: true })).toBeVisible();
  expect(reads).toEqual([]);
  await page.getByRole("button", { name: /View source figure/ }).click();
  const image = page.getByRole("img", { name: "Question ORIG-001", exact: true }); await expect(image).toBeVisible();
  expect(completed).toBe(1); expect(reads.length).toBeLessThanOrEqual(2); expect(reads.every(Boolean)).toBe(true);
  expect(await image.evaluate(element => { const image = element as HTMLImageElement; return { width: image.naturalWidth, height: image.naturalHeight, transform: getComputedStyle(image).transform, source: image.src.startsWith("blob:") }; })).toEqual({ width: 40, height: 20, transform: "none", source: true });
  await page.getByRole("button", { name: /Hide source figure/ }).click(); await expect(image).toHaveCount(0);
});

test("HCI screens remain readable at narrow widths and doubled text with both themes", async ({ page }, testInfo) => {
  test.setTimeout(180_000); await signInAs(page, "super"); await page.emulateMedia({ reducedMotion: "reduce" });
  const paths = ["/workspace", "/hci", "/hci/employees", `/hci/employees/${seed().employees.day.id}`, "/hci/departments", "/hci/content", "/hci/access"];
  for (const width of [320, 375, 1366]) {
    await page.setViewportSize({ width, height: 900 });
    for (const path of paths) {
      await page.goto(path); await expect(page.locator("main h1")).toBeVisible();
      await page.evaluate(() => { document.documentElement.style.fontSize = "32px"; });
      for (const dark of [false, true]) {
        await page.evaluate(value => document.documentElement.classList.toggle("dark", value), dark);
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${path}, ${width}px, ${dark ? "dark" : "light"}, 200% text`).toBe(true);
      }
      await expect(page.locator("main")).not.toContainText(/\bNaN\b|Invalid Date/);
    }
  }
  await page.setViewportSize({ width: 1366, height: 900 }); await page.goto("/hci"); await expect(page.locator("main h1")).toHaveText("Overview");
  await testInfo.attach("hci-overview-actual-host", { body: await page.screenshot({ fullPage: true }), contentType: "image/png" });
  await page.getByRole("link", { name: "Skip to content", exact: true }).focus(); await page.keyboard.press("Enter"); await expect(page.locator("#main-content")).toBeFocused();
});

test("owner grants explicit content access through the UI without changing existing HR scope", async ({ page }) => {
  const owner = await asAdmin("super"); const hr = await asAdmin("hr");
  const original = (await owner.get("/hci/access")).find((row: { id: string }) => row.id === seed().admins.hr.id);
  expect(await hr.status("GET", "/hci/content/instruments")).toBe(403);
  await signInAs(page, "super"); await page.goto("/hci/access");
  try {
    await page.getByRole("button", { name: `Change access for ${seed().admins.hr.name}`, exact: true }).click();
    await page.getByRole("combobox", { name: "View assessment content", exact: true }).selectOption("true");
    await page.getByRole("button", { name: "Save access", exact: true }).click();
    await expect(page.getByRole("button", { name: "Save access", exact: true })).toHaveCount(0);
    expect(await hr.status("GET", "/hci/content/instruments")).toBe(200);
    const context = await hr.get("/hci/context");
    expect(context.capabilities).toContain("hci.content.view");
    expect(context.capabilities).not.toContain("hci.assessor.view");
    expect(context.data_scope).toBe(original.data_scope);
  } finally {
    const current = (await owner.get("/hci/access")).find((row: { id: string }) => row.id === seed().admins.hr.id);
    if (current.revision !== original.revision) await owner.put(`/hci/access/${original.id}`, { expected_revision: current.revision, grants: original.grants });
  }
});

test("a new library instrument has no version until the administrator explicitly creates its draft", async ({ page }) => {
  await signInAs(page, "super"); await page.goto("/hci/content");
  const code = `NEW_${unique().toUpperCase()}`; const title = `New instrument ${unique()}`;
  await page.getByRole("button", { name: "New instrument", exact: true }).click();
  await page.getByLabel("Instrument code", { exact: true }).fill(code);
  await page.getByLabel("Instrument title", { exact: true }).fill(title);
  await page.getByRole("region", { name: "New instrument", exact: true }).getByLabel("Module", { exact: true }).selectOption("M4");
  await page.getByRole("button", { name: "Create instrument", exact: true }).click();
  await expect(page.getByRole("heading", { name: title, exact: true })).toBeVisible();
  await expect(page.getByText("No versions yet", { exact: true })).toBeVisible();
  await page.getByRole("link", { name: "Back to content library", exact: true }).click();
  await page.getByLabel("Search by title", { exact: true }).fill(title);
  const row = page.getByRole("listitem").filter({ has: page.getByRole("link", { name: title, exact: true }) });
  await expect(row.getByText("No versions yet", { exact: true })).toBeVisible();
  await expect(row.getByText("Draft", { exact: true })).toHaveCount(0);
  await row.getByRole("link", { name: title, exact: true }).click();
  await page.getByLabel("New version label", { exact: true }).fill("First reviewed source draft");
  await page.getByRole("button", { name: "Create draft version", exact: true }).click();
  await expect(page.getByRole("heading", { name: title, exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Edit source and questions", exact: true })).toBeVisible();
});

test("profile-only viewers can filter unassigned employees without loading denied departments", async ({ page }) => {
  const owner = await asAdmin("super");
  const original = (await owner.get("/hci/access")).find((row: { id: string }) => row.id === seed().admins.hr.id);
  await owner.put(`/hci/access/${original.id}`, { expected_revision: original.revision, grants: { "hci.profiles.manage": false, "hci.departments.manage": false, "hci.departments.view": false } });
  try {
    await signInAs(page, "hr"); const calls: string[] = [];
    page.on("request", request => { if (new URL(request.url()).pathname.startsWith("/api/v1/hci/departments")) calls.push(request.url()); });
    await page.goto("/hci/employees"); await expect(page.getByRole("heading", { name: "Employees", exact: true })).toBeVisible();
    const response = page.waitForResponse(response => response.url().includes("unassigned=true") && response.ok());
    await page.getByLabel("Department", { exact: true }).selectOption("unassigned"); await response;
    await expect(page.getByLabel("Department", { exact: true })).toHaveValue("unassigned");
    expect(calls).toEqual([]);
  } finally {
    const current = (await owner.get("/hci/access")).find((row: { id: string }) => row.id === original.id);
    await owner.put(`/hci/access/${original.id}`, { expected_revision: current.revision, grants: original.grants });
  }
});
