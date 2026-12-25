import assert from "node:assert/strict";
import test from "node:test";

import {
  breakWindow,
  describeBreakTiming,
  fixedBreakDrafts,
  invitationBreakRules,
} from "./break-rules.ts";

test("new staff inherit the company lunch unless breaks are explicitly edited", () => {
  const lunch = {
    name: "Lunch",
    minutes: 60,
    paid: true,
    start_time: "14:00:00",
    end_time: "15:00:00",
  };
  const rows = fixedBreakDrafts([lunch]);
  assert.deepEqual(rows, [{ ...lunch, start_time: "14:00", end_time: "15:00" }]);
  assert.equal(JSON.stringify({ break_rules: invitationBreakRules(null) }), "{}");
  assert.deepEqual(invitationBreakRules([]), []);
  const tea = { name: "Tea", minutes: 15, paid: false, start_time: "16:00", end_time: "16:15" };
  const multiple = fixedBreakDrafts([lunch, tea]);
  assert.deepEqual(invitationBreakRules(multiple), [
    { ...rows[0], anchor: "fixed" },
    { ...tea, anchor: "fixed" },
  ]);
  assert.deepEqual(fixedBreakDrafts([]), []);
});

test("fixed breaks keep their clock times", () => {
  const rule = { anchor: "fixed", minutes: 30, start_time: "13:00:00", end_time: "13:30:00" };
  assert.deepEqual(breakWindow(rule), { start: "13:00", end: "13:30" });
  assert.equal(describeBreakTiming(rule), "13:00–13:30 · 30 min");
});

test("a break without clock times shows a dash", () => {
  assert.equal(breakWindow({ start_time: null, end_time: null }), null);
  assert.equal(describeBreakTiming({ minutes: 15 }), "— · 15 min");
});
