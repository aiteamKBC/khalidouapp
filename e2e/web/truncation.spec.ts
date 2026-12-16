// Spec 019: long text in the Results, Candidates and Overview tables is cut at
// the END of its own text, in both page languages, keeps its full text for
// screen readers and in a tooltip, and rows stay one line. Browser check
// against the local e2e stack (local database); every name and test is synthetic.
import { test, expect, type Locator, type Page } from "@playwright/test";
import crypto from "node:crypto";
import { asAdmin, fakeClientIp, request, seed, type AdminApi } from "../fixtures/api.ts";
import { signInAs } from "../fixtures/web.ts";

test.describe.configure({ mode: "serial" });

const fit = (text: string, length: number) => text.padEnd(length, "x").slice(0, length);
const TAG = crypto.randomBytes(2).toString("hex").toUpperCase();
// 40 characters each; the Arabic one is Arabic letters and spaces only.
const EN_NAME = fit(`Synthetic Candidate Alexandria Montgomery ${TAG}`, 40);
const AR_NAME = fit("مرشحة تجريبية عبد الرحمن بن عبد العزيز الشهري", 40);
const TITLE = fit(`Synthetic long assessment title for truncation checks ${TAG} across`, 60);
const CODE = `TRN${TAG}`;
const KEYS = { Q1: "B", Q2: "D" };

const choice = (identity: string) => ({
  original_id: identity,
  prompt: `Synthetic truncation question ${identity}`,
  kind: "single_choice",
  section: "Logic",
  choices: ["A", "B", "C", "D"].map((id) => ({ id, text: `Option ${id}` })),
});

async function publishExam(hr: AdminApi) {
  let exam = await hr.post("/assessments/bank", { code: CODE, title: TITLE, track: "exam", assessment_kind: "exam" });
  exam = await hr.patch(`/assessments/bank/${exam.instrument_id}`, {
    expected_revision: exam.revision,
    time_limit_minutes: 20,
  });
  exam = await hr.put(`/assessments/bank/${exam.instrument_id}/draft`, {
    expected_revision: exam.current_version ? exam.current_version.revision : 0,
    instructions: "Answer every question.",
    passages: [],
    items: [choice("Q1"), choice("Q2")],
  });
  const version = exam.current_version;
  await hr.put(`/assessments/bank/${exam.instrument_id}/versions/${version.id}/keys`, {
    expected_revision: version.revision,
    answer_keys: Object.entries(KEYS).map(([item_id, answer]) => ({ item_id, answer, rationale: "" })),
  });
  exam = await hr.get(`/assessments/bank/${exam.instrument_id}`);
  return hr.post(`/assessments/bank/${exam.instrument_id}/publish`, {
    expected_revision: exam.current_version.revision,
  });
}

async function take(email: string, password: string) {
  const headers = { "x-forwarded-for": fakeClientIp() };
  const { session_token: token } = await request("POST", "/exam-station/sign-in", {
    body: { email, password },
    headers,
  });
  const call = (method: string, path: string, body?: unknown) =>
    request(method, `/exam-station${path}`, { token, body, headers });
  const listed = await call("GET", "/exams");
  const intro = await call("POST", `/exams/${listed.exams[0].request_id}/open`);
  // Spec 021: new exam tests submit after 3 exits; the tick comes with Start.
  const started = await call("POST", "/attempt/start", {
    language: "en",
    expected_revision: intro.revision,
    exit_rule_acknowledged: true,
  });
  const saved = await call("PUT", "/attempt/answers", { answers: KEYS, flags: [], expected_revision: started.revision });
  await call("POST", "/attempt/submit", { answers: KEYS, flags: [], expected_revision: saved.revision });
}

let instrumentId = "";
let prepared: Promise<void> | null = null;
function prepare() {
  prepared ??= (async () => {
    const hr = await asAdmin("hr");
    const exam = await publishExam(hr);
    instrumentId = exam.instrument_id;
    for (const [n, name] of [EN_NAME, AR_NAME].entries()) {
      const email = `trunc-${TAG.toLowerCase()}-${n}@example.test`;
      const created = await hr.post("/assessments/candidates", {
        name,
        email,
        phone: "+20 100 000 0000",
        position: `Synthetic analyst with a rather long position name ${TAG}`,
        applied_team_id: seed().teams.a.id,
        interview_date: "2026-12-30",
        instrument_ids: [instrumentId],
        request_key: `trunc-${TAG}-${n}`,
      });
      await take(email, created.temporary_password);
    }
    await expect
      .poll(
        async () =>
          ((await hr.get(`/assessments/results?instrument_id=${instrumentId}&state=released`)) as unknown[]).length,
        { timeout: 30_000 },
      )
      .toBe(2);
  })();
  return prepared;
}

/**
 * The element holds the whole text; its first characters are visible and, when
 * it is cut, the cut is at the end of its own text (right for English, left for
 * Arabic); `minChars` first characters fit before any ellipsis.
 */
