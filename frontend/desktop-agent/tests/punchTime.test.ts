import assert from "node:assert/strict";
import test from "node:test";
import { todayPunchTime } from "../src/ui/tracker/punchTime.ts";

const confirmed = {
  last_punch: "2026-12-30T15:15:45", ownerKey: "A", items: [], enabled: false, unread_count: 0,
};
const now = Date.parse("2026-12-30T21:59:59Z");

test("Cairo day rollover clears the confirmation independently of task settings", () => {
  assert.equal(todayPunchTime(confirmed, "A", now), "15:15");
  assert.equal(todayPunchTime(confirmed, "A", now + 1000), null);
});
test("a previous employee, expired feed or invalid time cannot confirm a punch", () => {
  for (const key of [null, undefined, "B"]) assert.equal(todayPunchTime(confirmed, key, now), null);
  assert.equal(todayPunchTime({ ...confirmed, unavailable: true }, "A", now), null);
  for (const last_punch of ["2026-12-30T25:00:00", "", undefined, null])
    assert.equal(todayPunchTime({ ...confirmed, last_punch }, "A", now), null);
});
