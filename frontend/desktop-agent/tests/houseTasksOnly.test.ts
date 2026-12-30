// Spec 023, M8: the old projects and tasks are gone from the tracker. What stays is the house tasks a
// timer can name, "no task", and time that never depends on either.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

import { recoverSessionCounterFloor } from "../electron/services/counterContinuity.ts";
import { nextSyncStep } from "../electron/services/meetingStore.ts";
import { TaskMemory } from "../electron/services/taskMemory.ts";
import { TaskNotificationMonitor } from "../electron/services/taskNotifications.ts";
import type { SyncContext } from "../electron/services/syncIdentity.ts";
import type { TaskNoticeFeed } from "../electron/services/taskDeliveryTypes.ts";
import { shellNav, viewWithoutHouses } from "../src/ui/shell/shellViews.ts";
import { todayPunches } from "../src/ui/tracker/punchTime.ts";
import {
  cleanupTemporaryDirectories, context, databaseContext, functions, moduleSource, sourceFunctions,
} from "./support/mainHarness.ts";

after(cleanupTemporaryDirectories);

const desktop = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (file: string) => fs.readFileSync(path.join(desktop, file), "utf8");
const AGENT_API = "electron/services/agentApi.ts";
const OLD_TASK = "0f8fad5b-d9cb-469f-a165-70867728950e";
const houseTask = {
  id: "poster", name: "Poster", stage: "in_progress", project_id: null, project_name: "Design", house_id: "house",
  active_seconds: 120, idle_seconds: 5, tracked_seconds: 125,
};

test("Work is listed only while auction houses are on, and the old Tasks page never", () => {
  const keys = (houses: boolean) => shellNav(houses).map((item) => item.key as string);
  assert.deepEqual(keys(false), ["home", "requests", "meeting", "assessments", "profile", "insights", "settings"]);
  assert.deepEqual(keys(true), ["home", "work", "requests", "meeting", "assessments", "profile", "insights", "settings"]);
  assert.equal(viewWithoutHouses("work"), "home");
  assert.equal(viewWithoutHouses("requests"), "requests");
});

