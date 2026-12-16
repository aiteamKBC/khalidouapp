// Spec 022: job description states, list URL, editor operations, validation,
// import choices, server readers and the string files. Invented data only.
// node --experimental-strip-types --test src/features/job-descriptions/job-descriptions.test.ts
import assert from "node:assert/strict";
import test from "node:test";
import { jdAdminAr } from "./i18n/admin-ar.ts";
import { jdAdminEn } from "./i18n/admin-en.ts";
import { ar } from "./i18n/ar.ts";
import { documentAr } from "./i18n/document-ar.ts";
import { documentEn } from "./i18n/document-en.ts";
import { en } from "./i18n/en.ts";
import {
  LIMITS,
  addItem,
  addSection,
  cleanDraft,
  commentProblem,
  draftProblems,
  emptyContent,
  move,
  moveItem,
  moveSection,
  removeItem,
  removeSection,
  sameDraft,
  setItem,
  switchSectionKind,
} from "./model/content.ts";
import {
  choiceSummary,
  choiceValue,
  confidenceLabel,
  decisions,
  duplicateChoices,
  initialChoices,
  isAmbiguous,
  parseChoiceValue,
} from "./model/import.ts";
import {
  activeJdFilters,
  jdExportParams,
  jdFilterKey,
  jdParams,
  parseJdSearch,
  resetJdFilters,
  withJdFilters,
  withJdState,
  withJdView,
} from "./model/list-search.ts";
import {
  normaliseDetail,
  normaliseEmployeeJd,
  normaliseImportPreview,
  normaliseImportResult,
  normaliseList,
} from "./model/normalise.ts";
import {
  FILTER_STATES,
  canSendRow,
  canStartNewVersion,
  daysSince,
  inForceOf,
  needsWhatChanged,
  rowActions,
  stateTone,
  ticksAfterSend,
} from "./model/states.ts";
import { staysOnDraft } from "./model/detail-search.ts";
import type { DraftInput, JdDetail, JdListRow, JdVersion } from "./model/types";

const TEAM = "6f1c2b9e-1d2a-4b4c-9a51-0c7e2f3a4b5c";
const JD = "11111111-2222-4333-8444-555555555555";
const V1 = "aaaaaaaa-0000-4000-8000-000000000001";
const V2 = "aaaaaaaa-0000-4000-8000-000000000002";
const EMP = "bbbbbbbb-0000-4000-8000-000000000001";
const EMP2 = "bbbbbbbb-0000-4000-8000-000000000002";

// ---- URL --------------------------------------------------------------------------

test("URL keeps well-formed filters and drops the rest", () => {
  assert.deepEqual(
    parseJdSearch({
      q: "  sam   lee ",
      state: "waiting",
      department: " Sales ",
      team: TEAM.toUpperCase(),
      page: "3",
    }),
    { q: "sam lee", state: "waiting", department: "Sales", team: TEAM, page: 3 },
  );
  assert.deepEqual(
    parseJdSearch({ state: "lost", team: "not-a-uuid", page: "1", view: "other" }),
    {},
  );
});

test("the Not responded view ignores a state in the URL", () => {
  assert.deepEqual(parseJdSearch({ view: "not_responded", state: "draft" }), {
    view: "not_responded",
  });
});

test("filters reset the page; chips and the view replace each other", () => {
  const search = { q: "sam", state: "draft" as const, page: 4 };
  assert.deepEqual(withJdFilters(search, { department: "Sales" }), {
    q: "sam",
    state: "draft",
    department: "Sales",
  });
  assert.deepEqual(withJdView(search, "not_responded"), { q: "sam", view: "not_responded" });
  assert.deepEqual(withJdState({ view: "not_responded", q: "x" }, "approved"), {
    q: "x",
    state: "approved",
  });
  assert.deepEqual(resetJdFilters({ q: "x", team: TEAM, view: "not_responded" }), {
    view: "not_responded",
  });
  assert.deepEqual(activeJdFilters({ q: "x", team: TEAM, page: 2 }), ["q", "team"]);
});

test("ticks are kept while typing a name, cleared when other filters change", () => {
  assert.equal(jdFilterKey({ q: "a" }), jdFilterKey({ q: "b" }));
  assert.notEqual(jdFilterKey({ state: "draft" }), jdFilterKey({ state: "approved" }));
});

