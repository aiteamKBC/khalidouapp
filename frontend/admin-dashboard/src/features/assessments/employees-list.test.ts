// Spec 020 part 4: the Employees list model (URL state, API params, filter
// keys, export scope, cells, the Overview link) and its string files.
// node --experimental-strip-types --test src/features/assessments/employees-list.test.ts
import assert from "node:assert/strict";
import test from "node:test";
import { employeesAr } from "./i18n/admin-employees-ar.ts";
import { employeesEn } from "./i18n/admin-employees-en.ts";
import {
  activeEmployeeFilters,
  employeeFilterKey,
  employeeFirstDirection,
  employeeSort,
  employeesExportFilters,
  employeesParams,
  examsDone,
  exportableEmployeeFilters,
  neverAssessed,
  notAssessedSearch,
  parseEmployeesSearch,
  resetEmployeeFilters,
  withEmployeeFilters,
  withEmployeeSort,
} from "./model/employees-list.ts";
import { buildScope, exportFilters, filtersLabel } from "./model/exports.ts";

const TEAM = "6f1c2b9e-1d2a-4b4c-9a51-0c7e2f3a4b5c";
const TEST = "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";
const PERSON = "11111111-2222-4333-8444-555555555555";

test("URL keeps every well-formed param", () => {
  assert.deepEqual(
    parseEmployeesSearch({
      q: "  Sara   Ali ",
      team: TEAM.toUpperCase(),
      test: TEST,
      status: "never",
      from: "2026-11-01",
      to: "2026-11-30",
      sort: "average",
      dir: "asc",
      page: "3",
      person: PERSON,
    }),
    {
      q: "Sara Ali",
      team: TEAM,
      test: TEST,
      status: "never",
      from: "2026-11-01",
      to: "2026-11-30",
      sort: "average",
      dir: "asc",
      page: 3,
      person: PERSON,
    },
  );
});

test("URL drops invalid values and defaults", () => {
  assert.deepEqual(
    parseEmployeesSearch({
      q: "   ",
      team: "not-a-uuid",
      status: "lost",
      from: "2026-02-30",
      to: "2026-11-30",
      sort: "name",
      dir: "sideways",
      page: "1",
      person: 7,
    }),
    { to: "2026-11-30" },
  );
  // A range longer than 366 days or backwards drops both ends.
  assert.deepEqual(parseEmployeesSearch({ from: "2026-12-01", to: "2026-11-01" }), {});
  assert.deepEqual(parseEmployeesSearch({ sort: "salary" }), {});
});

test("sorting: natural first directions, defaults left out of the URL", () => {
  assert.deepEqual(employeeSort({}), { sort: "name", dir: "asc" });
  assert.deepEqual(employeeSort({ sort: "done" }), { sort: "done", dir: "desc" });
  assert.equal(employeeFirstDirection("team"), "asc");
  assert.equal(employeeFirstDirection("last_exam"), "desc");
  assert.deepEqual(withEmployeeSort({ page: 4, q: "a" }, { sort: "average", dir: "desc" }), {
    q: "a",
    sort: "average",
  });
  assert.deepEqual(withEmployeeSort({ sort: "average" }, { sort: "name", dir: "desc" }), {
    dir: "desc",
  });
});

test("API params mirror the URL", () => {
  assert.deepEqual(employeesParams({}), {
    sort: "name",
    direction: "asc",
    page: 1,
    page_size: 25,
  });
  assert.deepEqual(
    employeesParams({
      q: "sam",
      team: TEAM,
      test: TEST,
      status: "waiting",
      from: "2026-11-01",
      to: "2026-11-30",
      sort: "last_exam",
      page: 2,
      person: PERSON,
    }),
    {
      search: "sam",
      team_id: TEAM,
      status: "waiting",
      instrument_id: TEST,
      date_from: "2026-11-01",
      date_to: "2026-11-30",
      sort: "last_exam",
      direction: "desc",
      page: 2,
      page_size: 25,
    },
  );
});

test("filter keys: active filters, tick reset key, changes go back to page 1", () => {
  const search = { q: "x", team: TEAM, status: "never" as const, page: 3, sort: "team" as const };
  assert.deepEqual(activeEmployeeFilters(search), ["q", "team", "status"]);
  // The name search keeps ticks; other filters clear them; the page and person never do.
  assert.equal(employeeFilterKey(search), employeeFilterKey({ ...search, q: "other", page: 1 }));
  assert.equal(employeeFilterKey(search), employeeFilterKey({ ...search, person: PERSON }));
  assert.notEqual(employeeFilterKey(search), employeeFilterKey({ ...search, status: "waiting" }));
  assert.deepEqual(withEmployeeFilters(search, { status: undefined }), {
    q: "x",
    team: TEAM,
    sort: "team",
  });
  assert.deepEqual(resetEmployeeFilters({ ...search, dir: "desc", person: PERSON }), {
    sort: "team",
    dir: "desc",
  });
});

