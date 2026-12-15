// Spec 019 part C: Results and Candidates list helpers (URL state, API params,
// export scope, sorting) and their string files.
// node --experimental-strip-types --test src/features/assessments/results-list.test.ts
import assert from "node:assert/strict";
import test from "node:test";
import { candidatesAr } from "./i18n/admin-candidates-ar.ts";
import { candidatesEn } from "./i18n/admin-candidates-en.ts";
import { resultsAr } from "./i18n/admin-results-ar.ts";
import { resultsEn } from "./i18n/admin-results-en.ts";
import { tableAr } from "./i18n/admin-table-ar.ts";
import { tableEn } from "./i18n/admin-table-en.ts";
import {
  activeCandidateFilters,
  candidatesExportFilters,
  candidatesExportIgnores,
  candidatesParams,
  candidateFilterKey,
  candidateFirstDirection,
  parseCandidatesSearch,
  resetCandidateFilters,
  withCandidateFilters,
  withCandidateSort,
} from "./model/candidates-list.ts";
import { buildScope } from "./model/exports.ts";
import {
  ariaSort,
  clampRange,
  cleanSearch,
  formatDayNumeric,
  formatDayTime,
  nextSort,
  parseRange,
  scoreBar,
} from "./model/list-search.ts";
import {
  activeResultFilters,
  exportSkipsState,
  parseResultsSearch,
  resetResultFilters,
  resultFilterKey,
  resultFirstDirection,
  resultSort,
  resultsExportFilters,
  resultsParams,
  withResultFilters,
  withResultSort,
} from "./model/results-list.ts";

const TEAM = "6f1c2b9e-1d2a-4b4c-9a51-0c7e2f3a4b5c";
const TEST = "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";
const PERSON = "11111111-2222-4333-8444-555555555555";
const HR = { canSeeCandidates: true };
const LEADER = { canSeeCandidates: false };

// ---- URL parsing -------------------------------------------------------------------

test("results URL keeps every contract param when well formed", () => {
  assert.deepEqual(
    parseResultsSearch({
      q: "  Sara   Ali ",
      team: TEAM.toUpperCase(),
      test: TEST,
      type: "candidate",
      outcome: "not_yet",
      state: "held_for_review",
      from: "2026-11-01",
      to: "2026-11-30",
      sort: "score",
      dir: "asc",
      page: "3",
      person: PERSON,
    }),
    {
      q: "Sara Ali",
      team: TEAM,
      test: TEST,
      type: "candidate",
      outcome: "not_yet",
      state: "held_for_review",
      from: "2026-11-01",
      to: "2026-11-30",
      sort: "score",
      dir: "asc",
      page: 3,
      person: PERSON,
    },
  );
});

test("results URL drops invalid values and leaves defaults out", () => {
  assert.deepEqual(
    parseResultsSearch({
      q: "   ",
      team: "sales",
      test: 42,
      type: "robot",
      outcome: "fail",
      state: "submitted",
      from: "2026-02-30",
      to: "15/12/2026",
      sort: "submitted_at",
      dir: "desc",
      page: "0",
      person: "not-a-uuid",
      extra: "x",
    }),
    {},
  );
  // Reversed or over-long ranges drop both ends; one end alone is fine.
  assert.deepEqual(parseResultsSearch({ from: "2026-12-10", to: "2026-12-01" }), {});
  assert.deepEqual(parseResultsSearch({ from: "2025-01-01", to: "2026-12-01" }), {});
  assert.deepEqual(parseResultsSearch({ from: "2026-12-01" }), { from: "2026-12-01" });
  assert.deepEqual(parseResultsSearch({ page: 1.5 }), {});
  assert.equal(parseResultsSearch({ q: "x".repeat(300) }).q?.length, 120);
});

test("legacy results params: ?view=grid / ?tab=grid kept for the redirect, search read as q", () => {
  assert.deepEqual(parseResultsSearch({ view: "grid" }), { view: "grid" });
  assert.deepEqual(parseResultsSearch({ tab: "grid" }), { view: "grid" });
  assert.deepEqual(parseResultsSearch({ view: "list" }), {});
  assert.deepEqual(parseResultsSearch({ search: "Omar" }), { q: "Omar" });
  assert.deepEqual(parseResultsSearch({ q: "Sara", search: "Omar" }), { q: "Sara" });
});

test("Overview tile links parse into the same filters", () => {
  // tileLink("pass_rate", …) and NEEDS_LINKS.held_results in model/overview.ts.
  assert.deepEqual(
    parseResultsSearch({
      from: "2026-11-16",
      to: "2026-12-15",
      team: TEAM,
      type: "employee",
      outcome: "pass",
    }),
    { from: "2026-11-16", to: "2026-12-15", team: TEAM, type: "employee", outcome: "pass" },
  );
  assert.deepEqual(parseResultsSearch({ state: "held_for_review" }), { state: "held_for_review" });
});