test("API params: Not responded asks for waiting, longest wait first", () => {
  assert.deepEqual(jdParams({ team: TEAM, page: 2 }), { team_id: TEAM, page: 2, page_size: 25 });
  assert.deepEqual(jdParams({ view: "not_responded" }), {
    state: "waiting",
    not_responded: true,
    page: 1,
    page_size: 25,
  });
  assert.deepEqual(jdExportParams({ q: "sam", state: "approved", page: 3 }), {
    q: "sam",
    state: "approved",
  });
});

// ---- states -----------------------------------------------------------------------

const row = (patch: Partial<JdListRow>): JdListRow => ({
  id: JD,
  employee: { id: EMP, name: "Test Person" },
  source_name: null,
  team: null,
  job_title: null,
  department: null,
  state: "draft",
  latest_version: null,
  draft_version_id: null,
  sent_version_id: null,
  in_force_version_id: null,
  sent_at: null,
  responded_at: null,
  reminder_sent_at: null,
  days_waiting: null,
  signed_on_paper_on: null,
  ...patch,
});

test("row actions follow the versions the row has", () => {
  assert.deepEqual(rowActions(row({ id: null, state: "none" })), ["create"]);
  assert.deepEqual(rowActions(row({ id: null, state: "none", employee: null })), []);
  assert.deepEqual(rowActions(row({ draft_version_id: V1 })), ["open", "edit", "send"]);
  assert.deepEqual(
    rowActions(row({ state: "waiting", sent_version_id: V1, in_force_version_id: V2 })),
    ["open", "edit", "withdraw", "remind", "pdf"],
  );
  assert.deepEqual(rowActions(row({ state: "unassigned", employee: null, draft_version_id: V1 })), [
    "open",
    "attach",
    "edit",
  ]);
  assert.equal(canSendRow(row({ draft_version_id: V1 })), true);
  assert.equal(canSendRow(row({ draft_version_id: V1, employee: null })), false);
});

test("every filter state has a tone and a label in both languages", () => {
  for (const state of FILTER_STATES) {
    assert.ok(stateTone(state));
    assert.ok(jdAdminEn.states[state]);
    assert.ok(jdAdminAr.states[state]);
  }
  assert.equal(stateTone("approved"), "pass");
  assert.equal(stateTone("changes_requested"), "bad");
  assert.equal(stateTone("waiting"), "wait");
});

const version = (patch: Partial<JdVersion>): JdVersion => ({
  id: V1,
  number: 1,
  state: "draft",
  content_hash: null,
  job_title: "Analyst",
  department: null,
  language: "en",
  effective_date: null,
  content: emptyContent("I agree."),
  update_job_title: true,
  what_changed: null,
  based_on_version_id: null,
  created_at: "2026-12-01T09:00:00Z",
  updated_at: null,
  sent_at: null,
  viewed_at: null,
  reminder_sent_at: null,
  responded_at: null,
  approved_at: null,
  approved_via: null,
  ...patch,
});

const detail = (versions: JdVersion[], requests = 0): JdDetail => ({
  id: JD,
  employee: { id: EMP, name: "Test Person", job_title: null, team: null },
  source_name: null,
  handbook_ref: null,
  state: "draft",
  signed_on_paper_on: null,
  signed_marked_at: null,
  signed_marked_by: null,
  versions,
  events: [],
  open_requests: Array.from({ length: requests }, (_, i) => ({
    id: `r${i}`,
    kind: "changes" as const,
    version_id: V1,
    comment: "Please add the travel duty.",
    section: null,
    status: "open" as const,
    created_at: "2026-12-02T09:00:00Z",
  })),
});

test("What changed is required after an earlier sent version or a request", () => {
  const first = version({});
  assert.equal(needsWhatChanged(detail([first]), first), false);
  const approved = version({ state: "approved", sent_at: "2026-12-01T10:00:00Z" });
  const second = version({ id: V2, number: 2 });
  assert.equal(needsWhatChanged(detail([second, approved]), second), true);
  assert.equal(needsWhatChanged(detail([first], 1), first), true);
});

test("in force is the latest approved; a new version is offered only without a draft", () => {
  const a1 = version({ state: "superseded" });
  const a2 = version({ id: V2, number: 2, state: "approved" });
  assert.equal(inForceOf([a1, a2])?.id, V2);
  assert.equal(canStartNewVersion(detail([a2])), true);
  assert.equal(canStartNewVersion(detail([a2, version({ id: "v3", number: 3 })])), false);
});

