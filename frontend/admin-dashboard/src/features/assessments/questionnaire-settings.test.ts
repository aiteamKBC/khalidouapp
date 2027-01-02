// Spec 024: HR questionnaire settings, and the English and Arabic strings of
// the schedule, assign and settings screens.
import assert from "node:assert/strict";
import test from "node:test";
import { assignAr } from "./i18n/questionnaires-assign-ar.ts";
import { assignEn } from "./i18n/questionnaires-assign-en.ts";
import { schedulesAr } from "./i18n/questionnaires-schedules-ar.ts";
import { schedulesEn } from "./i18n/questionnaires-schedules-en.ts";
import { settingsAr } from "./i18n/questionnaires-settings-ar.ts";
import { settingsEn } from "./i18n/questionnaires-settings-en.ts";
import {
  attentionLine,
  differingTopics,
  familyBody,
  familyChoice,
  newestFirst,
  parseSettingsTab,
  secondsPerQuestion,
  settingNames,
  singleTeamCount,
  sortPlacement,
  type PlacementRow,
} from "./model/questionnaire-settings.ts";

test("family: one choice on screen for the two stored values", () => {
  for (const [choice, family, group] of [
    ["none", null, null],
    ["company", "company", null],
    ["profile", "person", "profile"],
    ["checkin", "person", "checkin"],
  ] as const) {
    assert.equal(familyChoice({ family, family_group: group }), choice);
    assert.deepEqual(familyBody(choice, true, 4), {
      family,
      family_group: group,
      ai_excluded: true,
      expected_revision: 4,
    });
  }
});

test("report settings: sent only when edited, and only topics that differ", () => {
  assert.equal("report" in familyBody("company", false, 1), false);
  const report = { direction: "lower", line: 6, topics: {} } as const;
  assert.deepEqual(familyBody("company", false, 1, report).report, report);
  assert.deepEqual(differingTopics("lower", { Calm: "higher", Leaving: "lower" }), {
    Calm: "higher",
  });
});

test("the attention line: 2 to 9 with one decimal at most", () => {
  assert.equal(attentionLine(" 5.5 "), 5.5);
  assert.equal(attentionLine("2"), 2);
  assert.equal(attentionLine("9.0"), 9);
  for (const bad of ["", "1.9", "9.1", "10", "5.55", "-3", "5,5"])
    assert.equal(attentionLine(bad), null);
});

test("seconds per question: whole, 0 to 60", () => {
  assert.equal(secondsPerQuestion("2"), 2);
  assert.equal(secondsPerQuestion("0"), 0);
  assert.equal(secondsPerQuestion(" 60 "), 60);
  for (const bad of ["", "61", "2.5", "-1", "abc"]) assert.equal(secondsPerQuestion(bad), null);
});

test("AI status prints names of settings, never something that looks like a value", () => {
  assert.deepEqual(
    settingNames({ missing: ["OPENAI_API_KEY", "sk-not-a-name", "OPENAI_PLAN_MODEL=x"] }),
    ["OPENAI_API_KEY"],
  );
});

test("criteria history is newest first", () => {
  const version = (value: number) => ({
    version: value,
    author: null,
    created_at: null,
    is_default: false,
  });
  assert.deepEqual(
    newestFirst([version(1), version(3), version(2)]).map((row) => row.version),
    [3, 2, 1],
  );
});

test("placement: decisions first, and only single-team people are settled in one step", () => {
  const row = (name: string, teams: string[], issue: PlacementRow["issue"]): PlacementRow => ({
    employee_id: name,
    name,
    teams: teams.map((id) => ({ id, name: id })),
    primary_team_id: null,
    effective_team: null,
    issue,
  });
  const rows = [
    row("Omar", ["a"], "no_primary"),
    row("Aya", ["a"], "no_primary"),
    row("Zed", [], "no_team"),
    row("Lina", ["a", "b"], "several_teams"),
  ];
  assert.equal(singleTeamCount(rows), 2);
  assert.deepEqual(
    sortPlacement(rows).map((entry) => entry.name),
    ["Lina", "Zed", "Aya", "Omar"],
  );
});

test("the settings tab falls back to access", () => {
  assert.equal(parseSettingsTab("ai"), "ai");
  assert.equal(parseSettingsTab(undefined), "access");
});

const ARABIC = /[؀-ۿ]/;
const SAME = new Set(["dir", "lang"]);

function walk(english: unknown, arabic: unknown, path: string) {
  assert.equal(typeof arabic, typeof english, `${path}: type differs`);
  if (typeof english === "string") {
    assert.ok(!english.includes("—") && !(arabic as string).includes("—"), `${path}: em dash`);
    if (english && !SAME.has(path.split(".").pop()!))
      assert.match(arabic as string, ARABIC, `${path}: not Arabic`);
    assert.doesNotMatch(english, /\b(he|his|him|she|her)\b/i, `${path}: gendered`);
  } else if (typeof english === "object" && english !== null) {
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

test("both languages have every string, without em dashes or gendered words", () => {
  walk(
    assignEn,
    { ...assignAr, windowFields: { ...assignAr.windowFields, problems: {} } },
    "assign",
  );
  walk(schedulesEn, schedulesAr, "schedules");
  walk(settingsEn, settingsAr, "settings");
});

test("counts read naturally in both languages", () => {
  assert.equal(assignEn.people(1), "1 person");
  assert.equal(assignEn.people(43), "43 people");
  assert.equal(assignAr.people(2), "شخصين");
  assert.equal(assignAr.people(3), "3 أشخاص");
  assert.equal(assignAr.people(43), "43 شخصًا");
  assert.equal(assignAr.people(100), "100 شخص");
  assert.equal(schedulesEn.list.every(1, "January 2027", null), "Every month from January 2027");
  assert.equal(schedulesEn.calendar.weekLoad(0), "No questions");
});
