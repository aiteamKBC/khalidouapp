// Spec 024 phases 3 to 6: company insights, team analysis and own results.
// Expected values are worked out by hand.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import type { AssessmentAccess } from "./model/contracts";
import { sectionFor, sectionVisible } from "./model/admin-access.ts";
import { itemForPath } from "./model/admin-nav.ts";
import {
  COMPANY,
  NO_TEAM,
  actionReady,
  axisTicks,
  cellsOf,
  changeReach,
  chosenTest,
  comparePeriods,
  dimensionsOf,
  direction,
  hasAnswers,
  heatRows,
  monthName,
  monthsBetween,
  nameGroups,
  parseInsightsSearch,
  participationTable,
  position,
  readingPoll,
  score,
  shade,
  signed,
  spread,
  teamIdOf,
  toggleSlot,
  trendSeries,
  type Cell,
  type CompanyInsights,
} from "./model/questionnaire-insights.ts";
import {
  analysisBody,
  byMonth,
  canWriteAnalysis,
  drawable,
  initialLanguage,
  looseNotices,
  nothingYet,
  profileParts,
  titleIn,
  topicName,
  type AnalysisBody,
  type OwnResult,
  type OwnTrend,
  type OwnView,
} from "./model/own-results.ts";
import {
  mixGroups,
  parseTeamSearch,
  realTeams,
  widestSpread,
  type MixRow,
  type Side,
} from "./model/team-analysis.ts";
import { arabicCount } from "./model/arabic-count.ts";
import { insightsAr } from "./i18n/questionnaires-insights-ar.ts";
import { insightsEn } from "./i18n/questionnaires-insights-en.ts";
import { ownAr } from "./i18n/questionnaires-own-ar.ts";
import { ownEn } from "./i18n/questionnaires-own-en.ts";
import { teamAr } from "./i18n/questionnaires-team-ar.ts";
import { teamEn } from "./i18n/questionnaires-team-en.ts";

const cell = (over: Partial<Cell> = {}): Cell => ({
  mean: 6,
  count: 10,
  low: 2,
  middle: 5,
  high: 3,
  small: false,
  previous_mean: 5.5,
  change: 0.5,
  matched_count: 8,
  matched_change: 0.2,
  matched_available: true,
  ...over,
});
const dimension = (id: string, name: string) => ({
  key: `${id}:${name}`,
  instrument_id: id,
  code: id.toUpperCase(),
  name,
  scale_min: 1,
  scale_max: 10,
});
const DATA: CompanyInsights = {
  periods: [
    { period: "2027-01", frozen: false },
    { period: "2026-12", frozen: true },
  ],
  period: "2027-01",
  compare: "2026-12",
  frozen: false,
  as_of: null,
  variant: "all",
  flagged_count: 1,
  small_group_below: 3,
  tests: [
    { instrument_id: "js", code: "JS", title: "Job Satisfaction" },
    { instrument_id: "ti", code: "TI", title: "Turnover Intention" },
  ],
  dimensions: [dimension("js", "Pay"), dimension("ti", "Leaving"), dimension("js", "Work")],
  teams: [
    { key: "t1", name: "Sales" },
    { key: "t2", name: "Design" },
    { key: NO_TEAM, name: "" },
  ],
  company: { "js:Pay": cell(), "js:Work": cell({ mean: 7 }) },
  by_team: { t1: { "js:Pay": cell({ mean: 4, count: 1, small: true }) }, t2: {} },
  trend: [
    {
      period: "2026-12",
      company: { "js:Pay": { mean: 5.5, count: 9 } },
      teams: { t1: { "js:Pay": { mean: 5, count: 2 } } },
    },
    { period: "2027-01", company: { "js:Pay": { mean: 6, count: 10 } }, teams: {} },
  ],
  participation: [
    { period: "2026-12", rows: [{ team_key: "t1", name: "Sales", assigned: 3, submitted: 2 }] },
    {
      period: "2027-01",
      rows: [
        { team_key: "t2", name: "Design", assigned: 4, submitted: 4 },
        { team_key: "company", name: "", assigned: 8, submitted: 5 },
        { team_key: "t1", name: "Sales", assigned: 4, submitted: 1 },
      ],
    },
  ],
  movers: { rises: [], falls: [] },
};

