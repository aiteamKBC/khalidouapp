import test from "node:test";
import assert from "node:assert/strict";
import { visibleWorkday } from "../electron/services/workdayDisplay.ts";

const today = "2027-01-26";
const view = {
  current: {date: today, tracked: 0, manual: 0, extra: 0, idle: 0},
  previous: {date: "2027-01-25", tracked: 35000, manual: 0, extra: 6200, idle: 400},
  checkpoint: 200, started: "start", until: "2027-01-26T05:00:00Z"
};
test("only unacknowledged live seconds extend yesterday while continuing", () => {
  const now = Date.parse("2027-01-26T01:00:00Z");
  assert.equal(visibleWorkday(view,today,now,"start",230)?.worked,35030);
  assert.equal(visibleWorkday(view,today,now,"start",230)?.extra,6230);
  assert.equal(visibleWorkday(view,today,now,"new",230)?.worked,35000);
  assert.equal(visibleWorkday(view,today,Date.parse(view.until),"start",230)?.worked,0);
  assert.equal(visibleWorkday(view,"2027-01-27",now,"start",230),null);
});
test("morning activity never restores midnight seconds from the raw counter", () => {
  const current = {...view, previous:undefined, current:{...view.current,tracked:30},checkpoint:300};
  assert.equal(visibleWorkday(current,today,0,"start",320)?.worked,50);
});
