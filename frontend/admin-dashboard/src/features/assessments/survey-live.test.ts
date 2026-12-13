// Owner request 13 Dec 2026, parts A and B: live survey results and the AI reading.
// Expected values are worked from the contract, not from the code.
import assert from "node:assert/strict";
import test from "node:test";
import type { SurveyReading, SurveyReadingAction } from "./model/contracts";
import {
  LIVE_REFRESH_MS,
  READING_POLL_MS,
  SUGGESTED_NOTICE,
  actionPrefill,
  answeredText,
  evidenceText,
  liveBadge,
  liveRefetchInterval,
  noticeProblems,
  readingErrorText,
  readingRefetchInterval,
  readingStateText,
  weakestEvidence,
} from "./model/admin-survey.ts";

const day = (iso: string) => iso.slice(0, 10);

const reading = (overrides: Partial<SurveyReading> = {}): SurveyReading => ({
  window_id: "w1",
  state: "ready",
  trigger: "auto",
  generated_at: "2030-03-12T10:00:00+00:00",
  response_count: 12,
  model: "survey-model",
  result: {
    summary: "",
    strengths: [],
    concerns: [],
    team_differences: [],
    changes: [],
    actions: [],
    dropped: 0,
  },
  error_code: null,
  configured: true,
  low_data: false,
  responses_since: 0,
  pending: null,
  last_failure: null,
  ...overrides,
});

const action: SurveyReadingAction = {
  title: "Hold short one-to-ones in Sales",
  detail: "Orientation is lowest in Sales.",
  priority: "high",
  dimensions: ["JS:Orientation", "PU:Usefulness"],
  teams: ["Sales"],
  evidence: {
    dimensions: [
      { key: "JS:Orientation", responses: 12 },
      { key: "PU:Usefulness", responses: 11 },
    ],
    teams: [{ name: "Sales", team_id: "team-sales", responses: 3 }],
  },
};

test("badge says open with the closing day, or closed with the day it closed", () => {
  assert.deepEqual(liveBadge("open", "2030-03-17T09:00:00+00:00", day), {
    tone: "in_progress",
    label: "Open (closes 2030-03-17)",
  });
  assert.deepEqual(liveBadge("closed", "2030-03-15T11:00:00+00:00", day), {
    tone: "inactive",
    label: "Closed (closed 2030-03-15)",
  });
  assert.equal(answeredText(12, 40), "12 answered of 40 eligible");
  assert.equal(answeredText(0, 0), "0 answered of 0 eligible");
});

test("results poll every 60 s only while the window is open", () => {
  assert.equal(LIVE_REFRESH_MS, 60_000);
  assert.equal(liveRefetchInterval("open"), 60_000);
  assert.equal(liveRefetchInterval("closed"), false);
  assert.equal(liveRefetchInterval(undefined), false);
});

test("the reading is checked often only while one is waiting or being written", () => {
  const waiting = reading({ pending: { state: "queued", trigger: "manual", requested_at: null } });
  assert.equal(readingRefetchInterval(waiting, "closed"), READING_POLL_MS);
  assert.equal(
    readingRefetchInterval(reading({ state: "running", result: null }), "closed"),
    READING_POLL_MS,
  );
  assert.equal(readingRefetchInterval(reading(), "open"), 60_000);
  assert.equal(readingRefetchInterval(reading(), "closed"), false);
});

test("each point shows the responses it rests on and flags thin evidence", () => {
  const label = (key: string) =>
    ({ "JS:Orientation": "Orientation (JS)", "PU:Usefulness": "Usefulness (PU)" })[key] ?? key;
  assert.equal(
    evidenceText(action, label),
    "Orientation (JS), 12 responses; Usefulness (PU), 11 responses; Sales, 3 responses",
  );
  assert.equal(weakestEvidence(action), 3);
  const single = {
    ...action,
    evidence: { dimensions: [{ key: "JS:Orientation", responses: 1 }], teams: [] },
  };
  assert.equal(evidenceText(single, label), "Orientation (JS), 1 response");
});

test("Create action pre-fills title, details, dimension and the one cited team, never owner or date", () => {
  const prefill = actionPrefill(action);
  assert.deepEqual(prefill, {
    title: "Hold short one-to-ones in Sales",
    description: "Orientation is lowest in Sales.",
    dimension: "JS:Orientation",
    team_id: "team-sales",
  });
  assert.equal("owner_name" in prefill, false);
  assert.equal("due_date" in prefill, false);
  const twoTeams = {
    ...action,
    teams: ["Sales", "Support"],
    evidence: {
      ...action.evidence,
      teams: [
        { name: "Sales", team_id: "team-sales", responses: 3 },
        { name: "Support", team_id: "team-support", responses: 4 },
      ],
    },
  };
  assert.equal(actionPrefill(twoTeams).team_id, "");
  // The action table keeps dimension keys of at most 40 characters.
  const long = { ...action, dimensions: [`JS:${"x".repeat(40)}`, "PU:Usefulness"] };
  assert.equal(actionPrefill(long).dimension, "PU:Usefulness");
});

test("the card states plainly why there is no reading", () => {
  assert.equal(readingStateText(reading()), null);
  assert.match(
    readingStateText(reading({ configured: false, state: "none", result: null }))!.title,
    /not set up/,
  );
  assert.match(readingStateText(reading({ state: "queued", result: null }))!.title, /Writing/);
  const failed = readingStateText(
    reading({ state: "error", error_code: "timeout", result: null }),
  )!;
  assert.match(failed.body, /too long/);
  assert.match(readingStateText(reading({ state: "none", result: null }))!.title, /No reading yet/);
  assert.match(readingErrorText("invalid_reply"), /expected shape/);
  assert.match(readingErrorText("something_new"), /could not be made/);
});

test("the suggested notice says results are visible at once and may be recognisable", () => {
  assert.deepEqual(noticeProblems(SUGGESTED_NOTICE), []);
  assert.match(SUGGESTED_NOTICE, /as soon as you submit/);
  assert.match(SUGGESTED_NOTICE, /may be recognisable/);
});