async function expectCutAtEnd(text: Locator, full: string, minChars: number) {
  await expect(text).toHaveText(full);
  const facts = await text.evaluate((el, minChars) => {
    const node = el.firstChild as Text;
    const box = el.getBoundingClientRect();
    const rangeOf = (start: number, end: number) => {
      const range = document.createRange();
      range.setStart(node, start);
      range.setEnd(node, end);
      return range.getBoundingClientRect();
    };
    const rtl = getComputedStyle(el).direction === "rtl";
    const first = rangeOf(0, 2);
    const last = rangeOf(node.length - 1, node.length);
    return {
      rtl,
      cut: el.scrollWidth > el.clientWidth + 1,
      firstVisible: first.left >= box.left - 1 && first.right <= box.right + 1,
      lastOutside: rtl ? last.left < box.left - 1 : last.right > box.right + 1,
      minFits: rangeOf(0, Math.min(minChars, node.length)).width <= el.clientWidth + 1,
      // The cut is drawn as an ellipsis, not a hard edge.
      ellipsis: getComputedStyle(el).textOverflow === "ellipsis" && getComputedStyle(el).display === "block",
    };
  }, minChars);
  expect(facts.firstVisible, `start of "${full}" is visible`).toBe(true);
  if (facts.cut) expect(facts.lastOutside, `"${full}" is cut at its end`).toBe(true);
  if (facts.cut) expect(facts.ellipsis, `"${full}" ends in an ellipsis`).toBe(true);
  expect(facts.minFits, `the first ${minChars} characters of "${full}" fit`).toBe(true);
  expect(facts.rtl, `"${full}" runs in its own direction`).toBe(/[؀-ۿ]/.test(full));
  return facts;
}

async function expectOneLine(page: Page, text: Locator) {
  const height = await text.locator("xpath=ancestor::tr[1]").evaluate((row) => row.getBoundingClientRect().height);
  expect(height).toBeLessThanOrEqual(56);
}

async function expectTooltip(page: Page, target: Locator, full: string) {
  await target.hover();
  const tip = page.locator("[data-radix-popper-content-wrapper]");
  await expect(tip.filter({ hasText: full })).toBeVisible({ timeout: 5_000 });
  await page.keyboard.press("Escape");
  await page.mouse.move(640, 880);
  await expect(tip).toHaveCount(0, { timeout: 5_000 });
  // Keyboard focus shows it too.
  await target.focus();
  await expect(tip.filter({ hasText: full })).toBeVisible({ timeout: 5_000 });
  await target.blur();
  await expect(tip).toHaveCount(0, { timeout: 5_000 });
}

for (const language of ["en", "ar"] as const) {
  test(`Long names and titles are cut at their end at 1280 px (${language} page)`, async ({ page }, testInfo) => {
    test.setTimeout(240_000);
    await prepare();
    await page.addInitScript((lang) => localStorage.setItem("khaliduo.assessments.adminLanguage", lang), language);
    await signInAs(page, "hr");
    await page.setViewportSize({ width: 1280, height: 900 });

    // Results.
    await page.goto(`/assessments/results?test=${instrumentId}`);
    const table = page.locator("table.asm-dt");
    await expect(table.locator(".asm-fit-text").first()).toBeVisible({ timeout: 15_000 });
    // The table fits its box: no column is pushed out of view.
    expect(await table.evaluate((t) => t.getBoundingClientRect().width <= t.parentElement!.getBoundingClientRect().width + 1)).toBe(true);
    for (const name of [EN_NAME, AR_NAME]) {
      const text = table.locator(".asm-fit-text", { hasText: name });
      await expect(text).toBeVisible({ timeout: 15_000 });
      const facts = await expectCutAtEnd(text, name, 24);
      expect(facts.cut, "a 40-character name is cut at 1280 px").toBe(true);
      await expectOneLine(page, text);
      // The Candidate tag gave way to an icon first; its word is still read.
      const cell = text.locator("xpath=ancestor::*[contains(@class,'asm-fit')][1]");
      await expect(cell).toHaveAttribute("data-fit", "compact");
      await expect(cell.locator(".asm-fit-extra")).toHaveText(language === "ar" ? /مرشح/ : "Candidate");
      await expectTooltip(page, text.locator("xpath=ancestor::button[1]"), name);
    }
    const title = table.locator(".asm-fit-text", { hasText: TITLE }).first();
    await expectCutAtEnd(title, TITLE, 28);
    await expectTooltip(page, title, TITLE);
    await page.screenshot({ path: testInfo.outputPath(`results-long-${language}-1280.png`) });

    // Candidates list: name, position.
    await page.goto(`/assessments/candidates?q=${encodeURIComponent(TAG)}`);
    const english = page.locator("table.asm-dt .asm-fit-text", { hasText: EN_NAME });
    await expect(english).toBeVisible({ timeout: 15_000 });
    await expectCutAtEnd(english, EN_NAME, 24);
    await expectOneLine(page, english);
    await page.screenshot({ path: testInfo.outputPath(`candidates-long-${language}-1280.png`) });

    // Overview, latest released results.
    await page.goto("/assessments?range=7d");
    const recent = page.locator(".asm-ov-recent .asm-fit-text", { hasText: AR_NAME });
    await expect(recent).toBeVisible({ timeout: 15_000 });
    await expectCutAtEnd(recent, AR_NAME, 24);
    await expectCutAtEnd(page.locator(".asm-ov-recent .asm-fit-text", { hasText: EN_NAME }), EN_NAME, 24);
    await expectCutAtEnd(page.locator(".asm-ov-recent .asm-fit-text", { hasText: TITLE }).first(), TITLE, 28);
  });
}
