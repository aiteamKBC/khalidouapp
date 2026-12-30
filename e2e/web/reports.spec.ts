// Spec 016 AI assessment reports and survey insights downloads: browser checks
// of the print document (PDF and HTML from one template). Every person,
// question, key and picture here is synthetic.
//
// The AI summary is not generated here: the e2e OpenAI stand-in
// (lib/openai-stub.ts) only answers the development-plan schema, so a
// "Generate summary" call would be refused as an invalid reply (502). These
// tests cover the "No summary yet" document; see the note at the end of the
// file for what the stub needs before a summary step can be added.
import {
  test,
  expect,
  type Browser,
  type Download,
  type Page,
} from "@playwright/test";
import crypto from "node:crypto";
import fs from "node:fs";
import zlib from "node:zlib";
import {
  asAdmin,
  employeeLogin,
  request,
  seed,
  type AdminApi,
  type EmployeeKey,
} from "../fixtures/api.ts";
import { openSurveyWindowNow } from "../fixtures/db.ts";
import {
  MARKER_TEXT,
  pdfAnchorPages,
  pdfPageTexts,
  questionBlocks,
  splitBlocks,
} from "../fixtures/pdf.ts";
import { signInAs, watchPage } from "../fixtures/web.ts";
import { API_URL } from "../lib/env.ts";

// ---- synthetic content -------------------------------------------------------

const LETTERS = ["A", "B", "C", "D"] as const;
/** The employee always picks B, so some answers are right and some wrong. */
const PICK = "B";
const QUESTIONS = 26; // 25 plain single-choice questions, then one with a tall picture and a table
const FILLER =
  "Read the situation carefully and choose the one option that fits it best. " +
  "The figures and names in this question are invented for the test.";

const promptOf = (n: number) =>
  `Synthetic report question Q${String(n).padStart(2, "0")}.`;

function bigItem(n: number, pictureId?: string) {
  return {
    original_id: `Q${String(n).padStart(2, "0")}`,
    prompt: `${promptOf(n)} ${FILLER} ${FILLER}`,
    kind: "single_choice",
    section: n <= 13 ? "Reasoning" : "Numbers",
    choices: LETTERS.map((id) => ({
      id,
      text: `Option ${id}: a synthetic choice for this item`,
    })),
    ...(pictureId
      ? {
          stimulus_asset_id: pictureId,
          table: {
            headers: ["Month", "Orders", "Returns"],
            rows: Array.from({ length: 8 }, (_, row) => [
              `Month ${row + 1}`,
              String(100 + row * 7),
              String(3 + row),
            ]),
          },
        }
      : {}),
  };
}

const bigKeys = () =>
  Array.from({ length: QUESTIONS }, (_, index) => ({
    item_id: `Q${String(index + 1).padStart(2, "0")}`,
    answer: LETTERS[index % LETTERS.length],
    rationale: "",
  }));

const smallItem = (identity: string) => ({
  original_id: identity,
  prompt: `Synthetic short question ${identity}.`,
  kind: "single_choice",
  section: "Logic",
  choices: LETTERS.map((id) => ({ id, text: `Option ${id}` })),
});