// ---- filters -> API params ------------------------------------------------------------

test("filters map to the results API params, defaults included", () => {
  assert.deepEqual(resultsParams({}, HR), {
    sort: "submitted_at",
    direction: "desc",
    page: 1,
    page_size: 25,
  });
  assert.deepEqual(
    resultsParams(
      {
        q: "Sara",
        team: TEAM,
        test: TEST,
        type: "candidate",
        outcome: "pass",
        state: "released",
        from: "2026-11-01",
        to: "2026-11-30",
        sort: "name",
        dir: "asc",
        page: 2,
        person: PERSON,
      },
      HR,
    ),
    {
      search: "Sara",
      team_id: TEAM,
      instrument_id: TEST,
      person_type: "candidate",
      outcome: "pass",
      state: "released",
      date_from: "2026-11-01",
      date_to: "2026-11-30",
      sort: "name",
      direction: "asc",
      page: 2,
      page_size: 25,
    },
  );
});

test("leaders never ask for candidates", () => {
  assert.equal(resultsParams({ type: "candidate" }, LEADER).person_type, undefined);
  assert.equal(resultsParams({ type: "employee" }, LEADER).person_type, "employee");
  assert.deepEqual(activeResultFilters({ type: "candidate", q: "a" }, LEADER), ["q"]);
  assert.deepEqual(activeResultFilters({ type: "candidate", q: "a" }, HR), ["q", "type"]);
});

test("changing a filter goes back to page 1 and keeps sort and the open person", () => {
  const next = withResultFilters(
    { page: 4, sort: "score", person: PERSON, team: TEAM },
    { team: undefined, outcome: "pass" },
  );
  assert.deepEqual(next, { sort: "score", person: PERSON, outcome: "pass" });
  assert.deepEqual(
    resetResultFilters({ q: "a", team: TEAM, sort: "name", dir: "asc", page: 3, person: PERSON }),
    { sort: "name", dir: "asc" },
  );
});

// ---- filters -> export scope ------------------------------------------------------------

test("the export gets the page's filters, search included", () => {
  const search = {
    q: "Sara",
    team: TEAM,
    test: TEST,
    type: "employee" as const,
    outcome: "not_yet" as const,
    state: "released" as const,
    from: "2026-11-01",
    to: "2026-11-30",
    page: 3,
  };
  assert.deepEqual(resultsExportFilters(search, HR), {
    teamId: TEAM,
    instrumentId: TEST,
    dateFrom: "2026-11-01",
    dateTo: "2026-11-30",
    personType: "employee",
    outcome: "not_yet",
    search: "Sara",
  });
  const scope = buildScope({
    source: "results",
    choice: "filters",
    ticked: [],
    filters: resultsExportFilters(search, HR),
  });
  assert.deepEqual(scope, {
    source: "results",
    people: null,
    filters: {
      team_id: TEAM,
      instrument_id: TEST,
      date_from: "2026-11-01",
      date_to: "2026-11-30",
      person_type: "employee",
      outcome: "not_yet",
      search: "Sara",
    },
  });
});

test("ticked rows go to the export with the same filters", () => {
  const scope = buildScope({
    source: "results",
    choice: "ticked",
    ticked: [PERSON, PERSON, TEAM],
    filters: resultsExportFilters({ q: "Sara", outcome: "pass" }, HR),
  });
  assert.deepEqual(scope.people, [PERSON, TEAM]);
  assert.equal(scope.filters.search, "Sara");
  assert.equal(scope.filters.outcome, "pass");
});

test("no search means no search key in the export (018 requests stay as they were)", () => {
  const scope = buildScope({ source: "results", choice: "filters", ticked: [], filters: {} });
  assert.equal("search" in scope.filters, false);
  assert.equal(
    buildScope({ source: "results", choice: "filters", ticked: [], filters: { search: "   " } })
      .filters.search,
    undefined,
  );
});

test("state is not an export filter; the dialog says so for unreleased states", () => {
  assert.equal("state" in resultsExportFilters({ state: "awaiting_marking" }, HR), false);
  assert.equal(exportSkipsState({ state: "awaiting_marking" }), true);
  assert.equal(exportSkipsState({ state: "held_for_review" }), true);
  assert.equal(exportSkipsState({ state: "released" }), false);
  assert.equal(exportSkipsState({}), false);
  // A leader's candidate filter never reaches the export either.
  assert.equal(resultsExportFilters({ type: "candidate" }, LEADER).personType, undefined);
});

// ---- sorting -------------------------------------------------------------------------

