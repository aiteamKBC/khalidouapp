import { serverBusyRetryDelayMs } from './serverBackpressure.js';

const READ_PATHS = new Set([
  '/api/v1/agent/summary', '/api/v1/agent/time-summary/today',
  '/api/v1/agent/tasks', '/api/v1/agent/tasks/recent',
]);

/** Two scoped display retries; never turn a busy read into recording cooldown. */
export function busyReadRetryDelayMs(options: {
  error: unknown; method?: string; url?: string; retries: number;
  identityCurrent: boolean; wallNow: number; random?: () => number;
}): number | null {
  const response = (options.error as { response?: { status?: number; data?: { error?: { code?: string } } } } | null)?.response;
  if (!options.identityCurrent || options.retries >= 2 || options.method?.toLowerCase() !== 'get'
      || response?.status !== 429 || response.data?.error?.code !== 'AGENT_READ_BUSY') return null;
  try { if (!READ_PATHS.has(new URL(options.url || '').pathname)) return null; }
  catch { return null; }
  const delay = serverBusyRetryDelayMs(options.error, options.wallNow, options.random);
  // Long requested waits fall back to the normal scheduled refresh. Never
  // shorten Retry-After or keep a refresh promise pending for an unbounded time.
  return delay !== null && delay <= 30000 ? delay : null;
}