test("days since counts whole days", () => {
  const now = Date.parse("2026-12-10T12:00:00Z");
  assert.equal(daysSince("2026-12-07T13:00:00Z", now), 2);
  assert.equal(daysSince("2026-12-10T11:00:00Z", now), 0);
  assert.equal(daysSince(null, now), null);
});

// ---- editor -----------------------------------------------------------------------

test("move shifts one entry and ignores moves past either end", () => {
  assert.deepEqual(move(["a", "b", "c"], 0, 1), ["b", "a", "c"]);
  assert.deepEqual(move(["a", "b", "c"], 2, -1), ["a", "c", "b"]);
  assert.deepEqual(move(["a", "b"], 0, -1), ["a", "b"]);
  assert.deepEqual(move(["a", "b"], 1, 1), ["a", "b"]);
});

test("sections and items: add, edit, reorder, remove", () => {
  let content = emptyContent("I agree.");
  content = addSection(content, "list");
  content = addSection(content, "text");
  assert.equal(content.sections.length, 2);
  content = setItem(content, 0, 0, "First");
  content = addItem(content, 0);
  content = setItem(content, 0, 1, "Second");
  content = moveItem(content, 0, 1, -1);
  assert.deepEqual((content.sections[0] as { items: string[] }).items, ["Second", "First"]);
  content = removeItem(content, 0, 0);
  assert.deepEqual((content.sections[0] as { items: string[] }).items, ["First"]);
  content = moveSection(content, 1, -1);
  assert.ok("text" in content.sections[0]);
  content = removeSection(content, 0);
  assert.equal(content.sections.length, 1);
  // Items on a text section are ignored.
  assert.equal(addItem(addSection(emptyContent(), "text"), 0).sections.length, 1);
});

test("limits: no 31st section, no 61st item", () => {
  let content = emptyContent();
  for (let i = 0; i < LIMITS.sections + 2; i += 1) content = addSection(content, "list");
  assert.equal(content.sections.length, LIMITS.sections);
  for (let i = 0; i < LIMITS.items + 5; i += 1) content = addItem(content, 0);
  assert.equal((content.sections[0] as { items: string[] }).items.length, LIMITS.items);
});

test("switching a section between list and text keeps the words", () => {
  const text = switchSectionKind({
    heading: "Duties",
    list_label: null,
    items: ["One", " ", "Two"],
  });
  assert.deepEqual(text, { heading: "Duties", text: "One\nTwo" });
  assert.deepEqual(switchSectionKind({ heading: "Duties", text: "- One\n\n• Two" }), {
    heading: "Duties",
    list_label: null,
    items: ["One", "Two"],
  });
});

test("employee comments must be 10 to 2,000 characters (trimmed)", () => {
  assert.equal(commentProblem("   short   "), "short");
  assert.equal(commentProblem("Ten chars!"), null);
  assert.equal(commentProblem("x".repeat(2000)), null);
  assert.equal(commentProblem("x".repeat(2001)), "long");
});

const draft = (patch: Partial<DraftInput> = {}): DraftInput => ({
  job_title: "Analyst",
  department: null,
  language: "en",
  effective_date: null,
  content: {
    ...emptyContent("I agree."),
    sections: [{ heading: "Duties", list_label: null, items: ["Analyse"] }],
  },
  update_job_title: true,
  what_changed: null,
  ...patch,
});

test("draft problems: saving is lenient, sending needs the full document", () => {
  assert.deepEqual(draftProblems(draft()), []);
  assert.deepEqual(draftProblems(draft({ job_title: " " })), [
    { field: "job_title", problem: "required" },
  ]);
  const empty = draft({
    content: { ...emptyContent(""), sections: [{ heading: "", list_label: null, items: [""] }] },
  });
  assert.equal(draftProblems(empty).length, 1); // only the heading
  const forSend = draftProblems(empty, { forSend: true, whatChangedRequired: true });
  assert.deepEqual(
    forSend.map((p) => p.field),
    ["acknowledgement_text", "heading", "items", "what_changed"],
  );
  assert.deepEqual(draftProblems(draft({ job_title: "x".repeat(201) })), [
    { field: "job_title", problem: "long" },
  ]);
});

