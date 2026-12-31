import test from "node:test";
import assert from "node:assert/strict";
import { watchEmployeeExpiry, checkEmployeeExpiry } from "./employee-expiry.ts";
import { arrivals, recentDays, elapsed } from "../features/terminal-roster/model/arrival.ts";

test("only a matching rejected employee sign-in opens the login screen", () => {
  let called = 0;
  const stop = watchEmployeeExpiry("B", () => called++);
  try {
    for (const status of [403, 429, 502, 503])
      checkEmployeeExpiry("/employee-portal/fingerprints", status, "B");
    checkEmployeeExpiry("/employee-auth/me", 401, "A");
    checkEmployeeExpiry("/employee-auth/me", 401);
    assert.equal(called, 0);
    checkEmployeeExpiry("/employee-portal/summary", 401, "B");
    checkEmployeeExpiry("/employee-auth/me", 403, "B");
    assert.equal(called, 2);
  } finally {
    stop();
  }
  checkEmployeeExpiry("/employee-auth/me", 401, "B");
  assert.equal(called, 2);
});
test("a calendar window includes both ends and separates middle punches", () => {
  assert.equal(recentDays("2027-01-01").start, "2026-12-03");
  assert.equal(recentDays("2028-03-01").start, "2028-02-01");
  assert.deepEqual(arrivals(["09:08"]), { first: "09:08", middle: [], last: undefined });
  assert.deepEqual(arrivals(["1", "2", "3", "4", "5"]), {
    first: "1",
    middle: ["2", "3", "4"],
    last: "5",
  });
  assert.equal(elapsed(90061), "25:01:01");
  assert.equal(elapsed(null), "—");
});
