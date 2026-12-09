import { test, expect } from "@playwright/test";
import crypto from "node:crypto";
import { asAdmin, employeeLogin, seed } from "../fixtures/api.ts";
import { signInAs, watchPage } from "../fixtures/web.ts";

test("mobile HCI navigation is a keyboard disclosure and focuses the destination heading", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signInAs(page, "super");
  const watch = watchPage(page);
  await page.goto("/hci");
  await expect(
    page.getByRole("heading", { name: "Overview", exact: true }),
  ).toBeVisible();
  const menu = page.getByRole("button", {
    name: "Open navigation",
    exact: true,
  });
  await expect(menu).toHaveAttribute("aria-expanded", "false");
  await menu.focus();
  await menu.press("Space");
  await expect(
    page.getByRole("button", { name: "Close navigation", exact: true }),
  ).toHaveAttribute("aria-expanded", "true");
  await page
    .getByRole("navigation", { name: "HCI sections", exact: true })
    .getByRole("link", { name: "Employees", exact: true })
    .click();
  await expect(page).toHaveURL(/\/hci\/employees$/);
  await expect(
    page.getByRole("heading", { name: "Employees", exact: true }),
  ).toBeFocused();
  await expect(
    page.getByRole("heading", { name: "Employees", exact: true }),
  ).toBeInViewport();
  await expect(
    page.getByRole("button", { name: "Open navigation", exact: true }),
  ).toHaveAttribute("aria-expanded", "false");
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await watch.assertClean();
});

