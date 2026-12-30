import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  changeText,
  forgetResultsExcept,
  keepResults,
  keptResults,
  plotPoints,
  readOwnResults,
  scalePosition,
  scoreText,
} from "../src/ownResults.ts";

const topic = (extra = {}) => ({ name: "Focus", name_ar: "التركيز", score: 6.4, scale_min: 1, scale_max: 10, ...extra });
const payload = (extra = {}) => ({
  schema: 1,
  results: [{ attempt_id: "a1", title: "Check-in", period: "2026-12", submitted_at: "2026-12-29T09:00:00Z", topics: [topic()] }],
  ...extra,
});

test("a full answer is read; unknown fields are ignored", () => {
  const data = readOwnResults(
    payload({
      brand_new: { anything: true },
      trends: [{ instrument_id: "i", title: "Check-in", topics: [{ ...topic(), change: 0.4, extra: 1, points: [{ period: "2026-12", score: 6.4 }, { period: "2026-10", score: 6 }] }] }],
      analysis: { state: "ready", bodies: { en: { overview: "Text", strengths: ["One"], future: "x" } } },
      notices: [{ code: "history_stopped", period: "2026-11", title: "Job Satisfaction" }, { code: "later" }],
    }),
  );
  assert.equal(data?.results[0].topics[0].score, 6.4);
  assert.deepEqual(data?.trends[0].topics[0].points.map((point) => point.period), ["2026-10", "2026-12"]);
  assert.equal(data?.analysis.bodies.en?.strengths[0], "One");
  assert.equal("brand_new" in (data ?? {}), false);
  assert.equal(data?.stopped.length, 1);
});

test("a partial answer still renders and an unusable one is nothing", () => {
  const data = readOwnResults({ results: [] });
  assert.equal(data?.analysis.state, "none");
  assert.equal(data?.profile.personality, null);
  assert.equal(data?.statistics.months_in_a_row, 0);
  for (const bad of [null, undefined, "x", [], {}, { results: "x" }]) assert.equal(readOwnResults(bad), null);
});

test("broken scales and scores are dropped, not drawn", () => {
  const data = readOwnResults({
    results: [{ attempt_id: "a", topics: [topic({ scale_max: 1 }), topic({ score: "7" }), topic({ score: null })] }],
    trends: [{ topics: [{ ...topic(), points: [{ period: "2026-13", score: 3 }, { period: "2026-12", score: NaN }] }] }],
  });
  assert.deepEqual(data?.results[0].topics.map((item) => item.score), [null, null]);
  assert.deepEqual(data?.trends, []);
});

test("scores sit on their own scale", () => {
  assert.equal(scalePosition(1, 1, 5), 0);
  assert.equal(scalePosition(3, 1, 5), 0.5);
  assert.equal(scalePosition(9, 1, 5), 1);
  assert.equal(scoreText(6), "6");
  assert.equal(scoreText(6.45), "6.5");
  assert.equal(changeText(0.4), "+0.4");
  assert.equal(changeText(-1.25), "\u22121.3");
  assert.equal(changeText(0.01), "0");
});

test("a skipped month leaves a gap, and time runs right to left in Arabic", () => {
  const item = {
    name: "Focus", name_ar: null, scale_min: 0, scale_max: 10, change: null,
    points: [{ period: "2026-09", score: 0 }, { period: "2026-10", score: 5 }, { period: "2027-01", score: 10 }],
  };
  const box = { left: 0, top: 0, width: 100, height: 50 };
  assert.deepEqual(plotPoints(item, box, false).map((p) => [p.x, p.y]), [[0, 50], [25, 25], [100, 0]]);
  assert.deepEqual(plotPoints(item, box, true).map((p) => p.x), [100, 75, 0]);
});

test("the last answer belongs to one identity and goes with the account", () => {
  const data = readOwnResults(payload());
  assert.ok(data);
  keepResults({ identity: "pc|a", data, at: "2026-12-30T09:00:00Z" });
  assert.equal(keptResults("pc|b"), null);
  forgetResultsExcept("pc|a");
  assert.ok(keptResults("pc|a"));
  forgetResultsExcept(null);
  assert.equal(keptResults("pc|a"), null);
});

test("the bridge only reads: one GET, bounded, no id, and an older server's 404 is not an error", () => {
  const api = readFileSync(new URL("../electron/services/agentApi.ts", import.meta.url), "utf8");
  const start = api.indexOf("export async function getMyQuestionnaireResults");
  const body = api.slice(start, api.indexOf("\n}\n", start));
  assert.match(body, /axios\.get/);
  assert.match(body, /agent\/me\/assessments\/questionnaires`/);
  assert.match(body, /timeout: SPEC022_TIMEOUT_MS/);
  assert.match(body, /=== 404\) return null/);
  assert.match(body, /getMyQuestionnaireResults\(\)/);
});