/** A plain RGB PNG with horizontal bands, `width` x `height` pixels. */
function tallPng(width = 800, height = 2400): Buffer {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc32 = (buffer: Buffer) => {
    let c = 0xffffffff;
    for (const byte of buffer) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, crc]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8; // bit depth
  header[9] = 2; // RGB
  const stride = 1 + width * 3;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y += 1) {
    const band = Math.floor(y / 200) % 2 === 0;
    for (let x = 0; x < width; x += 1) {
      const offset = y * stride + 1 + x * 3;
      raw[offset] = band ? 40 : 220;
      raw[offset + 1] = band ? 90 : 230;
      raw[offset + 2] = (x * 255) / width;
    }
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", zlib.deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

/** POST /assessments/bank/{id}/images: the same upload the question editor uses. */
async function uploadPicture(
  hr: AdminApi,
  instrumentId: string,
): Promise<string> {
  const response = await fetch(
    `${API_URL}/assessments/bank/${instrumentId}/images?filename=tall-figure.png`,
    {
      method: "POST",
      headers: {
        authorization: `Bearer ${hr.session.accessToken}`,
        "content-type": "image/png",
      },
      body: new Uint8Array(tallPng()),
    },
  );
  const body = await response.json();
  expect(response.status, JSON.stringify(body).slice(0, 300)).toBeLessThan(300);
  return body.data.id as string;
}

/** Publish an exam (taken at /exam) through the bank API, like assessments.spec. */
async function publishExam(
  hr: AdminApi,
  input: {
    code: string;
    subjectId: string;
    items: (pictureId?: string) => unknown[];
    keys: unknown[];
    picture?: boolean;
  },
) {
  let exam = await hr.post("/assessments/bank", {
    code: input.code,
    title: `Synthetic ${input.code}`,
    track: "exam",
    assessment_kind: "exam",
  });
  exam = await hr.patch(`/assessments/bank/${exam.instrument_id}`, {
    expected_revision: exam.revision,
    time_limit_minutes: 60,
    subject_id: input.subjectId,
    level: 1,
  });
  const pictureId = input.picture
    ? await uploadPicture(hr, exam.instrument_id)
    : undefined;
  exam = await hr.put(`/assessments/bank/${exam.instrument_id}/draft`, {
    expected_revision: exam.current_version ? exam.current_version.revision : 0,
    instructions: "Answer every question.",
    passages: [],
    items: input.items(pictureId),
  });
  const version = exam.current_version;
  await hr.put(
    `/assessments/bank/${exam.instrument_id}/versions/${version.id}/keys`,
    {
      expected_revision: version.revision,
      answer_keys: input.keys,
    },
  );
  exam = await hr.get(`/assessments/bank/${exam.instrument_id}`);
  return hr.post(`/assessments/bank/${exam.instrument_id}/publish`, {
    expected_revision: exam.current_version.revision,
  });
}

async function employeePage(browser: Browser, key: EmployeeKey) {
  const context = await browser.newContext({
    viewport: { width: 1366, height: 900 },
  });
  const page = await context.newPage();
  const token = await employeeLogin(key);
  await page.addInitScript(
    (value) => sessionStorage.setItem("khaliduo.employee.auth", value),
    token,
  );
  return page;
}

/** At /exam with the list open: start one exam, answer every question with B, submit. */
async function takeExam(exam: Page, title: string, prompts: string[]) {
  await exam
    .getByRole("button", { name: `Start ${title}`, exact: true })
    .click();
  await expect(exam.getByRole("heading", { name: title })).toBeVisible();
  // Spec 021: new tests are "count only", so there is no "I understand" step.
  await expect(
    exam.getByRole("checkbox", { name: "I understand", exact: true }),
  ).toHaveCount(0);
  await exam.getByRole("button", { name: "Start exam", exact: true }).click();
  for (const [index, prompt] of prompts.entries()) {
    await expect(
      exam.getByText(prompt, { exact: false }).first(),
    ).toBeVisible();
    await exam
      .getByRole("radio", { name: new RegExp(`Option ${PICK}`) })
      .check();
    if (index < prompts.length - 1)
      await exam.getByRole("button", { name: "Next", exact: true }).click();
  }
  await expect(exam.getByText("Saved", { exact: false }).first()).toBeVisible();
  await exam
    .getByRole("button", { name: "Review and submit", exact: true })
    .last()
    .click();
  await exam.getByRole("button", { name: "Submit exam", exact: true }).click();
  await exam
    .getByRole("alertdialog")
    .getByRole("button", { name: "Yes, submit", exact: true })
    .click();
  await expect(
    exam.getByRole("button", { name: `Start ${title}`, exact: true }),
  ).toHaveCount(0);
}

type Prepared = {
  employeeId: string;
  employeeName: string;
  bigTitle: string;
  smallTitle: string;
  attemptIds: string[];
};

/** The person every report test reads: `late` (team A, so the team leader leads him). */
const TAKER: EmployeeKey = "late";
let prepared: Promise<Prepared> | null = null;

/**
 * Once per worker: HR publishes a 26-question exam (tall picture and a table in
 * the last question) and a 2-question exam, assigns both to `late`, who takes
 * them at /exam with HR's code; both results end up released.
 */
function prepareReport(browser: Browser): Promise<Prepared> {
  prepared ??= (async () => {
    const suffix = crypto.randomBytes(3).toString("hex").toUpperCase();
    const hr = await asAdmin("hr");
    const subject = await hr.post("/assessments/subjects", {
      code: `RP${suffix}`,
      name: `Reports ${suffix}`,
    });
    const big = await publishExam(hr, {
      code: `RP${suffix}-BIG`,
      subjectId: subject.id,
      picture: true,
      items: (pictureId) =>
        Array.from({ length: QUESTIONS }, (_, index) =>
          bigItem(index + 1, index + 1 === QUESTIONS ? pictureId : undefined),
        ),
      keys: bigKeys(),
    });
    const small = await publishExam(hr, {
      code: `RP${suffix}-SML`,
      subjectId: subject.id,
      items: () => [smallItem("S1"), smallItem("S2")],
      keys: [
        { item_id: "S1", answer: "B", rationale: "" },
        { item_id: "S2", answer: "D", rationale: "" },
      ],
    });
    const person = seed().employees[TAKER];
    for (const exam of [big, small]) {
      await hr.post("/assessments/exam-assignments", {
        instrument_id: exam.instrument_id,
        employee_ids: [person.id],
        request_key: `e2e-report-${suffix}-${exam.instrument_id}`.slice(0, 80),
      });
    }

    // The employee opens /exam from My assessments (signed in with his portal session).
    const employee = await employeePage(browser, TAKER);
    const watch = watchPage(employee);
    await employee.goto("/employee?view=assessments");
    const readyCard = employee.getByRole("region", { name: "Ready to take" });
    await expect(readyCard).toContainText(big.title);
    await readyCard
      .getByRole("link", { name: "Take the exam", exact: true })
      .first()
      .click();
    await expect(employee).toHaveURL(/\/exam$/);
    await expect(
      employee.getByRole("textbox", { name: "Exam code", exact: true }),
    ).toBeVisible();

    // HR's one code for him opens both exams (revealed through the API the screen uses).
    const { code } = await hr.post(
      `/assessments/employees/${person.id}/exam-code`,
    );
    await employee
      .getByRole("textbox", { name: "Exam code", exact: true })
      .fill(code);
    await employee
      .getByRole("button", { name: "Show my exams", exact: true })
      .click();
    await expect(
      employee.getByRole("button", { name: `Start ${big.title}`, exact: true }),
    ).toBeVisible();
    await expect(
      employee.getByRole("button", {
        name: `Start ${small.title}`,
        exact: true,
      }),
    ).toBeVisible();

    await takeExam(
      employee,
      big.title,
      Array.from({ length: QUESTIONS }, (_, index) => promptOf(index + 1)),
    );
    const back = employee.getByRole("button", {
      name: "Back to my exams",
      exact: true,
    });
    const startSmall = employee.getByRole("button", {
      name: `Start ${small.title}`,
      exact: true,
    });
    await expect(back.or(startSmall)).toBeVisible();
    if (await back.isVisible()) await back.click();
    await takeExam(employee, small.title, [
      "Synthetic short question S1.",
      "Synthetic short question S2.",
    ]);
    await watch.assertClean();
    await employee.context().close();

    // Both results released (fully keyed exams release on their own; release if held).
    const attemptIds: string[] = [];
    for (const exam of [big, small]) {
      let row:
        { attempt_id: string; state: string; revision: number } | undefined;
      await expect
        .poll(
          async () => {
            const rows = (await hr.get(
              `/assessments/results?employee_id=${person.id}&page_size=100`,
            )) as {
              attempt_id: string;
              state: string;
              revision: number;
              exam: { title: string };
            }[];
            row = rows.find((entry) => entry.exam.title === exam.title);
            return row?.state;
          },
          { timeout: 30_000 },
        )
        .toMatch(/^(released|held_for_review)$/);
      if (row!.state === "held_for_review")
        await hr.post(`/assessments/attempts/${row!.attempt_id}/release`, {
          expected_revision: row!.revision,
        });
      attemptIds.push(row!.attempt_id);
    }
    return {
      employeeId: person.id,
      employeeName: person.name,
      bigTitle: big.title,
      smallTitle: small.title,
      attemptIds,
    };
  })();
  return prepared;
}

/** Click a download button and keep the file; returns its path and suggested name. */
async function saveDownload(
  page: Page,
  button: string,
  testInfo: { outputPath: (name: string) => string },
) {
  const [download] = await Promise.all([
    page.waitForEvent("download") as Promise<Download>,
    page.getByRole("button", { name: button, exact: true }).click(),
  ]);
  expect(await download.failure()).toBeNull();
  const name = download.suggestedFilename();
  const file = testInfo.outputPath(
    `${crypto.randomUUID()}-${name.replace(/[^\w.-]+/g, "_")}`,
  );
  await download.saveAs(file);
  return { file, name };
}

async function openReport(page: Page, employeeId: string) {
  await signInAs(page, "hr");
  await page.goto(`/assessments/people/${employeeId}/report`);
  await expect(
    page.getByRole("button", { name: "Download PDF", exact: true }),
  ).toBeEnabled();
}

/** The attempt a question block belongs to: q-<id8>-<n> -> <id8>. */
const attemptOf = (blockId: string) =>
  blockId.replace(/^q-/, "").replace(/-\d+$/, "");

const REPORT_NAME = /^.+ - Assessment report - \d{4}-\d{2}-\d{2}\.(pdf|html)$/;

// ---- tests -----------------------------------------------------------------

test("report PDF: page 1 is the summary, each answer sheet starts a page, no question block is split", async ({
  page,
  browser,
}, testInfo) => {
  test.setTimeout(480_000);
  const ready = await prepareReport(browser);
  const watch = watchPage(page);
  await openReport(page, ready.employeeId);
  const { file, name } = await saveDownload(page, "Download PDF", testInfo);
  expect(name).toMatch(REPORT_NAME);
  expect(name.endsWith(".pdf")).toBe(true);
  expect(fs.readFileSync(file).subarray(0, 5).toString("latin1")).toBe("%PDF-");

  const pages = pdfPageTexts(file);
  expect(pages.length).toBeGreaterThan(2);
  // No marker text leaks into the PDF text layer (bug A2).
  expect(
    pages.filter((text) => MARKER_TEXT.test(text)).length,
    "pages with marker text",
  ).toBe(0);
  const anchors = pdfAnchorPages(file);
  const blocks = questionBlocks(anchors);
  // 26 + 2 questions of this person's two exams (older released attempts add more).
  expect(blocks.length, "question anchors in the PDF").toBeGreaterThanOrEqual(
    QUESTIONS + 2,
  );

  // No question block spans two pages: start and end anchors on the same page.
  expect(splitBlocks(anchors), "blocks split across pages").toEqual([]);

  // Page 1: the manager summary only; no question or sheet of any answer sheet.
  expect(pages[0]).toMatch(/No summary yet/i);
  expect(anchors.get("summary-start")).toBe(1);
  expect(anchors.get("summary-end")).toBe(1);
  expect(
    [...anchors.entries()]
      .filter(([id, at]) => at === 1 && /^(start-q-|end-q-|sheet-)/.test(id))
      .map(([id]) => id),
  ).toEqual([]);

  // Each answer sheet starts on a new page: its sheet anchor's page holds no block
  // of another attempt, and no page holds blocks of two attempts.
  const attemptsByPage = new Map<number, Set<string>>();
  for (const id of blocks) {
    const pageNumber = anchors.get(`start-${id}`)!;
    const set = attemptsByPage.get(pageNumber) ?? new Set<string>();
    set.add(attemptOf(id));
    attemptsByPage.set(pageNumber, set);
  }
  const shared = [...attemptsByPage.entries()].filter(
    ([, set]) => set.size > 1,
  );
  expect(
    shared.map(
      ([pageNumber, set]) => `page ${pageNumber}: ${[...set].join(", ")}`,
    ),
  ).toEqual([]);
  const sheets = [...anchors.entries()].filter(([id]) =>
    id.startsWith("sheet-"),
  );
  for (const [id, pageNumber] of sheets) {
    const attempt = id.slice("sheet-".length);
    const others = [...(attemptsByPage.get(pageNumber) ?? [])].filter(
      (other) => other !== attempt,
    );
    expect(others, `${id} starts page ${pageNumber}`).toEqual([]);
    expect(
      sheets.filter(([, at]) => at === pageNumber).length,
      `one sheet on page ${pageNumber}`,
    ).toBe(1);
  }
  expect(sheets.length).toBeGreaterThanOrEqual(2);
  // Both of today's exams have their own sheet in the file.
  const attempts = new Set(blocks.map(attemptOf));
  expect(attempts.size).toBeGreaterThanOrEqual(2);
  // The 26-question exam's sheet runs over more than one page (so the checks above bite).
  const bigAttempt = blocks.find((id) => id.endsWith(`-${QUESTIONS}`));
  expect(bigAttempt, "the 26-question sheet is in the file").toBeTruthy();
  const bigPages = new Set(
    blocks
      .filter((id) => attemptOf(id) === attemptOf(bigAttempt!))
      .map((id) => anchors.get(`start-${id}`)!),
  );
  expect(bigPages.size).toBeGreaterThan(1);
  await watch.assertClean();
});

test("report HTML: self-contained, pictures inlined as data URIs, no external links", async ({
  page,
  browser,
}, testInfo) => {
  test.setTimeout(480_000);
  const ready = await prepareReport(browser);
  await openReport(page, ready.employeeId);
  const { file, name } = await saveDownload(page, "Download HTML", testInfo);
  expect(name).toMatch(REPORT_NAME);
  expect(name.endsWith(".html")).toBe(true);
  const html = fs.readFileSync(file, "utf8");

  expect(html).toContain(ready.bigTitle);
  expect(html).toContain(ready.smallTitle);
  expect(html).toMatch(/No summary yet/i);
  // Every question block is marked for the page-split check.
  expect((html.match(/data-block="q/g) ?? []).length).toBeGreaterThanOrEqual(
    QUESTIONS + 2,
  );

  // No http(s) src / href / srcset / CSS url(): the file makes no external request.
  expect(html).not.toMatch(
    /\b(?:src|href|srcset|poster|action)\s*=\s*["']?\s*(?:https?:)?\/\//i,
  );
  expect(html).not.toMatch(/url\(\s*["']?\s*(?:https?:)?\/\//i);
  expect(html).not.toMatch(/@import\s+(?:url\()?\s*["']?\s*(?:https?:)?\/\//i);

  // Pictures are inlined: every <img src> is a data: URI, and the tall figure is there.
  const sources = [
    ...html.matchAll(/<img\b[^>]*?\bsrc\s*=\s*["']([^"']*)["']/gi),
  ].map((match) => match[1]);
  expect(sources.length).toBeGreaterThanOrEqual(1);
  expect(sources.filter((source) => !source.startsWith("data:"))).toEqual([]);
  expect(
    sources.some((source) => source.startsWith("data:image/png;base64,")),
  ).toBe(true);
});

test("report access: a team leader and an employee are refused by the API", async ({
  browser,
}) => {
  test.setTimeout(480_000);
  const ready = await prepareReport(browser);
  const lead = await asAdmin("lead");
  const id = ready.employeeId;
  const paths = [
    `/assessments/people/${id}/report`,
    `/assessments/people/${id}/report/download?format=pdf`,
    `/assessments/people/${id}/report/download?format=html`,
  ];
  // The leader leads `late`'s team, so the refusal is the HR-only rule, not scope.
  for (const path of paths)
    expect(await lead.status("GET", path), `lead ${path}`).toBe(403);
  expect(
    await lead.status("POST", `/assessments/people/${id}/report/summary`, {
      attempt_ids: ready.attemptIds,
      language: "en",
    }),
  ).toBe(403);

  // An employee (the person himself) is refused too. His portal token is not an
  // admin token, so the admin API may refuse it as 401 before the HR check (403).
  const employeeToken = await employeeLogin(TAKER);
  for (const path of paths) {
    const response = await request<Response>("GET", path, {
      token: employeeToken,
      raw: true,
    });
    expect([401, 403], `employee ${path}`).toContain(response.status);
    expect(response.headers.get("content-disposition") ?? "").not.toMatch(
      /attachment/i,
    );
  }

  // HR may read it (the same calls succeed for HR).
  const hr = await asAdmin("hr");
  expect(await hr.status("GET", paths[0])).toBe(200);
});

/** Make sure the latest survey window has answers: two employees answer through the portal API. */
async function ensureSurveyAnswers(hr: AdminApi) {
  const existing = (await hr.get(
    "/assessments/bank?search=JS&kind=staff_survey",
  )) as {
    instrument_id: string;
    code: string;
  }[];
  let survey = existing.find((row) => row.code === "JS");
  if (!survey) {
    let paper = await hr.post("/assessments/bank", {
      code: "JS",
      title: "Synthetic JS",
      track: "open",
      assessment_kind: "staff_survey",
    });
    paper = await hr.put(`/assessments/bank/${paper.instrument_id}/draft`, {
      expected_revision: paper.current_version
        ? paper.current_version.revision
        : 0,
      instructions: "There are no right answers.",
      passages: [],
      items: ["S1", "S2"].map((identity) => ({
        original_id: identity,
        prompt: `Synthetic statement ${identity}`,
        kind: "scale",
        section: "Clarity",
        scale_min: 1,
        scale_max: 10,
        scale_labels: { min: "Not at all", max: "Completely" },
      })),
    });
    paper = await hr.get(`/assessments/bank/${paper.instrument_id}`);
    survey = await hr.post(`/assessments/bank/${paper.instrument_id}/publish`, {
      expected_revision: paper.current_version.revision,
    });
  }
  const settings = await hr.get("/assessments/schedule/survey");
  await hr.put("/assessments/schedule/survey", {
    enabled: true,
    notice_text: settings.default_notice,
    instrument_ids: [survey!.instrument_id],
  });
  openSurveyWindowNow(seed().companyId);

  for (const key of ["other", "late"] as const) {
    const token = await employeeLogin(key);
    const form = await request<Response>(
      "GET",
      "/employee-portal/assessments/survey/current",
      {
        token,
        raw: true,
      },
    );
    if (!form.ok) continue; // already answered, or no open window (a closed one is used below)
    const view = (await form.json()).data as {
      sections: {
        instrument_code: string;
        items: {
          original_id: string;
          kind: string;
          scale_min?: number | null;
          scale_max?: number | null;
        }[];
      }[];
    };
    const answers: Record<string, Record<string, number>> = {};
    for (const section of view.sections) {
      for (const item of section.items.filter(
        (entry) => entry.kind === "scale",
      )) {
        const low = item.scale_min ?? 1;
        const high = item.scale_max ?? 10;
        (answers[section.instrument_code] ??= {})[item.original_id] = Math.min(
          high,
          low + 6,
        );
      }
    }
    if (!Object.keys(answers).length) continue;
    const sent = await request<Response>(
      "POST",
      "/employee-portal/assessments/survey/current/responses",
      {
        token,
        body: { answers },
        raw: true,
      },
    );
    expect([200, 409], `survey answer for ${key}`).toContain(sent.status);
  }
}

test("survey insights: HR downloads PDF and HTML with the page's response counts and no individual answers", async ({
  page,
}, testInfo) => {
  test.setTimeout(240_000);
  const hr = await asAdmin("hr");
  await ensureSurveyAnswers(hr);
  // What the page shows by default (open window, else the latest closed one).
  const insights = (await hr.get("/assessments/survey/insights")) as {
    window_id: string;
    period: string;
    participation_count: number;
    company: { response_count: number };
    teams: { name: string; response_count: number }[];
  };
  expect(
    insights.company.response_count,
    "the survey window needs answers",
  ).toBeGreaterThan(0);

  const watch = watchPage(page);
  await signInAs(page, "hr");
  await page.goto("/assessments/insights?source=survey");
  await expect(page.getByText(/read with care/i).first()).toBeVisible();
  // The page's own table shows the company row count the file must carry.
  const companyRow = page.getByRole("row").filter({ hasText: "Whole company" });
  await expect(companyRow).toContainText(
    String(insights.company.response_count),
  );

  const pdf = await saveDownload(page, "Download PDF", testInfo);
  expect(pdf.name).toMatch(/\.pdf$/);
  expect(fs.readFileSync(pdf.file).subarray(0, 5).toString("latin1")).toBe(
    "%PDF-",
  );
  const pdfPages = pdfPageTexts(pdf.file);
  expect(pdfPages.join("\n")).toContain(
    String(insights.company.response_count),
  );
  expect(
    pdfPages.filter((text) => MARKER_TEXT.test(text)).length,
    "pages with marker text",
  ).toBe(0);
  // One chart or question with its results per unbreakable block (if the template marks them).
  expect(
    splitBlocks(pdfAnchorPages(pdf.file)),
    "survey blocks split across pages",
  ).toEqual([]);

  const html = await saveDownload(page, "Download HTML", testInfo);
  expect(html.name).toMatch(/\.html$/);
  const document = fs.readFileSync(html.file, "utf8");
  const text = document
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ");
  // The same counts the page shows: the company row and every team row.
  const counted = [
    {
      name: null as string | null,
      response_count: insights.company.response_count,
    },
    ...insights.teams,
  ];
  for (const row of counted) {
    expect(text).toMatch(new RegExp(`(^|\\D)${row.response_count}(\\D|$)`));
    if (row.name) expect(text).toContain(row.name);
  }
  // Never who answered or what one person answered.
  for (const person of Object.values(seed().employees)) {
    expect(document).not.toContain(person.name);
    expect(document).not.toContain(person.email);
    expect(document).not.toContain(person.id);
  }
  expect(document).not.toMatch(/"answers"\s*:/);
  expect(document).not.toMatch(
    /\b(?:src|href)\s*=\s*["']?\s*(?:https?:)?\/\//i,
  );
  await watch.assertClean();
});

// Note for the stub (lib/openai-stub.ts): to cover "Generate summary", it must
// recognise the report request (e.g. a schema or data key the report prompt
// sends) and answer {overview, strengths[], needs_checking[], next_step} with
// no digit that is not in the supplied data and none of the refused words.
