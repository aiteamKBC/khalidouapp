/** Source-wired desktop delivery load. No Electron windows or native input. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { performance } from 'node:perf_hooks';
import { databaseContext, functions, moduleSource, sourceFunctions, cleanupTemporaryDirectories } from '../../frontend/desktop-agent/tests/support/mainHarness.ts';
import { wireAgentTransport } from '../../frontend/desktop-agent/tests/support/transportHarness.ts';
import { RUNTIME_DIR, E2E_DIR, PYTHON, backendEnv } from '../lib/env.ts';
import { loadSecrets } from '../lib/stack.ts';
import { execFileSync } from 'node:child_process';

process.env.TZ = 'Africa/Cairo'; // This process only; never the Windows clock.
const require = createRequire(new URL('../../frontend/desktop-agent/package.json', import.meta.url));
const initializeSql = require('sql.js');
const fixturePath = process.env.KHALIDUO_LOAD_FIXTURE || path.join(RUNTIME_DIR, 'load-fixture.json');
const fixture = JSON.parse(fs.readFileSync(fixturePath, 'utf8'));
assert.equal(fixture.api, 'http://127.0.0.1:8010/api/v1');
assert.equal(fixture.scenario, 'production');
const users = Number(process.env.KHALIDUO_LOAD_USERS || fixture.users.length);
const seconds = Number(process.env.KHALIDUO_CLIENT_LOAD_SECONDS || 120);
const graceSeconds = Number(process.env.KHALIDUO_CLIENT_DRAIN_SECONDS || 120);
assert.ok(Number.isInteger(users) && users >= 1 && users <= fixture.users.length && users <= 100);
assert.ok(Number.isInteger(seconds) && seconds >= 20 && seconds <= 1800 && seconds % 10 === 0);
assert.ok(Number.isInteger(graceSeconds) && graceSeconds >= 30 && graceSeconds <= 300);
assert.ok(Date.now() + (seconds + graceSeconds + 120) * 1000 < Date.parse(fixture.hot_day_ends_at), 'Run away from the employee-local date boundary');
const output = process.env.KHALIDUO_CLIENT_LOAD_REPORT || path.join(RUNTIME_DIR, 'desktop-clients-summary.json');
const sourceHash = execFileSync(PYTHON, ['-c', 'from quality_report import fingerprint; print(fingerprint())'],
  { cwd: path.join(E2E_DIR, '..', 'scripts'), encoding: 'utf8', windowsHide: true }).trim();
const sharedSql = await initializeSql();
const report: any = {
  status: 'running', source_fingerprint: sourceHash, users, seconds, grace_seconds: graceSeconds,
  fixture_profile: fixture.profile, started_at: new Date().toISOString(),
  scope: 'Real source functions for heartbeat coalescing, shared backpressure, SQLite outbox ordering/persistence, direct foreground reservation and retained-history replay; real loopback HTTP/PostgreSQL. Synthetic clocks/counters, no native hardware, UI or screenshots. Normal HTTP uses Axios six-second deadlines; retained replay uses its actual thirty-second override. Transport retry interceptors are loaded from the actual source; raw recovered and unrecovered failures remain separately visible.',
  attempts: {}, errors: {}, read_attempts: {}, read_successes: {}, client_read_successes: {},
  timer_ticks: 0, live_heartbeats: 0, foreground_observations: 0,
  reconnect_ms: [], http_ms: [], timer_lag_ms: [], transport_deadlines: 0, backpressure_responses: 0,
  protocol_errors: 0, raw_transport_failures: 0, unrecovered_transport_failures: 0, asynchronous_errors: 0, client_warnings: {},
};
const contexts: any[] = [];
const observed = new Map<string, any>();
const tasks = new Set<Promise<unknown>>();
const timers: ReturnType<typeof setTimeout>[] = [];
const abort = new AbortController();
let observing = true;
let inFlightHttp = 0;
function track(promise: Promise<unknown>) {
  tasks.add(promise);
  void promise.catch(() => { report.asynchronous_errors++; }).finally(() => tasks.delete(promise));
  return promise;
}
function remember(index: number, endpoint: string, payload: any) {
  if (!payload?.event_id) return;
  const heartbeat = endpoint.endsWith('/heartbeat');
  if (heartbeat || endpoint.endsWith('/events')) {
    const earlier = observed.get(payload.event_id);
    const row = { id: payload.event_id, index, event_type: heartbeat ? 'heartbeat' : payload.event_type,
      timestamp: heartbeat ? payload.timestamp : payload.event_timestamp,
      observed_at: earlier?.observed_at ?? new Date().toISOString(),
      active_seconds: heartbeat ? payload.active_seconds : null,
      evidence: JSON.parse(JSON.stringify(heartbeat ? Object.fromEntries(
        ['active_seconds', 'idle_seconds', 'status', 'agent_version', 'state_snapshot', 'input_integrity']
          .filter(key => payload[key] !== undefined).map(key => [key, payload[key]])) : payload.payload)),
      session_id: fixture.users[index].session_id, device_id: fixture.users[index].device_id };
    if (earlier) assert.deepEqual(row, earlier, 'Retries must preserve exact evidence');
    else observed.set(row.id, row);
  }
}
function count(map: any, key: string) { map[key] = (map[key] || 0) + 1; }
function percentile(values: number[], fraction: number) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted.length ? sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * fraction) - 1)] : null;
}
function queueCounts() {
  let pending = 0, ignored = 0;
  for (const c of contexts) {
    pending += c.trackingSyncSnapshot(c.runtimeStatus.deviceId, null).pendingEvents;
    ignored += c.getOwnedIgnoredHeartbeats(c.currentSessionId, 10000).length;
  }
  return { pending, ignored };
}

try {
  for (let index = 0; index < users; index++) {
    const user = fixture.users[index];
    // Token claims are used solely to bind the private synthetic local owner.
    const claims = JSON.parse(Buffer.from(user.token.split('.')[1], 'base64url').toString());
    const owner = { companyId: fixture.company_id, employeeId: claims.employee_id, deviceId: user.device_id };
    assert.ok(owner.employeeId && owner.companyId && owner.deviceId);
    let axios: any;
    const c: any = await databaseContext({
      initSqlJs: async () => sharedSql, Date, Intl,
      // A standalone load process must stay alive while every client awaits a
      // transport retry. The unit harness unrefs timers to avoid test leaks;
      // Electron itself has a live event loop, so use referenced host timers.
      setTimeout, clearTimeout,
      trackingNowMs: Date.now, trackingElapsedMs: () => performance.now(), trackingNowDate: () => new Date(),
      getDeviceToken: () => user.token, loadIdentity: () => owner, getApiBaseUrl: () => fixture.api,
      getDeviceInfo: () => ({ mac_address: null }),
      recalculateWorkedTime: () => {
        c.runtimeStatus.activeSeconds = user.active_seconds + Math.max(0, Math.floor((Date.now() - Date.parse(fixture.seeded_at)) / 1000));
        c.runtimeStatus.idleSeconds = user.idle_seconds;
      },
      syncRuntimeFromSession: (session: any) => {
        assert.equal(session.id, user.session_id);
        assert.equal(session.device_id, user.device_id);
        assert.equal(session.employee_id, owner.employeeId);
        assert.equal(session.ended_at, null);
      },
      apiResponseStatus: (error: any) => error?.response?.status,
      apiErrorCode: (error: any) => error?.response?.data?.error?.code,
      safeErrorForLog: (error: unknown) => error,
      log: { info: () => {}, error: () => {}, warn: (message: string, error: unknown) => {
        count(report.client_warnings, message);
        if (['ReferenceError', 'TypeError', 'AssertionError'].includes(String((error as any)?.name))) {
          report.asynchronous_errors++;
          throw error;
        }
      } },
      isDeviceIdentityMismatch: () => false, applyUpdateRequired: () => {},
      inputIntegrityObservation: () => ({ sensor: 'windows_low_level_input', sensor_available: true,
        observed_seconds: 10, real_mouse_events: 8, real_keyboard_events: 4,
        injected_mouse_events: 0, injected_keyboard_events: 0 }),
      currentSessionId: user.session_id,
      runtimeStatus: { enrolled: true, deviceId: user.device_id, agentVersion: '9.9.9', trackingStatus: 'active',
        activeSeconds: user.active_seconds, idleSeconds: user.idle_seconds, sessionStartedAt: user.started_at },
      isRefreshingTasks: false, isRefreshingTrackingConfig: false,
    });
    axios = wireAgentTransport(c, axios => {
    axios.interceptors.request.use((config: any) => {
      inFlightHttp++;
      config.signal = abort.signal;
      config.loadBegan = performance.now();
      const url = new URL(config.url);
      assert.equal(url.origin + '/api/v1', fixture.api, 'Never send load outside the isolated API');
      const endpoint = url.pathname.slice('/api/v1'.length);
      const operation = endpoint.endsWith('/heartbeats/replay') ? 'history' : endpoint.endsWith('/heartbeat') ? 'heartbeat'
        : endpoint.endsWith('/events') ? 'foreground' : endpoint.split('/').at(-1)!;
      config.loadOperation = operation;
      count(report.attempts, operation);
      if (config.method === 'get') count(report.read_attempts, operation);
      remember(index, endpoint, typeof config.data === 'string' ? JSON.parse(config.data) : config.data);
      return config;
    });
    axios.interceptors.response.use((response: any) => {
      inFlightHttp--;
      report.http_ms.push(performance.now() - response.config.loadBegan);
      const operation = response.config.loadOperation;
      if (response.config.method === 'get') {
        count(report.read_successes, operation);
        report.client_read_successes[index] ||= {};
        count(report.client_read_successes[index], operation);
      }
      if (response.data?.data?.ignored === true) count(report.errors, `retained:${response.data.data.ignore_reason}`);
      return response;
    }, (error: any) => {
      inFlightHttp--;
      const status = error.response?.status || error.code || 'network';
      count(report.errors, `${error.config?.loadOperation}:${status}`);
      if (status === 429) report.backpressure_responses++;
      else if (error.response) report.protocol_errors++;
      else report.raw_transport_failures++;
      if (error.code === 'ECONNABORTED') report.transport_deadlines++;
      return Promise.reject(error);
    });
    });
    axios.interceptors.response.use(undefined, (error: any) => {
      if (!error.response) report.unrecovered_transport_failures++;
      return Promise.reject(error);
    });
    moduleSource(c, 'electron/services/runtimePolicies.ts');
    moduleSource(c, 'electron/services/pendingSyncPolicy.ts');
    moduleSource(c, 'electron/services/sessionSnapshotGuard.ts');
    moduleSource(c, 'electron/services/trackingStatusReconcile.ts');
    sourceFunctions(c, 'electron/services/idlePolicy.ts', 'shouldWaitForInputBeforeRestart');
    moduleSource(c, 'electron/services/coalescedRefresh.ts');
    sourceFunctions(c, 'electron/services/agentApi.ts', 'getAuthHeaders', 'sendHeartbeat', 'sendActivityEvent', 'sendQueuedRequest', 'replayHeartbeatHistory');
    functions(c, 'currentTimezone', 'localDateKey', 'heartbeatTickOnce', 'heartbeatTick', 'uploadForegroundActivitySegment',
      'syncRetainedHeartbeatHistory', 'syncPendingQueuesOnce', 'syncPendingQueues', 'requestImmediateQueueSync');
    c.activeCounterDate = c.localDateKey();
    const originalEnqueue = c.enqueuePendingEvent;
    c.enqueuePendingEvent = (value: any) => { remember(index, value.endpoint, value.payload); originalEnqueue(value); };
    c.setPendingSyncListener(() => c.requestImmediateQueueSync());
    const read = async (endpoint: string) => (await axios.get(`${fixture.api}/agent/${endpoint}`, { headers: c.getAuthHeaders() })).data.data;
    c.refreshWorkedTodayTotal = c.createCoalescedRefresh(async () => { try { await read('summary'); } catch { /* Real refresh preserves previous successful state. */ } });
    c.refreshTrackingConfig = async () => {
      if (c.isRefreshingTrackingConfig) return;
      c.isRefreshingTrackingConfig = true;
      try { await read('config'); c.lastMetadataRefreshAt = Date.now(); } catch { /* Same next-refresh recovery boundary as main. */ }
      finally { c.isRefreshingTrackingConfig = false; }
    };
    c.refreshTasks = async () => {
      if (c.isRefreshingTasks) return;
      c.isRefreshingTasks = true;
      try { await Promise.all([read('tasks'), read('projects')]); } catch { /* Preserve last success. */ }
      finally { c.isRefreshingTasks = false; }
    };
    contexts.push(c);
  }
  const reconnectAt = Date.now();
  await Promise.all(contexts.map(async c => { await c.heartbeatTick({ refreshMetadata: false }); report.reconnect_ms.push(Date.now() - reconnectAt); }));
  report.reconnect = { milliseconds: Date.now() - reconnectAt, ...queueCounts() };
  const began = Date.now();
  const stopAt = began + seconds * 1000;
  for (let index = 0; index < contexts.length; index++) {
    const c = contexts[index];
    // Fixed distinct phases distribute ordinary periodic work; reconnect above is simultaneous.
    const phase = index * 60000 / users;
    c.lastFullSummaryRefreshAt = began - phase;
    c.lastMetadataRefreshAt = began - phase;
    for (let at = began + index * 10000 / users; at < stopAt; at += 10000) {
      timers.push(setTimeout(() => { if (observing) { report.timer_lag_ms.push(Math.max(0, Date.now() - at)); report.timer_ticks++; track(c.heartbeatTick()); } }, Math.max(0, at - Date.now())));
    }
    for (let at = began + phase; at < stopAt; at += 60000) {
      timers.push(setTimeout(() => {
        if (!observing) return;
        report.foreground_observations++;
        const now = Date.now();
        track(c.uploadForegroundActivitySegment({ sessionId: c.currentSessionId, owner: c.activeSyncOwner(),
          startedAt: now - 15000, lastObservedAt: now, applicationName: 'Synthetic editor', processName: 'synthetic-editor', siteDomain: null }, now));
      }, Math.max(0, at - Date.now())));
    }
    timers.push(setInterval(() => { track(c.syncPendingQueues()); }, 15000));
  }
  while (Date.now() < stopAt) {
    await new Promise(resolve => setTimeout(resolve, Math.min(10000, stopAt - Date.now())));
    console.log(JSON.stringify({ elapsed_seconds: Math.round((Date.now() - began) / 1000), ticks: report.timer_ticks, attempts: report.attempts, queues: queueCounts(), http_p95_ms: percentile(report.http_ms, .95) }));
  }
  observing = false;
  report.end_of_observation_queues = queueCounts();
  const drainBegan = Date.now();
  const drainUntil = drainBegan + graceSeconds * 1000;
  const proofRequested = new Set<number>();
  while (Date.now() < drainUntil) {
    const queues = queueCounts();
    if (queues.pending === 0 && queues.ignored === 0 && tasks.size === 0 && inFlightHttp === 0 && contexts.every(c => !c.pendingQueueSyncPromise && !c.isRefreshingTasks && !c.isRefreshingTrackingConfig)) break;
    // One newer checkpoint per affected client can confirm retained bounds.
    // The real queue keeps its existing 15-second timer and Retry-After wakeup;
    // recovery must not generate a new 67-request burst every polling second.
    for (let index = 0; index < contexts.length; index++) {
      const c = contexts[index];
      if (c.getOwnedIgnoredHeartbeats(c.currentSessionId, 1).length && !proofRequested.has(index)) {
        proofRequested.add(index);
        track(c.heartbeatTick({ refreshMetadata: false }));
      }
    }
    await new Promise(resolve => setTimeout(resolve, 1000));
  }
  report.confirming_checkpoints = proofRequested.size;
  report.drain_ms = Date.now() - drainBegan;
  report.final_queues = queueCounts();
  report.observations = observed.size;
  report.live_heartbeats = [...observed.values()].filter(row => row.event_type === 'heartbeat').length;
  report.coalesced_timer_callbacks = users + report.timer_ticks + report.confirming_checkpoints - report.live_heartbeats;
  const oraclePath = path.join(RUNTIME_DIR, 'desktop-client-oracle-private.json');
  const requiredCounters = Object.fromEntries(contexts.map((_, index) => {
    const lastCapture = began + (seconds / 10 - 1) * 10000 + index * 10000 / users;
    return [fixture.users[index].session_id, fixture.users[index].active_seconds
      + Math.max(0, Math.floor((lastCapture - Date.parse(fixture.seeded_at)) / 1000))];
  }));
  fs.writeFileSync(oraclePath, JSON.stringify({ company_id: fixture.company_id, records: [...observed.values()], required_counters: requiredCounters }));
  report.database_oracle = JSON.parse(execFileSync(PYTHON, [path.join(E2E_DIR, 'seed', 'verify_desktop_load.py'), oraclePath],
    { cwd: RUNTIME_DIR, env: backendEnv(loadSecrets()), encoding: 'utf8', windowsHide: true }));
  report.http_p95_ms = percentile(report.http_ms, .95);
  report.http_p99_ms = percentile(report.http_ms, .99);
  report.timer_lag_p95_ms = percentile(report.timer_lag_ms, .95);
  delete report.timer_lag_ms;
  delete report.http_ms;
  report.reconnect_p95_ms = percentile(report.reconnect_ms, .95);
  delete report.reconnect_ms;
  report.transport_totals = contexts.reduce((totals, c) => {
    const stats = c.getNetworkStats();
    for (const key of ['requests', 'failures', 'retries', 'recoveredByRetry']) totals[key] = (totals[key] || 0) + stats[key];
    return totals;
  }, {});
  report.status = 'failed';
  report.finished_at = new Date().toISOString();
  fs.writeFileSync(output, JSON.stringify(report, null, 2));
  assert.equal(report.timer_ticks, users * seconds / 10, 'Every planned timer capture must run');
  assert.ok(report.timer_lag_p95_ms < 500, 'The generator must keep its planned ten-second capture cadence');
  assert.equal(report.foreground_observations, Math.ceil(users * seconds / 60));
  assert.deepEqual(report.final_queues, { pending: 0, ignored: 0 }, 'Finite grace must drain all actual durable evidence');
  assert.equal(report.protocol_errors, 0, 'Unexpected HTTP/network errors stay visible');
  assert.equal(inFlightHttp, 0);
  assert.equal(report.unrecovered_transport_failures, 0, 'Exhausted real transport retries fail the run');
  assert.equal(report.asynchronous_errors, 0);
  assert.equal(report.database_oracle.missing, 0, 'HTTP success alone is not proof of persisted facts');
  assert.equal(report.database_oracle.scope_or_payload_mismatch, 0);
  assert.equal(report.database_oracle.counter_shortfall, 0);
  if (seconds >= 120) {
    for (let index = 0; index < users; index++) {
      for (const operation of ['summary', 'config', 'tasks', 'projects']) {
        assert.ok(report.client_read_successes[index]?.[operation] >= 1, `Client ${index} requires a successful ${operation} refresh`);
      }
    }
  }
  assert.ok(report.database_oracle.observed_to_persisted_p95_ms < 15000);
  assert.ok(report.database_oracle.observed_to_persisted_p99_ms < 60000);
  assert.ok(report.reconnect_p95_ms < 15000);
  report.status = 'passed';
  fs.writeFileSync(output, JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
} finally {
  observing = false;
  for (const timer of timers) clearTimeout(timer);
  for (const c of contexts) {
    c.runtimeStatus.enrolled = false;
    c.queueBackpressure.clear();
    if (c.immediateQueueSyncTimer) clearTimeout(c.immediateQueueSyncTimer);
    for (const agent of c.loadAgents) agent.destroy();
  }
  abort.abort();
  await Promise.allSettled([...tasks]);
  cleanupTemporaryDirectories();
}