test("figures: one decimal, a missing value is never 0", () => {
  assert.equal(score(6), "6.0");
  assert.equal(score(null), "–");
  assert.equal(score(undefined), "–");
  assert.equal(signed(null), "–");
  assert.equal(signed(0), "0.0");
  assert.match(signed(0.4), /\+0\.4/);
  assert.match(signed(-1.25), /−1\.[23]/);
  // One left-to-right piece, so Arabic text does not move the sign.
  assert.ok(signed(0.4).startsWith("\u2066") && signed(0.4).endsWith("\u2069"));
  assert.deepEqual([0.4, -0.4, 0, null].map(direction), ["up", "down", "same", "none"]);
});

test("months: names, comparison choices and skipped months", () => {
  assert.equal(monthName("2026-12", "en"), "December 2026");
  assert.equal(monthName("2026-12", "ar"), "ديسمبر 2026");
  assert.equal(monthName("bad", "en"), "bad");
  assert.deepEqual(comparePeriods(DATA, "2027-01"), ["2026-12"]);
  assert.deepEqual(comparePeriods(DATA, "2026-12"), []);
  assert.deepEqual(monthsBetween(["2027-02", "2026-11"]), [
    "2026-11",
    "2026-12",
    "2027-01",
    "2027-02",
  ]);
  assert.deepEqual(monthsBetween([]), []);
});

test("the address keeps only valid choices", () => {
  assert.deepEqual(
    parseInsightsSearch({ source: "x", period: "2026-13", compare: "none", variant: "clean" }),
    {
      source: undefined,
      period: undefined,
      compare: "none",
      variant: "clean",
      test: undefined,
      group: undefined,
    },
  );
  assert.equal(parseInsightsSearch({ source: "survey" }).source, "survey");
  const id = "0f0e0d0c-1111-4222-8333-444455556666";
  assert.equal(parseTeamSearch({ team: id, other: id }).other, undefined);
  assert.equal(parseTeamSearch({ team: "x" }).team, undefined);
});

test("one questionnaire's dimensions at a time, in its own order", () => {
  assert.deepEqual(
    dimensionsOf(DATA, "js").map((entry) => entry.name),
    ["Pay", "Work"],
  );
  assert.equal(chosenTest(DATA, "ti")?.code, "TI");
  assert.equal(chosenTest(DATA, "gone")?.code, "JS");
  assert.equal(chosenTest({ tests: [] }, undefined), null);
});

test("groups: the company, a team and people without a team", () => {
  assert.equal(teamIdOf("t1"), "t1");
  assert.equal(teamIdOf(COMPANY), null);
  assert.equal(teamIdOf(NO_TEAM), null);
  const named = nameGroups(DATA, { company: "All", noTeam: "None" });
  assert.deepEqual(
    named.teams.map((team) => team.name),
    ["Sales", "Design", "None"],
  );
  assert.equal(named.participation[1].rows[1].name, "All");
  assert.equal(cellsOf(DATA, "t1")["js:Pay"].mean, 4);
  assert.deepEqual(cellsOf(DATA, "missing"), {});
});

test("trend lines: company first, a missing month is a gap, a team keeps its colour", () => {
  const lines = trendSeries(DATA, "js:Pay", [null, "t1", null], "Company");
  assert.deepEqual(
    lines.map((line) => [line.key, line.slot]),
    [
      [COMPANY, null],
      ["t1", 1],
    ],
  );
  assert.deepEqual(
    lines[1].points.map((point) => point.mean),
    [5, null],
  );
  let slots = toggleSlot([], "a");
  slots = toggleSlot(slots, "b");
  slots = toggleSlot(slots, "c");
  assert.deepEqual(toggleSlot(slots, "d"), ["a", "b", "c"]); // full: nothing repainted
  slots = toggleSlot(slots, "a");
  assert.deepEqual(slots, [null, "b", "c"]);
  assert.deepEqual(toggleSlot(slots, "d"), ["d", "b", "c"]);
});