test("sort toggling: new column starts in its natural direction, same column flips", () => {
  const start = resultSort({});
  assert.deepEqual(start, { sort: "submitted_at", dir: "desc" });
  const byName = nextSort(start, "name", resultFirstDirection);
  assert.deepEqual(byName, { sort: "name", dir: "asc" });
  assert.deepEqual(nextSort(byName, "name", resultFirstDirection), { sort: "name", dir: "desc" });
  assert.deepEqual(nextSort(byName, "score", resultFirstDirection), { sort: "score", dir: "desc" });
  assert.deepEqual(nextSort(start, "submitted_at", resultFirstDirection), {
    sort: "submitted_at",
    dir: "asc",
  });
});

test("sort is written to the URL without defaults and resets the page", () => {
  assert.deepEqual(withResultSort({ page: 3, q: "a" }, { sort: "name", dir: "asc" }), {
    q: "a",
    sort: "name",
    dir: "asc",
  });
  assert.deepEqual(
    withResultSort({ sort: "name", dir: "asc" }, { sort: "submitted_at", dir: "desc" }),
    {},
  );
  assert.equal(ariaSort({ sort: "name", dir: "asc" }, "name"), "ascending");
  assert.equal(ariaSort({ sort: "name", dir: "desc" }, "name"), "descending");
  assert.equal(ariaSort({ sort: "name", dir: "desc" }, "score"), "none");
});

// ---- shared helpers ------------------------------------------------------------------------

test("dates, ranges and search cleaning", () => {
  assert.equal(formatDayNumeric("2026-12-15"), "15/12/2026");
  assert.equal(formatDayNumeric(null), "—");
  assert.equal(formatDayNumeric("nonsense"), "—");
  assert.deepEqual(parseRange("2026-12-01", undefined), { from: "2026-12-01" });
  assert.deepEqual(clampRange("2026-12-10", "2026-12-01", "from"), {
    from: "2026-12-10",
    to: "2026-12-10",
  });
  assert.deepEqual(clampRange("2026-12-10", "2026-12-01", "to"), {
    from: "2026-12-01",
    to: "2026-12-01",
  });
  assert.deepEqual(clampRange("2024-01-01", "2026-12-01", "to"), {
    from: "2025-12-01",
    to: "2026-12-01",
  });
  assert.deepEqual(clampRange(undefined, "2026-12-01", "to"), { to: "2026-12-01" });
  assert.equal(cleanSearch(" a  b "), "a b");
  assert.equal(cleanSearch(7), undefined);
});

// ---- candidates -------------------------------------------------------------------------

test("candidates URL: valid values kept, invalid dropped, defaults left out", () => {
  assert.deepEqual(
    parseCandidatesSearch({
      q: " Lina ",
      status: "hired",
      team: TEAM,
      from: "2026-10-01",
      to: "2026-10-31",
      sort: "interview_date",
      dir: "asc",
      page: 2,
    }),
    {
      q: "Lina",
      status: "hired",
      team: TEAM,
      from: "2026-10-01",
      to: "2026-10-31",
      sort: "interview_date",
      dir: "asc",
      page: 2,
    },
  );
  assert.deepEqual(
    parseCandidatesSearch({
      status: "open",
      sort: "created_at",
      dir: "desc",
      team: "x",
      from: "2026-13-01",
      page: -1,
    }),
    {},
  );
  assert.deepEqual(parseCandidatesSearch({ status: "fired", sort: "score" }), {});
});

test("candidates filters map to the API params", () => {
  assert.deepEqual(candidatesParams({}), {
    status: "open",
    sort: "created_at",
    direction: "desc",
    page: 1,
  });
  assert.deepEqual(
    candidatesParams({
      q: "Lina",
      status: "all",
      team: TEAM,
      from: "2026-10-01",
      to: "2026-10-31",
      sort: "expires_at",
      dir: "asc",
      page: 4,
    }),
    {
      status: "all",
      search: "Lina",
      team_id: TEAM,
      date_from: "2026-10-01",
      date_to: "2026-10-31",
      sort: "expires_at",
      direction: "asc",
      page: 4,
    },
  );
});

