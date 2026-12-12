import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import { lookup } from 'node:dns';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import { evaluate, moduleSource, sourceFunctions } from './mainHarness.ts';

const require = createRequire(import.meta.url);
const source = fs.readFileSync(new URL('../../electron/services/agentApi.ts', import.meta.url), 'utf8');
const start = source.indexOf('const FAST_TIMEOUT_MS');
const interceptor = source.indexOf('axios.interceptors.response.use(');
const end = source.indexOf('type ApiSuccess<');
assert.ok(start >= 0 && interceptor > start && end > interceptor);

/** Load the actual API transport setup, policies and interceptor, not copies. */
export function wireAgentTransport(c: any, beforeResponseInterceptors?: (axios: any) => void) {
  c.axiosLibrary ||= require('axios');
  c.http = http; c.https = https; c.lookup = lookup; c.URL = URL;
  c.observeServerTime ||= () => {};
  moduleSource(c, 'electron/services/httpRetryPolicy.ts');
  moduleSource(c, 'electron/services/busyReadRetryPolicy.ts');
  sourceFunctions(c, 'electron/services/transportLookup.ts', 'createTransportLookup');
  evaluate(c, source.slice(start, interceptor));
  evaluate(c, 'globalThis.loadAxios = axios; globalThis.loadAgents = [pooledHttp, pooledHttps, freshHttp, freshHttps];');
  c.loadAxios.isAxiosError = require('axios').isAxiosError;
  beforeResponseInterceptors?.(c.loadAxios);
  evaluate(c, source.slice(interceptor, end));
  return c.loadAxios;
}