test("cleaning trims text, drops empty items and blank optional fields", () => {
  const clean = cleanDraft(
    draft({
      department: "  ",
      content: {
        ...emptyContent(" I agree. "),
        details: { programme: " ", job_level: " Senior " },
        role_purpose: "  ",
        sections: [{ heading: " Duties ", list_label: " ", items: [" One ", "", "  "] }],
      },
    }),
  );
  assert.equal(clean.department, null);
  assert.deepEqual(clean.content.details, { job_level: "Senior" });
  assert.equal(clean.content.role_purpose, null);
  assert.deepEqual(clean.content.sections, [
    { heading: "Duties", list_label: null, items: ["One"] },
  ]);
  assert.equal(clean.content.acknowledgement_text, "I agree.");
  assert.ok(sameDraft(draft(), draft({ job_title: " Analyst " })));
  assert.ok(!sameDraft(draft(), draft({ job_title: "Lead" })));
});

// ---- import -----------------------------------------------------------------------

const preview = normaliseImportPreview({
  file_token: "tok",
  records: [
    {
      index: 0,
      name_in_handbook: "Test One",
      confidence: "sure",
      suggested_employee_id: EMP,
      candidates: [],
    },
    {
      index: 1,
      name_in_handbook: "Same Name",
      confidence: "likely",
      suggested_employee_id: null,
      candidates: [
        { id: EMP, name: "Same Name", team: { name: "Sales" }, job_title: "Rep", status: "active" },
        { id: EMP2, name: "Same Name", team: "Ops", job_title: null, status: "active" },
      ],
    },
    {
      index: 2,
      name_in_handbook: "Nobody",
      confidence: null,
      suggested_employee_id: null,
      candidates: [],
    },
  ],
  counts: { records: 3, matched: 1, ambiguous: 1, unmatched: 1 },
});

test("import preview reader and the starting choices", () => {
  assert.equal(preview.records[1].candidates[0].team, "Sales");
  assert.equal(preview.records[1].candidates[1].team, "Ops");
  assert.equal(isAmbiguous(preview.records[1]), true);
  const choices = initialChoices(preview);
  assert.deepEqual(choices[0], { kind: "employee", employeeId: EMP });
  assert.deepEqual(choices[1], { kind: "unassigned" });
  assert.deepEqual(choiceSummary(choices), { drafts: 1, unassigned: 2, skipped: 0 });
});

test("one employee chosen for two records is flagged", () => {
  const choices = { ...initialChoices(preview), 1: { kind: "employee" as const, employeeId: EMP } };
  assert.deepEqual(
    [...duplicateChoices(choices).entries()],
    [
      [0, [1]],
      [1, [0]],
    ],
  );
  assert.equal(duplicateChoices(initialChoices(preview)).size, 0);
});

test("decisions send employee, unassigned (null) or skip for every record", () => {
  const choices = { ...initialChoices(preview), 2: { kind: "skip" as const } };
  assert.deepEqual(decisions(preview, choices), [
    { index: 0, employee_id: EMP, skip: false },
    { index: 1, employee_id: null, skip: false },
    { index: 2, employee_id: null, skip: true },
  ]);
  assert.deepEqual(parseChoiceValue(choiceValue({ kind: "employee", employeeId: EMP })), {
    kind: "employee",
    employeeId: EMP,
  });
  assert.deepEqual(parseChoiceValue("skip"), { kind: "skip" });
  assert.deepEqual(parseChoiceValue("e:"), { kind: "unassigned" });
});

test("confidence words become labels", () => {
  assert.equal(confidenceLabel("Sure"), "sure");
  assert.equal(confidenceLabel("confirmed by owner"), "confirmed");
  assert.equal(confidenceLabel("maybe"), "unsure");
  assert.equal(confidenceLabel(null), "none");
});

// ---- readers ----------------------------------------------------------------------

