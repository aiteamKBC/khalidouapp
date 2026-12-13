// Shared result table helpers (written, not run in this change).
import assert from "node:assert/strict";
import test from "node:test";
import {
  exportFileName,
  PERSON_STATUS,
  scoreText,
  summaryTiles,
  verdictText,
} from "./model/person-assessments.ts";

test("every status the server sends has a label and a tone", () => {
  const statuses = [
    "assigned",
    "waiting_leader",
    "waiting_hr",
    "approved",
    "opened",
    "in_progress",
    "submitted",
    "awaiting_marking",
    "voided",
    "reset",
    "declined",
    "cancelled",
    "closed",
  ] as const;
  for (const status of statuses) {
    assert.ok(PERSON_STATUS[status].label.length > 0, status);
    assert.ok(PERSON_STATUS[status].tone.length > 0, status);
  }
});

test("missing scores read as a dash, never zero", () => {
  assert.equal(scoreText(null), "—");
  assert.equal(scoreText(undefined), "—");
  assert.equal(scoreText(0), "0.0");
  assert.equal(scoreText(8.24), "8.2");
  assert.equal(verdictText(null), null);
  assert.equal(verdictText(true)?.label, "Pass");
  assert.equal(verdictText(false)?.label, "Not yet");
});

test("summary tiles explain an empty average and pass rate", () => {
  const empty = summaryTiles({
    assigned: 0,
    taken: 0,
    average_score: null,
    pass_rate: null,
    scored: 0,
  });
  assert.deepEqual(
    empty.map((tile) => tile.value),
    ["0", "0", "—", "—"],
  );
  assert.equal(empty[2].note, "No released scores yet");
  const full = summaryTiles({
    assigned: 4,
    taken: 3,
    average_score: 7.5,
    pass_rate: 67,
    scored: 3,
  });
  assert.deepEqual(
    full.map((tile) => tile.value),
    ["4", "3", "7.5", "67%"],
  );
  assert.equal(full[1].note, "of 4");
  assert.equal(full[3].note, "of 3 released results");
});

test("export file name is safe and dated", () => {
  assert.equal(exportFileName("NVR", new Date(2026, 11, 3)), "NVR-people-2026-12-03.csv");
  assert.equal(exportFileName("a/b c", new Date(2026, 0, 9)), "a-b-c-people-2026-01-09.csv");
  assert.equal(exportFileName("", new Date(2026, 0, 9)), "test-people-2026-01-09.csv");
});