test("heat map: company row first, a team without answers left out, five shades", () => {
  const rows = heatRows(DATA, dimensionsOf(DATA, "js"), "Company");
  assert.deepEqual(
    rows.map((row) => row.name),
    ["Company", "Sales"],
  );
  assert.equal(rows[1].cells[0]?.small, true); // a team of one is shown, and labelled
  assert.equal(rows[1].cells[1], null);
  assert.deepEqual(
    [1, 2.7, 2.8, 5.5, 8.2, 10].map((value) => shade(value, 1, 10)),
    [1, 1, 2, 3, 5, 5],
  );
  assert.equal(shade(null, 1, 10), 0);
  assert.equal(shade(5, 1, 5), 5);
});

test("spread, scale and change chart", () => {
  assert.deepEqual(spread(cell()), { low: 0.2, middle: 0.5, high: 0.3, total: 10 });
  assert.equal(spread(cell({ low: 0, middle: 0, high: 0 })), null);
  assert.equal(spread(null), null);
  assert.equal(position(5.5, 1, 10), 0.5);
  assert.equal(position(12, 1, 10), 1);
  assert.equal(position(null, 1, 10), null);
  assert.equal(changeReach([cell(), null]), 1);
  assert.equal(changeReach([cell({ matched_change: -2.4 })]), 2.4);
  assert.deepEqual(axisTicks(1, 10), [1, 4, 7, 10]);
  assert.deepEqual(axisTicks(1, 5), [1, 2, 3, 4, 5]);
  assert.deepEqual(axisTicks(0, 40), [0, 20, 40]);
});

test("participation: counts per team and month, company first", () => {
  const table = participationTable(nameGroups(DATA, { company: "All", noTeam: "None" }));
  assert.deepEqual(
    table.rows.map((row) => row.name),
    ["All", "Design", "Sales"],
  );
  assert.equal(table.rows[1].cells[0], null);
  assert.deepEqual(
    table.rows[2].cells.map((entry) => [entry?.submitted, entry?.assigned]),
    [
      [2, 3],
      [1, 4],
    ],
  );
  assert.equal(hasAnswers(DATA), true);
  assert.equal(hasAnswers({ company: {} }), false);
});

test("an action needs an owner and a due date; a reading is polled only while written", () => {
  const draft = { title: "Talk", owner_name: "Head of sales", due_date: "2027-01-31" };
  assert.equal(actionReady(draft), true);
  assert.equal(actionReady({ ...draft, owner_name: " " }), false);
  assert.equal(actionReady({ ...draft, due_date: "" }), false);
  assert.equal(readingPoll("queued"), 8000);
  assert.equal(readingPoll("ready"), false);
  assert.equal(readingPoll("not_configured"), false);
});

// ---- team analysis ---------------------------------------------------------------

const mixRow = (name: string, min: number, max: number, group: MixRow["group"]): MixRow => ({
  key: `${group}:${name}`,
  group,
  name,
  scale_min: 1,
  scale_max: group === "interests" ? 5 : 10,
  mean: (min + max) / 2,
  count: 4,
  min,
  max,
  low: 1,
  middle: 2,
  high: 1,
});
const side = (key: string, mix: MixRow[], too_small = false): Side => ({
  key,
  name: key,
  people: 4,
  profiled: too_small ? 1 : 4,
  too_small,
  mix,
});

test("team mix: sides beside each other, a small team is never described", () => {
  const openness = mixRow("Openness", 2, 9, "personality");
  const social = mixRow("Social", 1, 4, "interests");
  const groups = mixGroups({
    team: side("t1", [openness, social]),
    other: side("t2", [mixRow("Openness", 4, 5, "personality")], true),
    company: side("company", [openness]),
  });
  assert.deepEqual(
    groups.map((entry) => entry.group),
    ["personality", "interests"],
  );
  assert.deepEqual(
    groups[0].traits[0].sides.map((entry) => entry.side),
    ["team", "company"],
  );
  // 7 of 9 points on a 1 to 10 scale; 3 of 4 on a 1 to 5 scale.
  assert.equal(widestSpread(side("t1", [social, openness]))?.name, "Openness");
  assert.equal(widestSpread(side("t1", [])), null);
});

