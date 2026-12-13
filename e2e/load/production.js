// Opt-in mature-history workload. The baseline replay soak remains tracking.js.
import http from 'k6/http';
import { check, sleep } from 'k6';
import exec from 'k6/execution';
import { SharedArray } from 'k6/data';
import { Counter, Rate, Trend } from 'k6/metrics';
import { portLayout } from '../lib/port-layout.mjs';

const fixture = JSON.parse(open(__ENV.KHALIDUO_LOAD_FIXTURE));
const ports = portLayout(__ENV.KHALIDUO_E2E_PORT_OFFSET || '0');
if (fixture.api !== `http://127.0.0.1:${ports.api}/api/v1` || fixture.scenario !== 'production') {
  throw new Error('Production-shaped load requires the isolated synthetic production fixture');
}
const users = new SharedArray('mature synthetic devices', () => fixture.users);
if (!users.length || users.length > 100 || users.some(user => !user.session_id || !user.token)) {
  throw new Error('Every synthetic device requires its own pre-seeded session and token');
}
const reconnect = __ENV.KHALIDUO_LOAD_PHASE === 'reconnect';
const duration = __ENV.KHALIDUO_LOAD_DURATION || '90s';
if (!/^\d+(s|m)$/.test(duration)) throw new Error('KHALIDUO_LOAD_DURATION must use whole seconds or minutes');
const seconds = Number(duration.slice(0, -1)) * (duration.endsWith('m') ? 60 : 1);
if (seconds < 10 || seconds > 1800) throw new Error('Load duration must be between 10 seconds and 30 minutes');
if (seconds % 10) throw new Error('Load duration must be a multiple of ten seconds');
if (Date.now() + (seconds + 125) * 1000 >= Date.parse(fixture.hot_day_ends_at)) {
  throw new Error('Run this same-day load away from Cairo midnight; date rollover has separate correctness contracts');
}

http.setResponseCallback(http.expectedStatuses(200, 429));
const logicalLatency = new Trend('logical_request_ms', true);
const completed = new Rate('logical_completion');
const busy = new Rate('ingestion_backpressure');
const deadlines = new Rate('attempt_deadline_exceeded');
const retries = new Counter('ingestion_retries');
const historical = new Counter('historical_observations_replayed');
const checkpoints = new Counter('completed_checkpoints');
const metadataBundles = new Counter('completed_metadata_bundles');
const foregroundEvents = new Counter('completed_foreground_events');
const concurrency = Math.min(200, Math.max(12, users.length * 2));
export const options = {
  scenarios: reconnect ? {
    reconnect: { executor: 'per-vu-iterations', exec: 'reconnectWave', vus: users.length,
      iterations: 1, maxDuration: '120s', gracefulStop: '5s' },
  } : {
    checkpoints: { executor: 'constant-arrival-rate', exec: 'observe', rate: users.length,
      timeUnit: '10s', duration, preAllocatedVUs: concurrency, maxVUs: concurrency, gracefulStop: '120s' },
    metadata: { executor: 'constant-arrival-rate', exec: 'metadata', rate: users.length,
      timeUnit: '60s', duration, preAllocatedVUs: concurrency, maxVUs: concurrency, gracefulStop: '120s' },
    foreground: { executor: 'constant-arrival-rate', exec: 'foreground', rate: users.length,
      timeUnit: '60s', duration, preAllocatedVUs: concurrency, maxVUs: concurrency, gracefulStop: '120s' },
  },
  thresholds: {
    dropped_iterations: ['count==0'],
    checks: ['rate==1'],
    logical_completion: ['rate==1'],
    logical_request_ms: ['p(95)<15000', 'p(99)<60000'],
    // A deliberate reconnect wave can get 429s. They remain separately visible;
    // only completed observations count as success, never merely a 429 response.
    http_req_failed: ['rate==0'],
    completed_checkpoints: [`count==${reconnect ? users.length : users.length * seconds / 10}`],
    ...(!reconnect ? {
      completed_metadata_bundles: [`count==${Math.ceil(users.length * seconds / 60)}`],
      completed_foreground_events: [`count==${Math.ceil(users.length * seconds / 60)}`],
    } : {}),
  },
  tags: { load_profile: 'production-shaped', load_phase: reconnect ? 'reconnect' : 'steady' },
};

const uuid = () => 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
  const value = Math.floor(Math.random() * 16);
  return (c === 'x' ? value : ((value & 3) | 8)).toString(16);
});
const userForArrival = () => users[exec.scenario.iterationInTest % users.length];
const data = response => {
  try { return response.json('data'); } catch { return null; }
};
const params = (user, name) => ({
  headers: { authorization: `Bearer ${user.token}`, 'content-type': 'application/json' },
  timeout: '6s', tags: { name },
});

function retryAfter(response, attempt) {
  const header = response.headers['Retry-After'];
  const value = header == null ? 2 : Number(header);
  const seconds = Number.isFinite(value) ? value : (Date.parse(header) - Date.now()) / 1000;
  // Retry-After is a lower bound. Preserve the same body/identifier across all
  // retries, and stop after the finite attempt budget instead of hiding a backlog.
  return Math.max(Number.isFinite(seconds) ? Math.max(0, seconds) : 2, Math.min(8, 2 ** attempt)) + Math.random();
}

const recoverable = response => response.status === 429 || response.status === 503 || response.status === 0;

