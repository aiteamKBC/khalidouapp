import { test, expect } from "@playwright/test";
import crypto from "node:crypto";
import {
  asAdmin,
  employeeLogin,
  seed,
  type AdminApi,
} from "../fixtures/api.ts";
import { signInAs, watchPage } from "../fixtures/web.ts";

async function profilingSource(admin: AdminApi) {
  const suffix = crypto.randomBytes(4).toString("hex");
  const existing = (
    await admin.get("/hci/content/instruments?search=PCO&page_size=100")
  ).find((row: any) => row.code === "PCO");
  if (existing && existing.title !== "Synthetic governance PCO")
    throw new Error(
      "Reset the disposable fixture before this source contract; never approve an official source automatically.",
    );
  const instrument =
    existing ??
    (await admin.post("/hci/content/instruments", {
      code: "PCO",
      title: "Synthetic governance PCO",
      module: "M1",
      classification: "identified",
    }));
  let version = await admin.post(
    `/hci/content/instruments/${instrument.id}/versions`,
    {
      label: `QA-${suffix}`,
      source: {
        document_name: "Synthetic governance fixture",
        source_version: suffix,
        sha256: "e".repeat(64),
        scientific_references: ["Synthetic software contract only"],
        instructions:
          "Use only synthetic responses. No scientific validity or employee judgement is implied.",
      },
      items: [
        {
          original_id: "GOV-Q1",
          prompt: "Synthetic agreed development statement",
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
      scoring_methodology: "Synthetic one-item mean for software testing",
      answer_keys: [],
    },
  );
  version = await admin.put(`/hci/versions/${version.version_id}/scoring`, {
    expected_revision: version.revision,
    source_reference: "Synthetic scoring fixture",
    dimensions: [
      { name: "Fixture orientation", method: "mean", item_ids: ["GOV-Q1"] },
    ],
    keys: {},
  });
  version = await admin.post(
    `/hci/content/versions/${version.version_id}/actions/submit`,
    { expected_revision: version.revision },
  );
  return admin.post(`/hci/content/versions/${version.id}/publish`, {
    expected_revision: version.revision,
    source_fidelity_confirmed: true,
    rights_confirmed: true,
    approval_reference: "Synthetic software test approval only",
  });
}

test("all five source modules and new navigation remain readable on mobile", async ({
  page,
}) => {
  await signInAs(page, "super");
  const watch = watchPage(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/hci/modules");
  await expect(
    page.getByRole("heading", { name: "Assessment modules", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: /M5.*HR.*Management Effectiveness/ })
    .click();
  await expect(
    page.getByText(/Original sources describe anonymous administration/),
  ).toBeVisible();
  await expect(
    page.getByText(/confidential, identity-linked responses/),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth + 1,
    ),
  ).toBe(true);
  await page
    .getByRole("button", { name: /M3.*Career.*Professional Development/ })
    .click();
  await expect(
    page
      .getByText(
        "Role clarity, career pathway clarity and perceived internal career opportunities.",
        { exact: true },
      )
      .last(),
  ).toBeVisible();
  await watch.assertClean();
});

test("a configuration can be reviewed, versioned and frozen without creating employee roles", async ({
  page,
}) => {
  await signInAs(page, "super");
  const label = `Browser catalog ${crypto.randomBytes(3).toString("hex")}`;
  await page.goto("/hci/settings");
  await page
    .getByRole("textbox", { name: "Version label", exact: true })
    .fill(label);
  const labelControl = page.getByRole("textbox", {
    name: "Version label",
    exact: true,
  });
  const widthBefore = await labelControl.evaluate(
    (element) => element.getBoundingClientRect().width,
  );
  await page.getByText("Specializations and stacks", { exact: true }).click();
  expect(
    Math.abs(
      (await labelControl.evaluate(
        (element) => element.getBoundingClientRect().width,
      )) - widthBefore,
    ),
  ).toBeLessThan(1);
  await page.getByText("Add a specialization", { exact: true }).click();
  await page
    .getByRole("textbox", { name: "New specialization ID", exact: true })
    .fill("browser_future");
  await page
    .getByRole("textbox", { name: "New specialization label", exact: true })
    .fill("Browser future track");
  await page
    .getByRole("button", { name: "Add inactive specialization", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Save configuration draft", exact: true })
    .click();
  await expect(
    page.getByRole("button", {
      name: "Publish reviewed configuration",
      exact: true,
    }),
  ).toBeVisible();
  await page
    .getByRole("textbox", {
      name: "Configuration approval reference",
      exact: true,
    })
    .fill("Synthetic browser configuration review, not scientific approval");
  await page
    .getByRole("button", {
      name: "Publish reviewed configuration",
      exact: true,
    })
    .click();
  await expect(
    page.getByRole("heading", { name: `${label} · published`, exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("textbox", { name: "Version label", exact: true }),
  ).toBeDisabled();
  const admin = await asAdmin("super");
  const active = await admin.get("/hci/configuration/options");
  expect(
    active.configuration.specializations.some(
      (row: any) => row.id === "browser_future",
    ),
  ).toBe(false);
});

test("a packaged assessment completes review and shares only agreed development content", async ({
  page,
}) => {
  const admin = await asAdmin("super");
  const version = await profilingSource(admin);
  const title = `Package QA ${crypto.randomBytes(3).toString("hex")}`;
  const plan = await admin.post("/hci/assessment-plans", {
    title,
    kind: "quarterly_pco",
    request_key: crypto.randomUUID(),
    sessions: [
      {
        title: "Short orientation session",
        assessments: [
          {
            version_id: version.id,
            title: `${title} orientation`,
            purpose: "Synthetic package journey",
            consent_text: "Voluntary synthetic software test",
            opens_at: new Date(Date.now() - 60000).toISOString(),
            closes_at: new Date(Date.now() + 7 * 86400000).toISOString(),
            timezone: "Europe/London",
            retention_days: 7,
            request_key: crypto.randomUUID(),
          },
        ],
      },
    ],
  });
  await signInAs(page, "super");
  await page.goto("/hci/calendar");
  await page
    .getByRole("button", { name: `${title} · 1 sessions · draft`, exact: true })
    .click();
  await page
    .getByRole("checkbox", { name: new RegExp(seed().employees.day.name) })
    .check();
  await page
    .getByRole("button", { name: "Launch reviewed package", exact: true })
    .click();
  await expect(
    page.getByText(/quarterly pco · active · 1 sessions/),
  ).toBeVisible();
  const assignments = await admin.get(
    `/hci/employees/${seed().employees.day.id}/assignments?page_size=100`,
  );
  const assignment = assignments.find(
    (row: any) => row.title === `${title} orientation`,
  );
  const action = await admin.post("/hci/actions", {
    employee_id: seed().employees.day.id,
    title: `${title} agreed practice`,
    learning_need: "An explicitly agreed practice need",
    agreed_action: "Complete the agreed practice task",
    responsible_owner: "Synthetic fixture coach",
    due_at: new Date(Date.now() + 14 * 86400000).toISOString(),
    follow_up_assignment_id: assignment.id,
    shared_with_employee: true,
  });
  await admin.patch(`/hci/actions/${action.id}`, {
    expected_revision: action.revision,
    state: "in_progress",
    progress_percent: 40,
    review_note: "PRIVATE-GOVERNANCE-REVIEW-SENTINEL",
    outcome_evidence: "PRIVATE-GOVERNANCE-EVIDENCE-SENTINEL",
  });
  const token = await employeeLogin("day");
  await page.addInitScript(
    (value) => sessionStorage.setItem("khaliduo.employee.auth", value),
    token,
  );
  await page.goto("/employee");
  await page.getByRole("tab", { name: "My assessments", exact: true }).click();
  await page
    .getByRole("combobox", { name: "Show assessments", exact: true })
    .selectOption("available");
  const card = page.getByRole("article").filter({
    has: page.getByRole("heading", {
      name: `${title} orientation`,
      exact: true,
    }),
  });
  await expect(
    card.getByText("Package session 1: Short orientation session", {
      exact: true,
    }),
  ).toBeVisible();
  await card
    .getByRole("button", { name: "Open assessment", exact: true })
    .click();
  await page.getByRole("checkbox", { name: /voluntarily agree/ }).check();
  await page
    .getByRole("button", { name: "Start assessment", exact: true })
    .click();
  await page
    .getByRole("combobox", { name: "Response (1–10)", exact: true })
    .selectOption("8");
  await expect(
    page.getByRole("status").filter({ hasText: "Answers saved." }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Review and submit assessment", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Review your answers", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Edit question 1", exact: true })
    .click();
  await expect(
    page.getByRole("combobox", { name: "Response (1–10)", exact: true }),
  ).toHaveValue("8");
  await page
    .getByRole("button", { name: "Review and submit assessment", exact: true })
    .click();
  page.once("dialog", (dialog) => dialog.accept());
  await page
    .getByRole("button", { name: "Submit assessment", exact: true })
    .click();
  await expect(
    page.getByText("8 / 10 · complete", { exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Back to assessments", exact: true })
    .click();
  await page
    .getByRole("button", {
      name: "View my agreed development plan",
      exact: true,
    })
    .click();
  await expect(
    page.getByRole("heading", {
      name: `${title} agreed practice`,
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    page.getByText("Agreed progress: 40%", { exact: true }),
  ).toBeVisible();
  expect(await page.content()).not.toMatch(
    /PRIVATE-GOVERNANCE-(REVIEW|EVIDENCE)-SENTINEL/,
  );
  const campaign = plan.assessments[0];
  const current = (await admin.get("/hci/campaigns?page_size=100")).find(
    (row: any) => row.id === campaign.id,
  );
  await admin.post(`/hci/campaigns/${campaign.id}/close`, {
    expected_revision: current.revision,
  });
  await signInAs(page, "super");
  await page.goto("/hci/reports");
  await page
    .getByText("Release a closed campaign report", { exact: true })
    .click();
  await page
    .getByRole("combobox", { name: "Closed campaign", exact: true })
    .selectOption(campaign.id);
  await page
    .getByRole("button", { name: "Release report", exact: true })
    .click();
  await expect(
    page.getByText("Fewer than seven cohort members.", { exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("table")).toHaveCount(0);
});