test("the window can no longer reach the old system, and every channel it has is answered", () => {
  const channels = [...read("electron/preload.ts").matchAll(/ipcRenderer\.(?:invoke|send)\(\s*"([^"]+)"/g)].map((one) => one[1]);
  assert.ok(channels.includes("agent:set-current-task") && channels.includes("agent:get-task-notifications"));
  const main = read("electron/main.ts");
  const answered = new Set([...main.matchAll(/ipcMain\.(?:handle|on)\(\s*"([^"]+)"/g)].map((one) => one[1]));
  assert.deepEqual(channels.filter((channel) => !answered.has(channel)), []);
  for (const old of [
    "agent:get-task-board", "agent:create-task", "agent:update-task-stage", "agent:create-task-checklist-item",
    "agent:update-task-checklist-item", "agent:delete-task-checklist-items",
  ]) {
    assert.ok(!channels.includes(old) && !answered.has(old), old);
  }
  const api = read(AGENT_API);
  assert.doesNotMatch(api, /\/agent\/(projects|task-board)/);
  assert.doesNotMatch(api, /axios\.(post|patch|delete)[^;]*\/agent\/tasks/);
});

/** The real start, session and task code over a real local database. */
async function started(overrides: Record<string, unknown> = {}) {
  const c = await databaseContext({
    listAgentTasks: async () => [],
    getAuctionsEnabled: async () => false,
    isRefreshingTasks: false,
    recoverSessionCounterFloor,
    ...overrides,
  }) as any;
  c.currentSessionId = null;
  Object.assign(c.runtimeStatus, {
    trackingStatus: "starting", sessionStartedAt: null, activeSeconds: 0, idleSeconds: 0,
    tasks: [], recentTasks: [], selectedTask: null, sessionTaskId: null, auctionHouses: false, continueTask: null,
  });
  moduleSource(c, "electron/services/dailyCounters.ts");
  functions(c, "currentTimezone", "localDateKey", "syncRuntimeFromSession", "mapTask", "selectRuntimeTask", "refreshTasks");
  return c;
}
const session = (task_id: string | null) => ({
  id: "S", started_at: "2026-09-10T10:00:00Z", ended_at: null, status: "active",
  active_seconds: 600, idle_seconds: 30, task_id,
});

test("a session that still names an old task starts and counts like one with no task", async () => {
  const seen = [];
  for (const taskId of [OLD_TASK, null]) {
    const c = await started();
    c.syncRuntimeFromSession(session(taskId));
    await c.refreshTasks();
    const { selectedTask, trackingStatus, activeSeconds, idleSeconds, workedTodaySeconds, sessionStartedAt } = c.runtimeStatus;
    assert.equal(c.currentSessionId, "S");
    assert.equal(selectedTask, null);
    assert.equal(trackingStatus, "active");
    seen.push({ activeSeconds, idleSeconds, workedTodaySeconds, sessionStartedAt });
  }
  assert.deepEqual(seen[0], seen[1]);
});

test("a house task is still the selected task, with its house and its time", async () => {
  const c = await started({ listAgentTasks: async () => [houseTask], getAuctionsEnabled: async () => true });
  await c.refreshTasks();
  c.syncRuntimeFromSession(session("poster"));
  assert.equal(c.runtimeStatus.auctionHouses, true);
  assert.deepEqual({ ...c.runtimeStatus.selectedTask }, {
    id: "poster", name: "Poster", projectName: "Design", stage: "in_progress",
    activeSeconds: 120, idleSeconds: 5, trackedSeconds: 125,
  });
  assert.equal(c.runtimeStatus.recentTasks.length, 1);
});

test("started offline there is no Work entry; it comes with the connection and survives a drop", async () => {
  let online = false;
  let houses: boolean | null = null;
  const c = await started({
    listAgentTasks: async () => { if (!online) throw new Error("offline"); return []; },
    getAuctionsEnabled: async () => houses,
  });
  c.syncRuntimeFromSession(session(null));
  await c.refreshTasks();
  assert.equal(c.runtimeStatus.auctionHouses, false);
  assert.equal(c.runtimeStatus.trackingStatus, "active", "tracking does not wait for the answer");
  [online, houses] = [true, true];
  await c.refreshTasks();
  assert.equal(c.runtimeStatus.auctionHouses, true);
  houses = null;
  await c.refreshTasks();
  assert.equal(c.runtimeStatus.auctionHouses, true);
});

test("an old task left in a session is given up once with houses on, and left alone with houses off", async () => {
  for (const houses of [false, true]) {
    const switched: Array<string | null> = [];
    const c = await started({
      process: { platform: "win32", env: {}, cwd: () => desktop, uptime: () => 60 },
      taskMemory: new TaskMemory(), taskSync: null, taskChoices: 0, taskSituation: "",
      taskSwitchTriedAt: Number.NEGATIVE_INFINITY,
      getTrackerFocus: async () => ({ pending: null, last_task: null }),
      setCurrentTask: async (taskId: string | null, allowed: () => Promise<boolean>) => {
        assert.equal(await allowed(), true);
        switched.push(taskId);
        c.runtimeStatus.sessionTaskId = taskId;
        return { success: true };
      },
    });
    functions(c, "canApplyPortalFocus", "taskOwner", "taskMoment", "watchTaskChoice", "syncTaskChoice", "offerLastTask");
    c.runtimeStatus.auctionHouses = houses;
    c.syncRuntimeFromSession(session(OLD_TASK));
    c.watchTaskChoice();
    await c.taskSync;
    c.watchTaskChoice();
    await c.taskSync;
    assert.deepEqual(switched, houses ? [null] : []);
    assert.equal(c.currentSessionId, "S");
  }
});

test("saved time that names an old task is sent exactly as it was written, and leaves the queue", async () => {
  const sent: object[] = [];
  const c = await started({
    sendQueuedRequest: async (_method: string, _endpoint: string, body: object) => { sent.push(body); return {}; },
  });
  moduleSource(c, "electron/services/pendingSyncPolicy.ts");
  functions(c, "syncPendingQueuesOnce");
  const payload = { event_id: "e1", active_seconds: 900, idle_seconds: 4, task_id: OLD_TASK, project_id: OLD_TASK };
  c.enqueuePendingEvent({
    id: "e1", method: "POST", endpoint: "/agent/sessions/S/heartbeat", payload, idempotencyKey: "e1",
  });
  c.syncRuntimeFromSession(session(OLD_TASK));
  await c.refreshTasks();
  assert.equal(c.getDuePendingEvents(25, { force: true }).length, 1, "starting threw nothing away");
  await c.syncPendingQueuesOnce(true);
  assert.deepEqual(sent.map((body) => ({ ...body })), [payload]);
  assert.equal(c.getDuePendingEvents(25, { force: true }).length, 0);
});

test("a saved meeting that names an old task is still sent, as it was saved", async () => {
  const sent: Array<Record<string, unknown>> = [];
  const c = context({
    nextSyncStep,
    apiStartMeeting: async (meeting: Record<string, unknown>) => { sent.push(meeting); return { id: "M", ended_at: null }; },
    applyServerMeetingToRecord: (record: Record<string, unknown>, server: { id: string }) => { record.serverId = server.id; },
    persistMeetingRecords: () => {},
    updateMeetingRuntime: () => {},
  }) as any;
  functions(c, "syncMeetingRecord");
  const record = {
    deviceId: "device", idempotencyKey: "k", title: "Call", reason: "client", startedAt: "2026-09-10T09:00:00Z",
    expectedEndAt: "2026-09-10T10:00:00Z", endedAt: null, workSessionId: "S", projectId: OLD_TASK, taskId: OLD_TASK,
    syncState: "start_pending", serverId: null, lastError: null,
  };
  await c.syncMeetingRecord(record);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].taskId, OLD_TASK);
  assert.equal(record.syncState, "start_synced");
});

test("starting to track names no task at all", async () => {
  const bodies: Array<Record<string, unknown>> = [];
  const c = context({
    getApiBaseUrl: () => "http://x", getAuthHeaders: () => ({}),
    axios: { post: async (_url: string, body: Record<string, unknown>) => { bodies.push(body); return { data: { data: {} } }; } },
  }) as any;
  sourceFunctions(c, AGENT_API, "startSession");
  await c.startSession();
  assert.deepEqual(Object.keys(bodies[0]).sort(), ["offline_recovery", "offline_recovery_id", "started_at"]);
});

test("the punches are still read from a feed that has the old notices turned off", async () => {
  const asked: Array<{ url: string; params: unknown }> = [];
  const c = context({
    getApiBaseUrl: () => "http://x", getAuthHeaders: () => ({}), syncContextIsCurrent: () => true,
    axios: {
      get: async (url: string, options: { params: unknown }) => {
        asked.push({ url, params: options.params });
        return { data: { data: {
          enabled: false, unread_count: 0, items: [],
          punches_today: { day: "2026-12-30", times: ["13:15:20", "09:07:02"], more: false },
        } } };
      },
    },
  }) as any;
  sourceFunctions(c, AGENT_API, "getTaskNoticeFeed");
  c.syncContextIsCurrent = () => true;
  const shown: TaskNoticeFeed[] = [];
  const now = Date.parse("2026-12-30T12:00:00Z");
  await new TaskNotificationMonitor({
    capture: () => ({ owner: { companyId: "c", employeeId: "ann", deviceId: "d" }, token: "t" }) as SyncContext,
    current: () => true, ownerKey: () => "ann", now: () => now,
    load: c.getTaskNoticeFeed, update: (feed) => shown.push(feed), notify: () => assert.fail("nothing to show"),
  }).poll();
  assert.equal(asked[0].url, "http://x/agent/task-notifications");
  assert.deepEqual({ ...(asked[0].params as object) }, { include_punches: true });
  assert.deepEqual(todayPunches(shown.at(-1)!, "ann", now).times, ["09:07:02", "13:15:20"]);
});