function request(method, endpoint, body, user, name, accepts = r => r.status === 200, initial = null) {
  const began = initial?.startedAt ?? Date.now();
  const encoded = body == null ? null : JSON.stringify(body);
  let response;
  for (let attempt = 0; attempt < 8; attempt++) {
    response = attempt === 0 && initial ? initial.response
      : http.request(method, `${fixture.api}/agent${endpoint}`, encoded, params(user, name));
    busy.add(response.status === 429, { operation: name });
    deadlines.add(response.error_code === 1050, { operation: name });
    if (!recoverable(response) || attempt === 7) break;
    retries.add(1, { operation: name });
    sleep(retryAfter(response, attempt));
  }
  const success = accepts(response);
  completed.add(success, { operation: name });
  logicalLatency.add(Date.now() - began, { operation: name });
  check(success, { [`${name} completes within the retry budget`]: value => value === true });
  return response;
}

function observation(user) {
  return {
    event_id: uuid(), timestamp: new Date().toISOString(), status: 'active',
    active_seconds: user.active_seconds + Math.max(0, Math.floor((Date.now() - Date.parse(fixture.seeded_at)) / 1000)),
    idle_seconds: user.idle_seconds, agent_version: '9.9.9', timezone: 'Africa/Cairo',
    state_snapshot: { schema_version: 1, session_id: user.session_id,
      manual_pause_active: false, screen_locked: false, system_sleeping: false },
    sync_health: { database_ready: true, pending_events: 0, pending_screenshots: 0,
      pending_sessions: 0, retained_records: 0 },
    input_integrity: { sensor: 'windows_low_level_input', sensor_available: true,
      observed_seconds: 10, real_mouse_events: 8, real_keyboard_events: 4,
      injected_mouse_events: 0, injected_keyboard_events: 0 },
  };
}

function deliver(user, payload) {
  const response = request('POST', `/sessions/${user.session_id}/heartbeat`, payload, user, 'heartbeat', r => {
    const result = data(r);
    return r.status === 200 && result?.session?.id === user.session_id &&
      (result.ignored === true || result.session.active_seconds >= payload.active_seconds);
  });
  const result = data(response);
  if (response.status !== 200 || !result) return;
  if (result.ignored === true) {
    // A later observation can overtake a timed-out attempt. Match the real
    // retained-history path rather than declaring ignored evidence delivered.
    const replay = request('POST', `/sessions/${user.session_id}/heartbeats/replay`,
      { heartbeats: [payload] }, user, 'history-replay', r =>
        r.status === 200 && data(r)?.accepted_event_ids?.includes(payload.event_id));
    if (!data(replay)?.accepted_event_ids?.includes(payload.event_id)) return;
    historical.add(1);
  }
  checkpoints.add(1);
}

export function observe() {
  if (exec.scenario.iterationInTest >= users.length * seconds / 10) return;
  const user = userForArrival();
  deliver(user, observation(user));
}

export function reconnectWave() {
  const user = users[exec.vu.idInTest - 1];
  const payload = observation(user);
  deliver(user, payload);
  request('POST', `/sessions/${user.session_id}/heartbeat`, payload, user, 'duplicate-heartbeat', r =>
    r.status === 200 && data(r)?.duplicate === true && data(r)?.session?.id === user.session_id);
}

export function foreground() {
  if (exec.scenario.iterationInTest >= Math.ceil(users.length * seconds / 60)) return;
  const user = userForArrival();
  const at = new Date().toISOString();
  const response = request('POST', `/sessions/${user.session_id}/events`, {
    event_id: uuid(), event_type: 'foreground_activity', event_timestamp: at,
    payload: { process_name: 'synthetic-load', application_name: 'Synthetic load application',
      started_at: new Date(Date.now() - 1000).toISOString(), ended_at: at, duration_seconds: 1 },
  }, user, 'foreground-event', r => r.status === 200 && data(r)?.ignored !== true && Boolean(data(r)?.event_id));
  if (response.status === 200 && data(response)?.ignored !== true && data(response)?.event_id) foregroundEvents.add(1);
}

export function metadata() {
  if (exec.scenario.iterationInTest >= Math.ceil(users.length * seconds / 60)) return;
  const user = userForArrival();
  // The same periodic metadata bundle as the agent. These reads overlap live
  // observations because they run on their own arrival schedule. Summary is
  // followed by simultaneous config/tasks/projects, including their original
  // responses in the per-call retry/deadline/completion accounting exactly once.
  const summary = request('GET', '/summary', null, user, 'summary');
  const endpoints = ['/config', '/tasks', '/projects'];
  const startedAt = Date.now();
  const first = http.batch(endpoints.map(endpoint => ({
    method: 'GET', url: `${fixture.api}/agent${endpoint}`, params: params(user, endpoint.slice(1)),
  })));
  const responses = [];
  // Account for successful initial responses before a failed peer enters its
  // retry wait. Logical timings include the batch wait conservatively; actual
  // HTTP durations still describe each individual attempt.
  const order = endpoints.map((_, index) => index).sort((a, b) => Number(recoverable(first[a])) - Number(recoverable(first[b])));
  for (const index of order) {
    responses[index] = request('GET', endpoints[index], null, user, endpoints[index].slice(1), undefined,
      { response: first[index], startedAt });
  }
  if (summary.status === 200 && responses.every(response => response.status === 200)) metadataBundles.add(1);
}
