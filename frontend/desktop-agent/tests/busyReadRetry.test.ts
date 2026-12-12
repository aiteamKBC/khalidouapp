import assert from 'node:assert/strict';
import test from 'node:test';
import axios, { AxiosError } from 'axios';
import { context, moduleSource, sourceFunctions } from './support/mainHarness.ts';
import { wireAgentTransport } from './support/transportHarness.ts';
const policyContext: any = context({ URL });
moduleSource(policyContext, 'electron/services/busyReadRetryPolicy.ts');
const busyReadRetryDelayMs = policyContext.busyReadRetryDelayMs;

const busy = { response: { status: 429, data: { error: { code: 'AGENT_READ_BUSY' } }, headers: { 'retry-after': '2' } } };
const policy = (extra = {}) => busyReadRetryDelayMs({ error: busy, method: 'get', url: 'https://example.test/api/v1/agent/summary', retries: 0,
  identityCurrent: true, wallNow: 100000, random: () => 0, ...extra });

for (const endpoint of ['summary', 'time-summary/today', 'tasks', 'tasks/recent']) {
  test(`busy ${endpoint} has two bounded retries respecting server minimum and jitter`, () => {
    assert.equal(policy({ url: `https://example.test/api/v1/agent/${endpoint}` }), 2500);
    assert.equal(policy({ retries: 1, random: () => 1 }), 3500);
    assert.equal(policy({ retries: 2 }), null);
  });
}

test('other statuses, endpoints, methods, identities and long server waits do not retry', () => {
  for (const extra of [{ method: 'post' }, { identityCurrent: false }, { url: 'bad-url' },
    { url: 'https://example.test/api/v1/agent/config' },
    { error: { response: { status: 429, data: { error: { code: 'AGENT_INGESTION_BUSY' } } } } },
    { error: { response: { status: 403 } } },
    { error: { response: { ...busy.response, headers: { 'retry-after': '120' } } } }]) assert.equal(policy(extra), null);
});

function setup(outcomes: string[], duringWait?: (c: any) => void) {
  const calls: any[] = [], waits: number[] = [];
  let c: any;
  c = context({
    axiosLibrary: { create: (configuration: any) => axios.create({ ...configuration, adapter: async (config: any) => {
      calls.push({ authorization: config.headers.Authorization, busyRetries: config.__busyReadRetries || 0, transportRetries: config.__retryCount || 0 });
      const outcome = outcomes.shift() || 'success';
      if (outcome === 'reset') throw new AxiosError('synthetic reset', 'ECONNRESET', config);
      if (outcome === 'busy') throw new AxiosError('synthetic busy', 'ERR_BAD_REQUEST', config, undefined,
        { status: 429, data: busy.response.data, headers: busy.response.headers, config, statusText: 'busy' });
      return { status: 200, data: { data: { marker: 'fresh' } }, headers: {}, config, statusText: 'OK' };
    } }) },
    getApiBaseUrl: () => 'https://example.test/api/v1',
    setTimeout: (callback: () => void, ms: number) => {
      waits.push(ms);
      queueMicrotask(() => { duringWait?.(c); callback(); });
      return 0;
    },
  });
  c.Math = Object.assign(Object.create(Math), { random: () => 0 });
  wireAgentTransport(c);
  sourceFunctions(c, 'electron/services/agentApi.ts', 'getAuthHeaders', 'getAgentSummary');
  return { c, calls, waits, close: () => c.loadAgents.forEach((agent: any) => agent.destroy()) };
}

test('actual interceptor retries busy display reads twice with unchanged credentials', async () => {
  const h = setup(['busy', 'busy', 'success']);
  try {
    assert.deepEqual(await h.c.getAgentSummary(), { marker: 'fresh' });
    assert.deepEqual(h.waits, [2500, 2500]);
    assert.deepEqual(h.calls.map(row => row.busyRetries), [0, 1, 2]);
    assert.ok(h.calls.every(row => row.authorization === 'Bearer synthetic-device-token'));
  } finally { h.close(); }
});

test('actual interceptor stops after the bounded busy budget', async () => {
  const h = setup(['busy', 'busy', 'busy', 'success']);
  try {
    await assert.rejects(h.c.getAgentSummary(), (error: any) => error.response?.status === 429);
    assert.equal(h.calls.length, 3);
    assert.equal(h.waits.length, 2);
  } finally { h.close(); }
});

for (const changed of ['token', 'owner']) {
  test(`${changed} change during Retry-After cancels the old display retry`, async () => {
    const h = setup(['busy', 'success'], c => {
      if (changed === 'token') c.getDeviceToken = () => 'new-owner-token';
      else c.loadIdentity = () => ({ companyId: 'other-company', employeeId: 'other-employee', deviceId: 'other-device' });
    });
    try {
      await assert.rejects(h.c.getAgentSummary(), (error: any) => error.response?.status === 429);
      assert.equal(h.calls.length, 1);
    } finally { h.close(); }
  });
}

test('transport and display budgets are independent and finite in the actual interceptor', async () => {
  const h = setup(['reset', 'busy', 'reset', 'busy', 'success']);
  try {
    assert.deepEqual(await h.c.getAgentSummary(), { marker: 'fresh' });
    assert.equal(h.calls.length, 5);
    assert.deepEqual(h.waits, [350, 2500, 350, 2500]);
    assert.equal(h.c.getNetworkStats().retries, 2);
  } finally { h.close(); }
});
