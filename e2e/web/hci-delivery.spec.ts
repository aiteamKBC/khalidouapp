import { test, expect, type Page } from "@playwright/test";
import crypto from "node:crypto";
import { asAdmin, employeeLogin, seed } from "../fixtures/api.ts";
import { signInAs, watchPage } from "../fixtures/web.ts";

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

// Spec 013: with ASSESSMENTS_ENABLED the portal's "My assessments" tab is the
// new screen; allocated HCI campaigns are listed under "Open now".
async function openAllocated(page: Page, title: string) {
  await page.goto("/employee?view=assessments");
  await page
    .getByRole("listitem")
    .filter({ hasText: title })
    .getByRole("button", { name: /^(Open|Continue)/ })
    .click();
}

const response = (page: Page) =>
  page.getByRole("radiogroup", { name: "Synthetic source statement" });

async function submitAllocated(page: Page) {
  await page.getByRole("button", { name: "Check and submit", exact: true }).click();
  await page.getByRole("button", { name: "Submit", exact: true }).click();
  await page.getByRole("button", { name: "Yes, submit", exact: true }).click();
  await expect(
    page.getByText("Your answers are submitted and can no longer be changed.", { exact: true }),
  ).toBeVisible();
}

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
  await openAllocated(page, campaign.title);
  await expect(page.getByText(/screenshots continue while you answer/)).toBeVisible();
  await page.getByRole("checkbox", { name: /agree to take part/ }).check();
  await expect(page.getByRole("button", { name: "Start", exact: true })).toBeDisabled();
  await page.getByRole("checkbox", { name: /my answers are linked to my profile/ }).check();
  await page.getByRole("button", { name: "Start", exact: true }).click();
  await response(page).getByRole("radio", { name: "8", exact: true }).check();
  await expect(page.getByRole("status").filter({ hasText: /^Saved$/ })).toBeVisible();
  await submitAllocated(page);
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
  await openAllocated(page, campaign.title);
  await expect(page.getByRole("button", { name: "Start", exact: true })).toBeDisabled();
  await page.getByRole("checkbox", { name: /agree to take part/ }).check();
  await page.getByRole("button", { name: "Start", exact: true }).click();
  await expect(page.getByText("Synthetic source statement", { exact: true })).toBeVisible();
  await response(page).getByRole("radio", { name: "8", exact: true }).check();
  await expect(page.getByRole("status").filter({ hasText: /^Saved$/ })).toBeVisible();
  await page.reload();
  await openAllocated(page, campaign.title);
  await expect(response(page).getByRole("radio", { name: "8", exact: true })).toBeChecked();
  await submitAllocated(page);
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
  await expect(
    page.getByRole("link", { name: "View employee assessments", exact: true }),
  ).toHaveCount(0);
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
  await openAllocated(page, campaign.title);
  await page.getByRole("checkbox", { name: /agree to take part/ }).check();
  await page.getByRole("button", { name: "Start", exact: true }).click();
  let fail = true;
  await page.route("**/hci/me/assignments/*/answers", (route) =>
    fail ? route.abort("failed") : route.continue(),
  );
  await response(page).getByRole("radio", { name: "7", exact: true }).check();
  await expect(page.getByRole("alert").filter({ hasText: /Not saved yet/ })).toBeVisible();
  await expect(response(page).getByRole("radio", { name: "7", exact: true })).toBeChecked();
  fail = false;
  await page.getByRole("alert").getByRole("button", { name: "Try again", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: /^Saved$/ })).toBeVisible();
  await page.getByRole("button", { name: "Withdraw from this assessment", exact: true }).click();
  await page.getByRole("button", { name: "Yes, withdraw", exact: true }).click();
  await expect(page.getByText(/You withdrew\. Your saved answers were removed\./)).toBeVisible();
});