test("list reader accepts rows in data or data.rows, counts in data or meta", () => {
  const flat = normaliseList(
    [{ id: JD, employee: { id: EMP, name: "Test" }, state: "approved" }],
    { page: 1, page_size: 25, total: 1, total_pages: 1, counts: { approved: 4, draft: 2 } },
    25,
  );
  assert.equal(flat.rows[0].state, "approved");
  assert.equal(flat.counts.approved, 4);
  assert.equal(flat.counts.none, 0);
  const nested = normaliseList(
    {
      rows: [{ id: null, employee: { id: EMP, name: "No JD" }, state: "none" }],
      counts: { none: 7 },
      open_requests: 3,
      departments: ["Sales", ""],
    },
    { total: 30 },
    25,
  );
  assert.equal(nested.rows[0].id, null);
  assert.equal(nested.counts.none, 7);
  assert.equal(nested.open_requests, 3);
  assert.deepEqual(nested.departments, ["Sales"]);
  assert.equal(nested.meta.total_pages, 2);
});

test("detail reader orders versions newest first and keeps open requests only", () => {
  const d = normaliseDetail({
    id: JD,
    employee: { id: EMP, name: "Test", team: { name: "Sales" } },
    state: "waiting",
    versions: [
      {
        id: V1,
        number: 1,
        state: "approved",
        content: { sections: [{ heading: "A", items: ["x", 3] }] },
      },
      { id: V2, number: 2, state: "sent", language: "ar", content: {} },
    ],
    events: [
      {
        id: "e1",
        event: "sent",
        actor: { kind: "admin", name: "HR Person" },
        created_at: "2026-12-01T00:00:00Z",
      },
      {
        id: "e2",
        event: "approved",
        actor_employee_id: EMP,
        actor_name: "Test",
        created_at: "2026-12-02T00:00:00Z",
      },
    ],
    open_requests: [
      { id: "r1", kind: "edit", comment: "Please update.", status: "open" },
      { id: "r2", kind: "changes", comment: "Old one.", status: "done" },
    ],
  });
  assert.deepEqual(
    d.versions.map((v) => v.number),
    [2, 1],
  );
  assert.equal(d.versions[0].language, "ar");
  assert.deepEqual(d.versions[1].content.sections, [
    { heading: "A", list_label: null, items: ["x"] },
  ]);
  assert.equal(d.employee?.team, "Sales");
  assert.deepEqual(
    d.events.map((e) => [e.event, e.actor_kind]),
    [
      ["approved", "employee"],
      ["sent", "admin"],
    ],
  );
  assert.deepEqual(
    d.open_requests.map((r) => r.id),
    ["r1"],
  );
});

test("employee reader", () => {
  const view = normaliseEmployeeJd({
    pending: { id: V2, number: 2, state: "sent" },
    in_force: null,
  });
  assert.equal(view.pending?.number, 2);
  assert.equal(view.in_force, null);
  assert.equal(view.open_request, null);
});

test("list reader: the server's row shape (agent J) gives team, version and action ids", () => {
  const list = normaliseList(
    {
      rows: [
        {
          id: JD,
          employee: {
            id: EMP,
            name: "Test",
            status: "active",
            archived: false,
            teams: [{ id: TEAM, name: "Sales" }],
          },
          state: "waiting",
          job_title: "Clerk",
          version: 2,
          version_state: "sent",
          latest_version_id: V2,
          draft_version_id: null,
          sent_version_id: V2,
          in_force_version_id: V1,
          reminder_sent_at: "2026-12-04T09:00:00Z",
          days_waiting: 5,
        },
      ],
      total: 60,
      page: 2,
      page_size: 25,
      counts: { waiting: 1 },
      departments: ["Office"],
      open_requests: 0,
    },
    {},
    25,
  );
  const row = list.rows[0];
  assert.deepEqual(row.team, { id: TEAM, name: "Sales" });
  assert.deepEqual(row.latest_version, { id: V2, number: 2, state: "sent" });
  assert.equal(row.sent_version_id, V2);
  assert.equal(row.draft_version_id, null);
  assert.equal(row.reminder_sent_at, "2026-12-04T09:00:00Z");
  assert.deepEqual(list.meta, { page: 2, page_size: 25, total: 60, total_pages: 3 });
});

