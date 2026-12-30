// Spec 019 part A: two-level navigation. Item visibility must be exactly
// today's sectionVisible; groups, redirects and translations follow from it.
import assert from "node:assert/strict";
import test from "node:test";
import type { AssessmentAccess } from "./model/contracts";
import { ADMIN_SECTIONS, sectionVisible } from "./model/admin-access.ts";
import {
  ADMIN_GROUPS,
  TEAM_GRID_PATH,
  badgeCount,
  firstVisibleItem,
  groupFor,
  groupForPath,
  groupRedirectTarget,
  itemForPath,
  legacyResultsRedirect,
  visibleGroups,
  visibleItems,
} from "./model/admin-nav.ts";
import { adminAr } from "./i18n/admin-ar.ts";
import { adminEn } from "./i18n/admin-en.ts";
import {
  adminAreaProps,
  adminStrings,
  parseAdminLanguage,
  pickAdminStrings,
} from "./i18n/admin.ts";

const HR: AssessmentAccess = {
  enabled: true,
  candidates_enabled: true,
  is_hr: true,
  is_leader: false,
  leader_team_ids: [],
  capabilities: [
    "assessments.requests.hr_decide",
    "assessments.exams.assign",
    "assessments.codes.reveal",
    "assessments.bank.create",
    "assessments.bank.copy",
    "assessments.bank.edit_any",
    "assessments.results.all",
    "assessments.marking",
    "assessments.schedule.manage",
    "assessments.survey.insights",
    "assessments.criteria.all",
    "assessments.plans.all",
  ],
};
const HR_NO_CANDIDATES: AssessmentAccess = { ...HR, candidates_enabled: false };
const LEADER: AssessmentAccess = {
  enabled: true,
  is_hr: false,
  is_leader: true,
  leader_team_ids: ["team-a"],
  capabilities: [
    "assessments.requests.leader_decide",
    "assessments.bank.create",
    "assessments.bank.copy",
    "assessments.results.team",
    "assessments.criteria.team",
    "assessments.plans.team",
  ],
};
// A leader with no capability at all: he still marks tests naming him as marker.
const LEADER_MARKING_ONLY: AssessmentAccess = { ...LEADER, capabilities: [] };
// HR who may reveal codes but not decide requests.
const HR_CODES_ONLY: AssessmentAccess = {
  ...HR,
  candidates_enabled: false,
  capabilities: ["assessments.codes.reveal"],
};
const NOBODY: AssessmentAccess = { ...LEADER, is_leader: false };
const OFF: AssessmentAccess = { ...HR, enabled: false };

const FIXTURES = { HR, HR_NO_CANDIDATES, LEADER, LEADER_MARKING_ONLY, HR_CODES_ONLY, NOBODY, OFF };

const groupKeys = (access: AssessmentAccess) => visibleGroups(access).map((group) => group.key);
const itemKeys = (access: AssessmentAccess, key: Parameters<typeof groupFor>[0]) =>
  visibleItems(access, groupFor(key)).map((item) => item.key);

test("groups per role", () => {
  // Spec 020: Employees sits between Results and Candidates, for Results' readers.
  assert.deepEqual(groupKeys(HR), [
    "overview",
    "exams",
    "tests",
    "results",
    "employees",
    "candidates",
  ]);
  assert.deepEqual(groupKeys(HR_NO_CANDIDATES), [
    "overview",
    "exams",
    "tests",
    "results",
    "employees",
  ]);
  assert.deepEqual(groupKeys(LEADER), ["overview", "exams", "tests", "results", "employees"]);
  assert.deepEqual(groupKeys(LEADER_MARKING_ONLY), ["overview", "exams", "results"]);
  assert.deepEqual(groupKeys(NOBODY), []);
  assert.deepEqual(groupKeys(OFF), []);
});

test("second-level items per role", () => {
  assert.deepEqual(itemKeys(HR, "exams"), ["requests", "sessions", "assignments", "schedule"]);
  assert.deepEqual(itemKeys(HR, "tests"), ["bank", "import", "settings"]);
  assert.deepEqual(itemKeys(HR, "results"), [
    "results",
    "grid",
    "marking",
    "plans",
    "insights",
    "team_analysis",
    "logs",
  ]);
  assert.deepEqual(itemKeys(LEADER, "exams"), ["requests", "assignments", "schedule"]);
  assert.deepEqual(itemKeys(LEADER, "tests"), ["bank", "import"]);
  assert.deepEqual(itemKeys(LEADER, "results"), ["results", "grid", "marking", "plans"]);
  assert.deepEqual(itemKeys(LEADER_MARKING_ONLY, "exams"), ["assignments", "schedule"]);
  assert.deepEqual(itemKeys(LEADER_MARKING_ONLY, "results"), ["marking"]);
  assert.deepEqual(itemKeys(HR_NO_CANDIDATES, "candidates"), []);
});

test("every old section is in exactly one group, visible to the same roles as before", () => {
  const items = ADMIN_GROUPS.flatMap((group) => group.items);
  for (const section of ADMIN_SECTIONS) {
    const matches = items.filter((item) => item.key === section.key);
    assert.equal(matches.length, 1, `${section.key} appears once`);
    assert.equal(matches[0].path, section.path, `${section.key} keeps its URL`);
    const group = groupForPath(section.path);
    assert.ok(group, `${section.path} maps to a group`);
    assert.ok(group.items.includes(matches[0]), `${section.path} maps to its own group`);
    assert.equal(itemForPath(section.path)?.key, section.key);
    for (const [name, access] of Object.entries(FIXTURES)) {
      const shown = visibleItems(access, group).some((item) => item.key === section.key);
      assert.equal(shown, sectionVisible(access, section), `${section.key} for ${name}`);
    }
  }
});