test("export: the page's filters, source employees, ticked people", () => {
  const page = employeesExportFilters({
    q: "sam",
    team: TEAM,
    test: TEST,
    status: "never",
    from: "2026-11-01",
    to: "2026-11-30",
  });
  assert.deepEqual(exportFilters(page, "employees"), {
    team_id: TEAM,
    instrument_id: TEST,
    date_from: "2026-11-01",
    date_to: "2026-11-30",
    person_type: "employee",
    outcome: null,
    search: "sam",
    status: "never",
  });
  const everyone = buildScope({
    source: "employees",
    choice: "filters",
    ticked: [],
    filters: page,
  });
  assert.equal(everyone.people, null);
  assert.equal(everyone.source, "employees");
  const ticked = buildScope({
    source: "employees",
    choice: "ticked",
    ticked: [PERSON, PERSON],
    filters: page,
  });
  assert.deepEqual(ticked.people, [PERSON]);
  // Other sources never send a status.
  assert.equal("status" in exportFilters({ status: "never" }, "results"), false);
  assert.equal(filtersLabel("employees"), "Everyone the list shows");
});

test("spec 022: exam device filter in the URL, the API params and the filter keys", () => {
  assert.deepEqual(parseEmployeesSearch({ exam: "unchosen" }), { exam: "unchosen" });
  assert.deepEqual(parseEmployeesSearch({ exam: "chosen" }), {});
  assert.deepEqual(employeesParams({ exam: "unchosen", page: 2 }), {
    exam_device: "unchosen",
    sort: "name",
    direction: "asc",
    page: 2,
    page_size: 25,
  });
  const search = { exam: "unchosen" as const, team: TEAM, page: 3 };
  assert.deepEqual(activeEmployeeFilters(search), ["team", "exam"]);
  // Turning it on or off clears ticks and goes back to page 1; Reset removes it.
  assert.notEqual(employeeFilterKey(search), employeeFilterKey({ team: TEAM }));
  assert.deepEqual(withEmployeeFilters(search, { exam: undefined }), { team: TEAM });
  assert.deepEqual(resetEmployeeFilters(search), {});
  // The export applies it too, so "everyone the list shows" stays true.
  assert.deepEqual(exportableEmployeeFilters(search), ["team", "exam"]);
  assert.equal(exportFilters(employeesExportFilters(search), "employees").exam_device, "unchosen");
  // Other sources never send it.
  assert.equal("exam_device" in exportFilters({ examDevice: "unchosen" }, "results"), false);
});

test("spec 022: 'several devices, none chosen' strings", () => {
  assert.equal(employeesEn.row.unchosen(3), "Several devices, none chosen (3)");
  assert.equal(employeesAr.row.unchosen(3), "عدة أجهزة، لم يُحدَّد جهاز الاختبار (3)");
  assert.equal(employeesEn.filters.unchosen, "Several devices, none chosen");
  assert.equal(employeesEn.filterWords.exam, "several devices, none chosen");
});

test("cells: dashes for never assessed, 'N of M' otherwise", () => {
  assert.equal(examsDone({ exams_done: 0, exams_total: 0 }), null);
  assert.deepEqual(examsDone({ exams_done: 0, exams_total: 2 }), { done: 0, total: 2 });
  assert.deepEqual(examsDone({ exams_done: 3, exams_total: 5 }), { done: 3, total: 5 });
  assert.equal(neverAssessed({ exams_done: 0 }), true);
  assert.equal(employeesEn.row.doneOf(3, 5), "3 of 5");
  assert.equal(employeesAr.row.doneOf(3, 5), "3 من 5");
});

test("Overview link: never assessed, same team and period", () => {
  assert.deepEqual(notAssessedSearch({ from: "2026-11-16", to: "2026-12-15", team: TEAM }), {
    status: "never",
    team: TEAM,
    from: "2026-11-16",
    to: "2026-12-15",
  });
  assert.deepEqual(notAssessedSearch({ from: "2026-11-16", to: "2026-12-15" }), {
    status: "never",
    from: "2026-11-16",
    to: "2026-12-15",
  });
  assert.equal(employeesEn.overviewLine(12, 40), "Employees assessed: 12 of 40");
});

test("Arabic strings have every English key", () => {
  const keys = (value: object, prefix = ""): string[] =>
    Object.entries(value).flatMap(([key, entry]) =>
      entry && typeof entry === "object" ? keys(entry, `${prefix}${key}.`) : [`${prefix}${key}`],
    );
  assert.deepEqual(keys(employeesAr).sort(), keys(employeesEn).sort());
  assert.equal(employeesAr.lang, "ar");
});