// ---- own results -----------------------------------------------------------------

const BODY: AnalysisBody = {
  overview: "o",
  strengths: [],
  working_style: "",
  suits_him: [],
  growth_areas: [],
  next_steps: [],
  changes: "",
};
const result = (id: string, period: string): OwnResult => ({
  attempt_id: id,
  instrument_id: id,
  code: "X",
  title: "Test",
  title_ar: "اختبار",
  family: "person",
  group: "profile",
  submitted_at: `${period}-10T09:00:00Z`,
  period,
  topics: [],
});
const VIEW: OwnView = {
  schema: 1,
  language: "ar",
  period: "2027-01",
  results: [result("a", "2027-01"), result("b", "2026-12"), result("c", "2026-12")],
  trends: [],
  statistics: {
    completed_this_month: 1,
    due_this_month: 0,
    months_in_a_row: 2,
    highest: null,
    lowest: null,
    rise: null,
    fall: null,
  },
  profile: {
    personality: null,
    interests: {
      title: "RIASEC",
      title_ar: null,
      submitted_at: "2026-12-10T09:00:00Z",
      topics: [{ name: "Social", score: 21, scale_min: 5, scale_max: 25 }],
    },
    aspiration: null,
    orientation: null,
  },
  analysis: { state: "ready", generated_at: null, period: null, languages: ["en"], bodies: {} },
  notices: [],
  hidden: [],
};

test("own results: language, months and the profile's own scale", () => {
  assert.equal(initialLanguage(VIEW), "ar");
  assert.equal(initialLanguage({ language: "both" }), "en");
  assert.deepEqual(titleIn(VIEW.results[0], "ar"), { text: "اختبار", lang: "ar" });
  assert.deepEqual(titleIn({ title: "T", title_ar: " " }, "ar"), { text: "T", lang: "en" });
  assert.deepEqual(
    byMonth(VIEW.results).map((month) => [month.period, month.items.length]),
    [
      ["2027-01", 1],
      ["2026-12", 2],
    ],
  );
  const parts = profileParts(VIEW);
  assert.deepEqual(
    parts.map((entry) => entry.key),
    ["interests"],
  );
  const topic = parts[0].part.topics[0];
  assert.equal(position(topic.score, topic.scale_min, topic.scale_max), 0.8);
  assert.equal(nothingYet(VIEW), false);
  assert.equal(nothingYet({ ...VIEW, results: [] }), true);
});

test("a history that stopped still draws the months it has", () => {
  const trend: OwnTrend = {
    instrument_id: "js",
    title: "JS",
    title_ar: null,
    family: "company",
    group: null,
    stopped_after: "2026-12",
    topics: [
      {
        name: "Pay",
        scale_min: 1,
        scale_max: 10,
        change: 1,
        points: [
          { period: "2026-11", score: 5 },
          { period: "2026-12", score: 6 },
        ],
      },
    ],
  };
  assert.equal(drawable(trend), true);
  const one = { ...trend, topics: [{ ...trend.topics[0], points: [{ period: "x", score: 5 }] }] };
  assert.equal(drawable(one), false);
});

test("a stopped history without a trend still says so; topic names follow the language", () => {
  const notice = {
    code: "history_stopped",
    period: "2026-12",
    instrument_id: "js",
    title: "JS",
    title_ar: null,
  };
  assert.equal(looseNotices({ notices: [notice], trends: [] }).length, 1);
  const trends = [{ instrument_id: "js" }] as OwnView["trends"];
  assert.equal(looseNotices({ notices: [notice], trends }).length, 0);
  assert.equal(looseNotices({ notices: [{ ...notice, code: "other" }], trends: [] }).length, 0);
  assert.equal(topicName({ name: "Pay", name_ar: "الأجر" }, "ar"), "الأجر");
  assert.equal(topicName({ name: "Pay", name_ar: "" }, "ar"), "Pay");
  assert.equal(topicName({ name: "Pay", name_ar: "الأجر" }, "en"), "Pay");
});