test("candidates filters, sort and export scope", () => {
  assert.deepEqual(withCandidateFilters({ page: 3, status: "hired" }, { status: "open" }), {});
  assert.deepEqual(withCandidateFilters({ page: 3 }, { team: TEAM }), { team: TEAM });
  assert.deepEqual(resetCandidateFilters({ q: "a", team: TEAM, sort: "name", page: 2 }), {
    sort: "name",
  });
  assert.deepEqual(activeCandidateFilters({ q: "a", status: "all", sort: "name" }), [
    "q",
    "status",
  ]);
  assert.equal(candidateFirstDirection("name"), "asc");
  assert.equal(candidateFirstDirection("interview_date"), "desc");
  assert.deepEqual(withCandidateSort({ page: 2 }, { sort: "name", dir: "asc" }), {
    sort: "name",
    dir: "asc",
  });
  // The export takes the applied team only and says the rest narrows the list.
  assert.deepEqual(candidatesExportFilters({ team: TEAM, q: "a", from: "2026-10-01" }), {
    teamId: TEAM,
  });
  const scope = buildScope({
    source: "candidates",
    choice: "ticked",
    ticked: [PERSON],
    filters: candidatesExportFilters({ team: TEAM }),
  });
  assert.deepEqual(scope.people, [PERSON]);
  assert.equal(scope.filters.team_id, TEAM);
  assert.equal(scope.filters.person_type, "candidate");
  assert.equal(candidatesExportIgnores({}), true); // the default "open" status
  assert.equal(candidatesExportIgnores({ status: "all" }), false);
  assert.equal(candidatesExportIgnores({ status: "all", team: TEAM }), false);
  assert.equal(candidatesExportIgnores({ status: "all", q: "a" }), true);
});

test("ticks are cleared on a filter change, not on search, page, sort or the open person", () => {
  const base = { q: "Sara", team: TEAM };
  const key = resultFilterKey(base);
  assert.equal(
    resultFilterKey({ ...base, page: 3, sort: "name", dir: "asc", person: PERSON }),
    key,
  );
  assert.notEqual(resultFilterKey({ ...base, outcome: "pass" }), key);
  // Searching keeps ticks: HR picks people one by one by name.
  assert.equal(resultFilterKey({ q: "Sar", team: TEAM }), key);
  assert.equal(
    candidateFilterKey({ status: "all", q: "Omar" }),
    candidateFilterKey({ status: "all" }),
  );
  assert.equal(resultFilterKey({ state: "released" }) === resultFilterKey({}), false);
  const candidates = candidateFilterKey({ status: "all" });
  assert.equal(candidateFilterKey({ status: "all", page: 2, sort: "name" }), candidates);
  assert.notEqual(candidateFilterKey({ status: "hired" }), candidates);
  assert.notEqual(candidateFilterKey({ status: "all", from: "2026-10-01" }), candidates);
});

test("recent exports dates read day/month/year with a 24-hour time", () => {
  const local = new Date(2026, 11, 16, 22, 30).toISOString();
  assert.equal(formatDayTime(local), "16/12/2026 22:30");
  assert.equal(formatDayTime(new Date(2026, 0, 5, 9, 4).toISOString()), "05/01/2026 09:04");
  assert.equal(formatDayTime(null), "—");
  assert.equal(formatDayTime("nope"), "—");
});

test("score bar: fill to the score on 0–10, tick at the pass mark, tone by pass mark", () => {
  assert.deepEqual(scoreBar(7.5, 6), { fill: 75, tick: 60, tone: "pass" });
  assert.deepEqual(scoreBar(6, 6), { fill: 60, tick: 60, tone: "pass" });
  assert.deepEqual(scoreBar(4, 8), { fill: 40, tick: 80, tone: "bad" });
  assert.deepEqual(scoreBar(5, null), { fill: 50, tick: null, tone: "plain" });
  assert.deepEqual(scoreBar(12, 6)?.fill, 100);
  assert.equal(scoreBar(null, 6), null);
});

// ---- strings ------------------------------------------------------------------------------

function keyPaths(value: unknown, prefix = ""): string[] {
  if (value === null || typeof value !== "object") return [prefix];
  return Object.entries(value as Record<string, unknown>)
    .flatMap(([key, child]) => keyPaths(child, prefix ? `${prefix}.${key}` : key))
    .sort();
}

const pick = (root: unknown, path: string) =>
  path.split(".").reduce<unknown>((node, key) => (node as Record<string, unknown>)[key], root);

for (const [name, english, arabic] of [
  ["results", resultsEn, resultsAr],
  ["candidates", candidatesEn, candidatesAr],
  ["table", tableEn, tableAr],
] as const) {
  test(`${name}: Arabic strings have exactly the English keys`, () => {
    assert.deepEqual(keyPaths(arabic), keyPaths(english));
    for (const path of keyPaths(english)) {
      assert.equal(typeof pick(arabic, path), typeof pick(english, path), path);
      const value = pick(arabic, path);
      if (typeof value === "string" && path !== "lang")
        assert.ok(value.trim(), `${path} is empty in Arabic`);
      if (typeof value === "function") {
        // Same arity, and no Arabic-Indic digits slip in.
        const fn = value as (...args: unknown[]) => unknown;
        assert.equal(
          fn.length,
          (pick(english, path) as (...args: unknown[]) => unknown).length,
          path,
        );
        const out = String(fn(12, 3, 40));
        assert.doesNotMatch(out, /[٠-٩]/, `${path} uses Arabic-Indic digits`);
      }
    }
    assert.equal(arabic.lang, "ar");
    assert.equal(english.lang, "en");
  });
}
