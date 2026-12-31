import assert from "node:assert/strict";
import test from "node:test";
import { todayPunches } from "../src/ui/tracker/punchTime.ts";

const confirmed = {
  punches_today: { day: "2026-12-30", times: ["15:15:45", "09:07:02", "13:15:20"], more: false },
  ownerKey: "A", items: [], enabled: false, unread_count: 0,
};
const now = Date.parse("2026-12-30T21:59:59Z");

test("show the first Cairo punch and keep all recorded times without mutating the feed", () => {
  const day = todayPunches(confirmed, "A", now);
  assert.deepEqual(day.times, ["09:07:02", "13:15:20", "15:15:45"]);
  assert.equal(confirmed.punches_today.times[0], "15:15:45");
  const next = todayPunches(confirmed, "A", now + 1000);
  assert.equal(next.times, null);
  assert.notEqual(next.scope, day.scope);
});

test("no other account, stale response, invalid time or legacy last punch can set the badge", () => {
  for (const key of [null, undefined, "B"]) assert.equal(todayPunches(confirmed, key, now).times, null);
  assert.equal(todayPunches({ ...confirmed, unavailable: true }, "A", now).times, null);
  const legacy = { ...confirmed, punches_today: undefined, last_punch: "2026-12-30T15:15:45" };
  assert.equal(todayPunches(legacy, "A", now).times, null);
  for (const t of ["25:00:00", "12:60:01", "", "15:00:00Z"]) {
    const feed = { ...confirmed, punches_today: { ...confirmed.punches_today, times: [t] } };
    assert.equal(todayPunches(feed, "A", now).times, null);
  }
});

test("empty is distinct from unavailable and more than four punches remain visible", () => {
  for (const count of [0, 1, 6, 500, 501]) {
    const times = Array<string>(count).fill("09:45:22");
    const feed = { ...confirmed, punches_today: { ...confirmed.punches_today, times, more: count >= 500 } };
    const view = todayPunches(feed, "A", now);
    assert.equal(view.times?.length, count > 500 ? undefined : count);
    assert.equal(view.more, count === 500);
  }
});