test("team grid follows results visibility and has its own URL", () => {
  const results = ADMIN_SECTIONS.find((section) => section.key === "results")!;
  for (const [name, access] of Object.entries(FIXTURES)) {
    const grid = visibleItems(access, groupFor("results")).some((item) => item.key === "grid");
    assert.equal(grid, sectionVisible(access, results), name);
  }
  assert.equal(itemForPath(TEAM_GRID_PATH)?.key, "grid");
  assert.equal(itemForPath(`${TEAM_GRID_PATH}/`)?.key, "grid");
  assert.equal(itemForPath("/assessments/results")?.key, "results");
  assert.equal(itemForPath("/assessments/results/answers/a1")?.key, "results");
});

test("path to group, including nested pages and redirect-only URLs", () => {
  const cases: [string, string | undefined][] = [
    ["/assessments", "overview"],
    ["/assessments/", "overview"],
    ["/assessments/exams", "exams"],
    ["/assessments/tests", "tests"],
    ["/assessments/bank/i1", "tests"],
    ["/assessments/candidates/c1", "candidates"],
    ["/assessments/employees", "employees"],
    ["/assessments/results/grid", "results"],
    ["/assessments/results/answers/a1", "results"],
    ["/assessments/people/e1/report", "results"],
    ["/assessments/unknown", undefined],
    ["/dashboard", undefined],
  ];
  for (const [path, key] of cases) assert.equal(groupForPath(path)?.key, key, path);
});

test("group redirect targets per role", () => {
  assert.equal(groupRedirectTarget("exams", HR), "/assessments/requests");
  assert.equal(groupRedirectTarget("tests", HR), "/assessments/bank");
  assert.equal(groupRedirectTarget("exams", LEADER), "/assessments/requests");
  assert.equal(groupRedirectTarget("tests", LEADER), "/assessments/bank");
  assert.equal(groupRedirectTarget("exams", LEADER_MARKING_ONLY), "/assessments/assignments");
  assert.equal(groupRedirectTarget("tests", LEADER_MARKING_ONLY), "/assessments");
  assert.equal(groupRedirectTarget("exams", HR_CODES_ONLY), "/assessments/sessions");
  assert.equal(groupRedirectTarget("tests", HR_CODES_ONLY), "/assessments/settings");
  assert.equal(groupRedirectTarget("exams", OFF), "/assessments");
  assert.equal(firstVisibleItem(groupFor("results"), LEADER_MARKING_ONLY)?.key, "marking");
});

test("legacy results grid links redirect to the grid page", () => {
  assert.equal(legacyResultsRedirect({ view: "grid" }), TEAM_GRID_PATH);
  assert.equal(legacyResultsRedirect({ tab: "grid" }), TEAM_GRID_PATH);
  assert.equal(legacyResultsRedirect({ view: "list" }), null);
  assert.equal(legacyResultsRedirect({ tab: "list", from: "2026-11-01" }), null);
  assert.equal(legacyResultsRedirect({}), null);
});

test("badges show only a positive loaded count", () => {
  assert.equal(badgeCount(3), 3);
  assert.equal(badgeCount(0), null);
  assert.equal(badgeCount(undefined), null);
  assert.equal(badgeCount(null), null);
  assert.equal(adminEn.badgeWaiting(3), "3 waiting for you");
  assert.equal(adminEn.badgeToMark(4), "4 to mark");
  // Arabic keeps Latin digits.
  assert.match(adminAr.badgeWaiting(3), /^3 /);
  assert.match(adminAr.badgeToMark(4), /^4 /);
});

const ARABIC = /[؀-ۿ]/;

function walk(english: unknown, arabic: unknown, path: string) {
  assert.equal(typeof arabic, typeof english, `${path}: type differs`);
  if (typeof english === "function") {
    const translated = (arabic as (...a: unknown[]) => unknown)(3, 7);
    assert.equal(typeof translated, "string", `${path}()`);
    assert.match(translated as string, ARABIC, `${path}() is not Arabic`);
    return;
  }
  if (english && typeof english === "object") {
    assert.deepEqual(
      Object.keys(arabic as object).sort(),
      Object.keys(english).sort(),
      `${path}: keys differ`,
    );
    for (const key of Object.keys(english))
      walk(
        (english as Record<string, unknown>)[key],
        (arabic as Record<string, unknown>)[key],
        `${path}.${key}`,
      );
  }
}

test("Arabic nav strings have every English key", () => {
  walk(adminEn, adminAr, "admin");
  // Every group and item in the model has a label in both languages.
  for (const group of ADMIN_GROUPS) {
    assert.ok(adminEn.group[group.key] && adminAr.group[group.key], group.key);
    for (const item of group.items)
      assert.ok(adminEn.item[item.key] && adminAr.item[item.key], item.key);
  }
  assert.match(adminAr.group.results, ARABIC);
});

test("language choice and direction", () => {
  assert.equal(parseAdminLanguage("ar"), "ar");
  assert.equal(parseAdminLanguage("en"), "en");
  assert.equal(parseAdminLanguage(null), "en");
  assert.equal(parseAdminLanguage("fr"), "en");
  assert.deepEqual(adminAreaProps("ar"), { dir: "rtl", lang: "ar" });
  assert.deepEqual(adminAreaProps("en"), { dir: "ltr", lang: "en" });
  assert.equal(adminStrings("ar"), adminAr);
  assert.equal(adminStrings("en").dir, "ltr");
  assert.equal(pickAdminStrings("ar", { a: 1 }, { a: 2 }).a, 2);
});