test("detail reader: actor as a name with actor_kind, comments, reminder and import names", () => {
  const d = normaliseDetail({
    id: JD,
    employee: { id: EMP, name: "Test", job_title: "Clerk", teams: [{ id: TEAM, name: "Sales" }] },
    state: "changes_requested",
    signed_marked_by: "Hana HR",
    versions: [],
    events: [
      {
        id: "e1",
        event: "created",
        actor: null,
        actor_kind: "system",
        detail: { source: "import" },
        created_at: "2026-12-01T00:00:00Z",
      },
      {
        id: "e2",
        event: "reminder_sent",
        actor: "Hana HR",
        actor_kind: "admin",
        detail: {},
        created_at: "2026-12-02T00:00:00Z",
      },
      {
        id: "e3",
        event: "changes_requested",
        actor: "Test",
        actor_kind: "employee",
        comment: "Add the duty.",
        detail: {},
        created_at: "2026-12-03T00:00:00Z",
      },
    ],
    open_requests: [],
  });
  assert.equal(d.employee?.team, "Sales");
  assert.equal(d.employee?.job_title, "Clerk");
  assert.equal(d.signed_marked_by, "Hana HR");
  assert.deepEqual(
    d.events.map((e) => [e.event, e.actor_name, e.actor_kind, e.comment]),
    [
      ["changes_requested", "Test", "employee", "Add the duty."],
      ["reminded", "Hana HR", "admin", null],
      ["imported", null, "system", null],
    ],
  );
});

test("import result reader uses the server's counts", () => {
  assert.deepEqual(
    normaliseImportResult({
      drafts_created: 2,
      versions_added: 1,
      unassigned_created: 1,
      skipped: 0,
    }),
    { created_drafts: 2, created_versions: 1, unassigned: 1, skipped: 0 },
  );
});

test("employee reader keeps the content hash for Approve", () => {
  const view = normaliseEmployeeJd({
    pending: { id: V2, number: 2, state: "sent", content_hash: "abc" },
    waiting_for_hr: false,
  });
  assert.equal(view.pending?.content_hash, "abc");
  assert.equal(view.waiting_for_hr, false);
});

// ---- strings ----------------------------------------------------------------------

function keys(value: unknown, prefix = ""): string[] {
  if (!value || typeof value !== "object") return [prefix];
  return Object.entries(value as Record<string, unknown>).flatMap(([key, child]) =>
    keys(child, prefix ? `${prefix}.${key}` : key),
  );
}

test("Arabic string files have exactly the English keys", () => {
  assert.deepEqual(keys(jdAdminAr).sort(), keys(jdAdminEn).sort());
  assert.deepEqual(keys(ar).sort(), keys(en).sort());
  assert.deepEqual(keys(documentAr).sort(), keys(documentEn).sort());
  assert.equal(ar.dir, "rtl");
  assert.equal(documentAr.dir, "rtl");
});

test("count wording", () => {
  assert.equal(
    jdAdminEn.send.body(1),
    "1 person will be notified and asked to approve their job description.",
  );
  assert.equal(jdAdminEn.send.confirm(3), "Send to 3 people");
  assert.match(jdAdminAr.send.confirm(1), /شخص واحد/);
});

test("Send ticked clears only what was sent", () => {
  const ticked = ["a", "b", "c", "d"];
  // The server lists what it sent: skipped ones stay ticked.
  assert.deepEqual(ticksAfterSend(ticked, ["a", "c"], []), ["b", "d"]);
  assert.deepEqual(ticksAfterSend(ticked, [], ["b"]), ticked);
  // Without the list: rows known to have nothing to send stay ticked.
  assert.deepEqual(ticksAfterSend(ticked, null, ["b"]), ["b"]);
  assert.deepEqual(ticksAfterSend(ticked, null, []), []);
});

test("only Edit/Preview on the same draft skips the unsaved-changes question", () => {
  const here = { pathname: "/people/job-descriptions/jd-1" };
  const go = (pathname: string, search: Record<string, unknown> = {}) => ({ pathname, search });
  assert.equal(staysOnDraft(here, go(here.pathname, { mode: "preview" }), "draft-1"), true);
  assert.equal(staysOnDraft(here, go(here.pathname, { v: "draft-1" }), "draft-1"), true);
  assert.equal(staysOnDraft(here, go(here.pathname, { v: "version-1" }), "draft-1"), false);
  assert.equal(staysOnDraft(here, go("/people/job-descriptions"), "draft-1"), false);
  assert.equal(staysOnDraft(here, go("/dashboard"), "draft-1"), false);
});

test("the detail subtitle names the team with a label", () => {
  assert.equal(jdAdminEn.detail.team("Team Alpha"), "Team: Team Alpha");
  assert.equal(jdAdminAr.detail.team("ألفا"), "الفريق: ألفا");
});