test("analysis: the shown language first, and when a new one may be asked for", () => {
  const both = { ...VIEW.analysis, bodies: { en: BODY, ar: { ...BODY, overview: "ع" } } };
  assert.equal(analysisBody(both, "ar")?.body.overview, "ع");
  assert.equal(analysisBody(both, "ar")?.other, false);
  const english = analysisBody({ ...both, bodies: { en: BODY } }, "ar");
  assert.deepEqual([english?.lang, english?.other], ["en", true]);
  assert.equal(analysisBody(VIEW.analysis, "en"), null);
  const may = (state: OwnView["analysis"]["state"]) =>
    canWriteAnalysis({ ...VIEW, analysis: { ...VIEW.analysis, state } });
  assert.deepEqual(
    (["ready", "none", "error", "queued", "working", "not_configured"] as const).map(may),
    [true, true, true, false, false, false],
  );
});

// ---- who may see it ---------------------------------------------------------------

test("team analysis is hidden from leaders; the typed address belongs to its section", () => {
  const access = (over: Partial<AssessmentAccess>): AssessmentAccess => ({
    enabled: true,
    is_hr: false,
    is_leader: false,
    leader_team_ids: [],
    capabilities: [],
    ...over,
  });
  const section = sectionFor("team_analysis");
  assert.equal(sectionVisible(access({ is_hr: true }), section), true);
  assert.equal(
    sectionVisible(
      access({ is_leader: true, capabilities: ["assessments.results.team"] }),
      section,
    ),
    false,
  );
  assert.equal(itemForPath("/assessments/team-analysis")?.key, "team_analysis");
});

test("a leader's employee tab never mounts the questionnaire view", () => {
  const source = readFileSync(
    new URL("./components/admin/EmployeeAssessmentsTab.tsx", import.meta.url),
    "utf8",
  );
  const uses = source.split("<PersonQuestionnaires").length - 1;
  assert.equal(uses, 1);
  assert.match(source, /access\?\.is_hr \? \(\s*<Suspense[\s\S]{0,120}<PersonQuestionnaires/);
});

// ---- words ---------------------------------------------------------------------------

const ARABIC = /[\u0600-\u06ff]/;
const SKIP = new Set(["lang", "dir"]);
function walk(english: unknown, arabic: unknown, path: string) {
  assert.equal(typeof arabic, typeof english, `${path}: type differs`);
  if (typeof english === "function") {
    const args = [3, 5, 7];
    const out = (arabic as (...a: unknown[]) => unknown)(...args);
    assert.match(String(out), ARABIC, `${path}() is not Arabic`);
    const en = String((english as (...a: unknown[]) => unknown)(...args));
    assert.doesNotMatch(en, /—/, `${path}() has an em dash`);
  } else if (english && typeof english === "object") {
    assert.deepEqual(Object.keys(arabic as object), Object.keys(english), `${path}: keys differ`);
    for (const [key, value] of Object.entries(english))
      if (!SKIP.has(key)) walk(value, (arabic as Record<string, unknown>)[key], `${path}.${key}`);
  } else {
    assert.match(String(arabic), ARABIC, `${path} is not Arabic`);
    assert.doesNotMatch(String(english), /—|\b(he|his|him)\b/i, `${path}: wording`);
    assert.doesNotMatch(String(arabic), /—/, `${path}: em dash`);
  }
}
test("every string has an Arabic twin, no em dash, gender-neutral English", () => {
  walk(insightsEn, insightsAr, "insights");
  walk(teamEn, teamAr, "team");
  walk(ownEn, ownAr, "own");
  assert.deepEqual(
    [0, 1, 2, 3, 10, 11, 100, 103].map((n) => arabicCount(n, "a", "b", "few", "many", "other")),
    ["0 other", "a", "b", "3 few", "10 few", "11 many", "100 other", "103 few"],
  );
});

test("people without a team are not offered as a team to describe", () => {
  const teams = [
    { key: "t1", name: "Sales", people: 4 },
    { key: NO_TEAM, name: "", people: 3 },
  ];
  assert.deepEqual(
    realTeams({ teams }).map((team) => team.key),
    ["t1"],
  );
});