test("HR membership popup preserves profile geometry and Escape focus while reset keeps server values", async ({
  page,
}) => {
  await signInAs(page, "super");
  await page.goto(`/employees/${seed().employees.other.id}`);
  await page
    .getByRole("tab", { name: "Professional profile", exact: true })
    .click();
  const seniority = page.getByLabel("Seniority", { exact: true });
  await expect(seniority).toBeVisible();
  const original = await seniority.inputValue();
  const position = () =>
    seniority.evaluate((element) => {
      const rect = element.getBoundingClientRect();
      return { y: rect.top + scrollY, height: rect.height };
    });
  const before = await position();
  const trigger = page.getByLabel("Primary HR team", { exact: true });
  await trigger.focus();
  await trigger.press("Enter");
  const popup = page.getByRole("dialog", {
    name: "Choose a primary HR team",
    exact: true,
  });
  await expect(popup).toBeVisible();
  await expect(
    page.getByLabel("Search memberships", { exact: true }),
  ).toBeFocused();
  const after = await position();
  expect(Math.abs(after.y - before.y)).toBeLessThan(1);
  expect(Math.abs(after.height - before.height)).toBeLessThan(1);
  expect(
    await popup.evaluate((element) => {
      const rect = element.getBoundingClientRect();
      return (
        rect.left >= 0 &&
        rect.right <= innerWidth + 1 &&
        rect.top >= 0 &&
        rect.bottom <= innerHeight + 1
      );
    }),
  ).toBe(true);
  await page.keyboard.press("Escape");
  await expect(popup).not.toBeVisible();
  await expect(trigger).toBeFocused();
  const writes: string[] = [];
  page.on("request", (request) => {
    if (
      request.method() === "PATCH" &&
      new URL(request.url()).pathname.endsWith(
        `/employees/${seed().employees.other.id}/professional-profile`,
      )
    )
      writes.push(request.url());
  });
  await seniority.selectOption(original === "lead" ? "senior" : "lead");
  await expect(
    page.getByText("You have unsaved changes.", { exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Reset changes", exact: true })
    .click();
  await expect(seniority).toHaveValue(original);
  await expect(
    page.getByText("You have unsaved changes.", { exact: true }),
  ).not.toBeVisible();
  expect(writes).toEqual([]);
});

async function fixtureCampaign(human = false, confidential = false) {
  const admin = await asAdmin("super");
  const tag = crypto.randomUUID().slice(0, 8);
  const instrument = await admin.post("/hci/content/instruments", {
    code: `S${tag.toUpperCase()}`,
    title: `Synthetic development ${tag}`,
    module: confidential ? "M4" : "M1",
    classification: confidential ? "anonymous" : "identified",
  });
  let version = await admin.post(
    `/hci/content/instruments/${instrument.id}/versions`,
    {
      label: "Synthetic source 1",
      source: {
        document_name: "Synthetic browser fixture",
        source_version: "1",
        sha256: "d".repeat(64),
        scientific_references: ["Synthetic source, no scientific claim"],
        instructions: "Choose a source response. Participation is voluntary.",
      },
      items: human
        ? [
            {
              original_id: "WRITE01",
              prompt: "Describe your proposed approach",
              kind: "free_text",
            },
          ]
        : [
            {
              original_id: "SRC01",
              prompt: "Synthetic source statement",
              kind: "scale",
              scale_min: 1,
              scale_max: 10,
            },
          ],
    },
  );
  version = await admin.put(
    `/hci/content/versions/${version.id}/assessor?expected_revision=${version.revision}`,
    {
      scoring_methodology: "Synthetic one-item dimension, no reversal",
      answer_keys: [],
    },
  );
  version = await admin.put(`/hci/versions/${version.version_id}/scoring`, {
    expected_revision: version.revision,
    source_reference: "Synthetic source rules",
    dimensions: [
      human
        ? {
            name: "Writing",
            item_ids: ["WRITE01"],
            method: "human",
            rubric_reference: "Synthetic original 0-2 rubric",
            mark_min: 0,
            mark_max: 2,
            mark_step: 1,
          }
        : { name: "Synthetic dimension", item_ids: ["SRC01"], method: "mean" },
    ],
  });
  // Scoring responses return version_id; the source version identity is immutable.
  const id = version.version_id;
  version = await admin.post(`/hci/content/versions/${id}/actions/submit`, {
    expected_revision: version.revision,
  });
  version = await admin.post(`/hci/content/versions/${id}/publish`, {
    expected_revision: version.revision,
    source_fidelity_confirmed: true,
    rights_confirmed: true,
    approval_reference: "Synthetic fixture approval",
  });
  let campaign = await admin.post("/hci/campaigns", {
    version_id: id,
    title: `Browser assessment ${tag}`,
    purpose: "Synthetic human-flow fixture",
    consent_text:
      "This fixture is voluntary and contains no real employee assessment content.",
    opens_at: new Date(Date.now() - 60000).toISOString(),
    closes_at: new Date(Date.now() + 86400000).toISOString(),
    timezone: "Europe/London",
    retention_days: 1,
    request_key: crypto.randomUUID(),
    ...(confidential
      ? {
          privacy_mode: "confidential_identified",
          privacy_adaptation_reference:
            "Synthetic owner policy: identity-linked collection",
          administration_instructions:
            "Use the source response scale. Your answers are linked to your profile and workplace screenshots may continue.",
          governance_reference:
            "Synthetic consent, access and retention review",
        }
      : {}),
  });
  campaign = await admin.post(`/hci/campaigns/${campaign.id}/activate`, {
    expected_revision: campaign.revision,
  });
  await admin.post(`/hci/campaigns/${campaign.id}/assign`, {
    expected_revision: campaign.revision,
    employee_ids: [seed().employees.day.id],
  });
  return { admin, campaign };
}

test("department approval cannot silently include new recipients after a reconnect", async ({
  page,
  context,
}) => {
  const { admin, campaign } = await fixtureCampaign();
  const team = await admin.post("/teams", {
    name: `Reviewed audience ${crypto.randomUUID().slice(0, 8)}`,
    status: "active",
  });
  let changed = false;
  const writes: string[] = [];
  page.on("request", (request) => {
    if (
      request.method() === "POST" &&
      request.url().includes("/department-allocation")
    )
      writes.push(request.url());
  });
  // Control just the reviewed server snapshot. Actual roster scoping, exclusion
  // validation and atomic allocation are covered by the PostgreSQL API tests.
  await page.route(
    `**/api/v1/hci/workspace/campaigns/${campaign.id}/department-audience?**`,
    (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        headers: { "cache-control": "no-store" },
        json: {
          success: true,
          meta: {},
          data: {
            campaign_revision: campaign.revision,
            roster_fingerprint: (changed ? "b" : "a").repeat(64),
            total: changed ? 2 : 1,
            page: 1,
            total_pages: 1,
            people: [
              {
                id: seed().employees.day.id,
                name: seed().employees.day.name,
                job_title: "Fixture role",
              },
              ...(changed
                ? [
                    {
                      id: seed().employees.other.id,
                      name: seed().employees.other.name,
                      job_title: "New fixture recipient",
                    },
                  ]
                : []),
            ],
          },
        },
      }),
  );
  await signInAs(page, "super");
  await page.goto("/hci/workflows");
  await page
    .getByRole("region", { name: campaign.title, exact: true })
    .getByRole("button", { name: "Allocate assessments", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Whole department", exact: true })
    .click();
  await page
    .getByRole("button", { name: /Department Choose an HR department/ })
    .click();
  const picker = page.getByRole("dialog", {
    name: "Choose a department",
    exact: true,
  });
  await picker
    .getByLabel("Search departments", { exact: true })
    .fill(team.name);
  await picker.getByRole("button", { name: team.name, exact: true }).click();
  const approval = page.getByRole("checkbox", {
    name: /Assign this campaign to/,
  });
  await expect(approval).not.toBeChecked();
  await approval.check();
  await expect(
    page.getByRole("button", {
      name: "Confirm department assignment",
      exact: true,
    }),
  ).toBeEnabled();
  await page.clock.install();
  await page.clock.fastForward(16_000);
  changed = true;
  await context.setOffline(true);
  await page.waitForFunction(() => !navigator.onLine);
  const refreshed = page.waitForResponse(
    (response) =>
      response.url().includes("/department-audience") && response.ok(),
  );
  await context.setOffline(false);
  await refreshed;
  await expect(
    page.getByText("New fixture recipient", { exact: false }),
  ).toBeVisible();
  await expect(approval).not.toBeChecked();
  await expect(
    page.getByRole("button", {
      name: "Confirm department assignment",
      exact: true,
    }),
  ).toBeDisabled();
  expect(writes).toEqual([]);
});

test("confidential identity-linked assessment requires acknowledgement of continuing screenshots", async ({
  page,
}) => {
  const { admin, campaign } = await fixtureCampaign(false, true);
  expect(campaign.classification).toBe("restricted");
  expect(campaign.source_classification).toBe("anonymous");
  const token = await employeeLogin("day");
  await page.addInitScript(
    (value) => sessionStorage.setItem("khaliduo.employee.auth", value),
    token,
  );
  const watch = watchPage(page);
  await page.goto("/employee");
  await page.getByRole("tab", { name: "My assessments", exact: true }).click();
  await page
    .getByRole("article")
    .filter({
      has: page.getByRole("heading", { name: campaign.title, exact: true }),
    })
    .getByRole("button", { name: "Open assessment", exact: true })
    .click();
  await expect(
    page.getByRole("complementary", {
      name: "Assessment privacy",
      exact: true,
    }),
  ).toContainText("screenshots may continue");
  await page.getByRole("checkbox", { name: /voluntarily agree/ }).check();
  await expect(
    page.getByRole("button", { name: "Start assessment", exact: true }),
  ).toBeDisabled();
  await page
    .getByRole("checkbox", { name: /my answers are linked to my profile/ })
    .check();
  await page
    .getByRole("button", { name: "Start assessment", exact: true })
    .click();
  await page
    .getByRole("combobox", { name: "Response (1–10)", exact: true })
    .selectOption("8");
  await expect(
    page.getByRole("status").filter({ hasText: "Answers saved." }),
  ).toBeVisible();
  page.once("dialog", (dialog) => dialog.accept());
  await page
    .getByRole("button", { name: "Review and submit assessment", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Review your answers", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Submit assessment", exact: true })
    .click();
  await expect(
    page.getByText("Assessment submitted. Your answers are frozen.", {
      exact: true,
    }),
  ).toBeVisible();
  const rows = await admin.get(
    `/hci/employees/${seed().employees.day.id}/assignments`,
  );
  const row = rows.find(
    (entry: { title: string }) => entry.title === campaign.title,
  );
  expect(row.classification).toBe("restricted");
  const hr = await asAdmin("hr");
  expect(await hr.status("GET", `/hci/results/${row.id}`)).toBe(403);
  await watch.assertClean();
});

test("authorized assessor reviews written responses and preserves the original rubric scale", async ({
  page,
}) => {
  const { campaign } = await fixtureCampaign(true);
  const token = await employeeLogin("day");
  await page.addInitScript(
    (value) => sessionStorage.setItem("khaliduo.employee.auth", value),
    token,
  );
  const watch = watchPage(page);
  await page.goto("/employee");
  await page.getByRole("tab", { name: "My assessments", exact: true }).click();
  await page
    .getByRole("article")
    .filter({
      has: page.getByRole("heading", { name: campaign.title, exact: true }),
    })
    .getByRole("button", { name: "Open assessment", exact: true })
    .click();
  await page.getByRole("checkbox", { name: /voluntarily agree/ }).check();
  await page
    .getByRole("button", { name: "Start assessment", exact: true })
    .click();
  await page
    .getByRole("textbox", { name: "Your response", exact: true })
    .fill("Synthetic original written response for human review.");
  await expect(
    page.getByRole("status").filter({ hasText: "Answers saved." }),
  ).toBeVisible();
  page.once("dialog", (dialog) => dialog.accept());
  await page
    .getByRole("button", { name: "Review and submit assessment", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Review your answers", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Submit assessment", exact: true })
    .click();
  await expect(
    page.getByText("Assessment submitted. Your answers are frozen.", {
      exact: true,
    }),
  ).toBeVisible();
  await signInAs(page, "super");
  await page.goto(`/hci/employees/${seed().employees.day.id}`);
  await page
    .getByRole("button", {
      name: "View assessments and development",
      exact: true,
    })
    .click();
  await page
    .getByText(campaign.title, { exact: true })
    .locator("..")
    .getByRole("button", { name: "View permitted results", exact: true })
    .click();
  await page
    .getByRole("button", {
      name: "Review written responses with source rubric",
      exact: true,
    })
    .click();
  await expect(
    page.getByText("Synthetic original written response for human review.", {
      exact: true,
    }),
  ).toBeVisible();
  await page
    .getByRole("spinbutton", {
      name: "Source rubric score (0 to 2)",
      exact: true,
    })
    .fill("0");
  await page
    .getByRole("button", { name: "Save assessor mark", exact: true })
    .click();
  await expect(
    page.getByText("0 / 2 · assessor reviewed", { exact: true }),
  ).toBeVisible();
  await watch.assertClean();
});

test("an allocated assessment requires consent, autosaves and submits without leaking source scoring", async ({
  page,
}) => {
  const { admin, campaign } = await fixtureCampaign();
  const token = await employeeLogin("day");
  await page.addInitScript(
    (value) => sessionStorage.setItem("khaliduo.employee.auth", value),
    token,
  );
  const watch = watchPage(page);
  const payloads: string[] = [];
  page.on("response", (response) => {
    if (
      response.url().includes("/hci/me/assignments") &&
      response.headers()["content-type"]?.includes("json")
    )
      void response.text().then((value) => payloads.push(value));
  });
  await page.goto("/employee");
  await page.getByRole("tab", { name: "My assessments", exact: true }).click();
  const card = page.getByRole("article").filter({
    has: page.getByRole("heading", { name: campaign.title, exact: true }),
  });
  await card
    .getByRole("button", { name: "Open assessment", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Start assessment", exact: true }),
  ).toBeDisabled();
  await page.getByRole("checkbox", { name: /voluntarily agree/ }).check();
  await page
    .getByRole("button", { name: "Start assessment", exact: true })
    .click();
  await expect(
    page.getByText("Synthetic source statement", { exact: true }),
  ).toBeVisible();
  await page
    .getByRole("combobox", { name: "Response (1–10)", exact: true })
    .selectOption("8");
  await expect(
    page.getByRole("status").filter({ hasText: "Answers saved." }),
  ).toBeVisible();
  await page.reload();
  await page.getByRole("tab", { name: "My assessments", exact: true }).click();
  await page
    .getByRole("article")
    .filter({
      has: page.getByRole("heading", { name: campaign.title, exact: true }),
    })
    .getByRole("button", { name: "Open assessment", exact: true })
    .click();
  await expect(
    page.getByRole("combobox", { name: "Response (1–10)", exact: true }),
  ).toHaveValue("8");
  page.once("dialog", (dialog) => dialog.accept());
  await page
    .getByRole("button", { name: "Review and submit assessment", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Review your answers", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Submit assessment", exact: true })
    .click();
  await expect(
    page.getByText("Assessment submitted. Your answers are frozen.", {
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    page.getByText("8 / 10 · complete", { exact: true }),
  ).toBeVisible();
  expect(payloads.join("\n")).not.toMatch(
    /"reverse_ids"|"rules"|"keys"|scoring_methodology/,
  );
  const assigned = await admin.get(
    `/hci/employees/${seed().employees.day.id}/assignments`,
  );
  expect(
    assigned.some(
      (row: { title: string; status: string }) =>
        row.title === campaign.title && row.status === "submitted",
    ),
  ).toBe(true);
  await watch.assertClean();
});

test("HR membership picker stays bounded and HCI uses the saved employee profile", async ({
  page,
}) => {
  const admin = await asAdmin("super");
  const dept = await admin.post("/teams", {
    name: `Synthetic quality ${crypto.randomUUID().slice(0, 8)}`,
    status: "active",
  });
  const employeeId = seed().employees.other.id;
  await admin.post(`/teams/${dept.id}/members`, { employee_id: employeeId });
  await admin.put(`/hci/departments/${dept.id}/eligibility`, {
    expected_revision: 0,
    technical_enabled: true,
    specializations: ["qa"],
    stacks: { qa: ["Playwright"] },
    approval_reference: "Explicit synthetic mapping",
  });
  await signInAs(page, "super");
  const reads: string[] = [];
  page.on("request", (request) => {
    if (request.url().includes("/professional-profile/teams?"))
      reads.push(request.url());
  });
  await page.goto(`/employees/${employeeId}`);
  expect(reads).toEqual([]);
  await page
    .getByRole("tab", { name: "Professional profile", exact: true })
    .click();
  expect(reads).toEqual([]);
  await page.getByLabel("Primary HR team", { exact: true }).click();
  await page.getByLabel("Search memberships", { exact: true }).fill(dept.name);
  await page.getByRole("button", { name: dept.name, exact: true }).click();
  const specialization = page.getByLabel("Specialization", { exact: true });
  expect(
    await specialization.evaluate(
      (element) => element.getBoundingClientRect().height,
    ),
  ).toBeLessThan(80);
  await specialization.fill("qa");
  await page.getByLabel("Technology stack", { exact: true }).fill("Playwright");
  await page
    .getByRole("button", { name: "Save professional profile", exact: true })
    .click();
  await expect(
    page.getByText("Professional profile saved.", { exact: true }),
  ).toBeVisible();
  const profile = await admin.get(`/hci/employees/${employeeId}`);
  expect(profile).toMatchObject({
    specialization: "qa",
    stack: "Playwright",
    department_id: dept.id,
  });
  expect(reads.length).toBeLessThanOrEqual(4);
  expect(
    reads.every((url) => new URL(url).searchParams.get("page_size") === "25"),
  ).toBe(true);
  await page
    .getByRole("link", { name: "View employee assessments", exact: true })
    .click();
  await expect(page.locator("main")).toContainText(dept.name);
  await expect(page.getByLabel("Specialization", { exact: true })).toHaveCount(
    0,
  );
  expect(
    await admin.status("PUT", `/hci/employees/${employeeId}`, {
      expected_revision: profile.revision,
      department_id: dept.id,
      specialization: "backend",
      seniority: "senior",
    }),
  ).toBe(422);
});

test("assessment autosave failure preserves input and retry saves the same local response", async ({
  page,
}) => {
  const { campaign } = await fixtureCampaign();
  const token = await employeeLogin("day");
  await page.addInitScript(
    (value) => sessionStorage.setItem("khaliduo.employee.auth", value),
    token,
  );
  await page.goto("/employee");
  await page.getByRole("tab", { name: "My assessments", exact: true }).click();
  await page
    .getByRole("article")
    .filter({
      has: page.getByRole("heading", { name: campaign.title, exact: true }),
    })
    .getByRole("button", { name: "Open assessment", exact: true })
    .click();
  await page.getByRole("checkbox", { name: /voluntarily agree/ }).check();
  await page
    .getByRole("button", { name: "Start assessment", exact: true })
    .click();
  let fail = true;
  await page.route("**/hci/me/assignments/*/answers", (route) =>
    fail ? route.abort("failed") : route.continue(),
  );
  await page
    .getByRole("combobox", { name: "Response (1–10)", exact: true })
    .selectOption("7");
  await expect(
    page.getByRole("alert").filter({ hasText: /Unsaved changes remain/ }),
  ).toBeVisible();
  await expect(
    page.getByRole("combobox", { name: "Response (1–10)", exact: true }),
  ).toHaveValue("7");
  fail = false;
  await page
    .getByRole("button", { name: "Save answers now", exact: true })
    .click();
  await expect(
    page.getByRole("status").filter({ hasText: "Answers saved." }),
  ).toBeVisible();
  page.once("dialog", (dialog) => dialog.accept());
  await page
    .getByRole("button", { name: "Withdraw assessment", exact: true })
    .click();
  await expect(
    page.getByText(
      "You withdrew. Your saved answers and results have been removed.",
      { exact: true },
    ),
  ).toBeVisible();
});
