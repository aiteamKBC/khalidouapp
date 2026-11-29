import assert from "node:assert/strict";
import test from "node:test";
import { context, functions, moduleSource, FIXED_NOW } from "./support/mainHarness.ts";

const correctedWorkday = {
  work_date: "2026-09-10", required_normal_seconds: 28800,
  normal_seconds: 20041, extra_seconds: 6973, overtime_enabled: true,
};

for (const liveDelta of [0, 10]) {
  test(`a reviewed day replaces inflated raw display while preserving ${liveDelta}s of live work`, () => {
    const c = context();
    moduleSource(c, "electron/services/dailyCounters.ts");
    functions(c, "applyWorkdayState");
    c.runtimeStatus.activeSeconds = 41592 + liveDelta;
    c.applyWorkdayState(correctedWorkday, 41592);
    assert.equal(c.runtimeStatus.workedTodaySeconds, 27014 + liveDelta);
    assert.equal(c.runtimeStatus.activeSeconds, 41592 + liveDelta, "the raw upload counter must stay monotonic");
  });
}

test("a corrected summary remains corrected on the next accrual tick", async () => {
  const c = context({
    localDateKey: () => "2026-09-10",
    getAgentSummary: async () => ({
      employee: { name: "Employee", avatar_url: null },
      today: { tracked_active_seconds: 27014, idle_seconds: 0 }, week: {}, month: {},
      today_timeline: { date: "2026-09-10", worked_seconds: 27014, intervals: [] },
      session_counters: { A: 41592 },
    }),
  });
  c.runtimeStatus.activeSeconds = 41592;
  c.runtimeStatus.todayTimeline = { date: "2026-09-10", intervals: [] };
  moduleSource(c, "electron/services/dailyCounters.ts");
  moduleSource(c, "electron/services/trackingTick.ts");
  moduleSource(c, "electron/services/powerTransitionPolicy.ts");
  functions(c, "hasTrackingSession", "refreshWorkedTodayTotalOnce", "recalculateWorkedTime");
  await c.refreshWorkedTodayTotalOnce();
  assert.equal(c.runtimeStatus.workedTodaySeconds, 27014);
  c.lastDurationTickAt = FIXED_NOW;
  c.setClock(FIXED_NOW + 1000);
  c.recalculateWorkedTime();
  assert.equal(c.runtimeStatus.workedTodaySeconds, 27015);
  assert.equal(c.runtimeStatus.activeSeconds, 41593);
});

test("a delayed summary cannot replace a newer session's display or timeline", async () => {
  let deliver!: (value: unknown) => void;
  const c = context({
    localDateKey: () => "2026-09-10",
    getAgentSummary: () => new Promise(resolve => { deliver = resolve; }),
  });
  moduleSource(c, "electron/services/dailyCounters.ts");
  functions(c, "refreshWorkedTodayTotalOnce");
  const request = c.refreshWorkedTodayTotalOnce();
  c.currentSessionId = "new-session";
  c.runtimeStatus.workedTodaySeconds = 27020;
  deliver({ employee: { name: "Old snapshot" },
    today_timeline: { date: "2026-09-10", intervals: [] } });
  await request;
  assert.equal(c.runtimeStatus.workedTodaySeconds, 27020);
  assert.equal(c.runtimeStatus.todayTimeline, undefined);
});

test("a pause checkpoint cannot count pre-pause seconds twice when the heartbeat counter lags", async () => {
  let posted: any;
  const c=context({
    localDateKey:()=>"2026-09-10",
    syncRuntimeFromSession:()=>{},
    reconcileTrackingStatusAfterSync:()=>"idle",
    sessionSnapshotIsApplicable:()=>true,
    sendActivityEvent:async (request:any)=>{
      posted=request.payload;
      return {session:{id:"A",active_seconds:600},workday:{...correctedWorkday,normal_seconds:600,extra_seconds:0}};
    },
    getAgentSummary:async()=>({employee:{name:"Employee",avatar_url:null},
      today:{tracked_active_seconds:604,idle_seconds:0},week:{},month:{},
      today_timeline:{date:"2026-09-10",worked_seconds:604,intervals:[]},
      session_counters:{A:posted.active_seconds ?? 600}}),
  });
  c.runtimeStatus.activeSeconds=604;
  c.unpaidPauseActive=true;
  moduleSource(c,"electron/services/dailyCounters.ts");
  functions(c,"hasTrackingSession","applyWorkdayState","refreshWorkedTodayTotalOnce","sendStateEvent");
  c.refreshWorkedTodayTotal=c.refreshWorkedTodayTotalOnce;
  await c.sendStateEvent("manual_pause_started","idle");
  assert.equal(c.runtimeStatus.workedTodaySeconds,604,"the four seconds were already included in the projection");
  assert.equal(posted.active_seconds,604);
  assert.equal(posted.counter_session_id,"A");
});
