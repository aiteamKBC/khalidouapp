/** Opt-in source-wired desktop delivery load on an already running isolated stack. */
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { E2E_DIR, PYTHON, RUNTIME_DIR, backendEnv } from './env.ts';
import { loadSecrets } from './stack.ts';

const fixture = path.join(RUNTIME_DIR, 'desktop-client-fixture-private.json');
const report = process.env.KHALIDUO_CLIENT_LOAD_REPORT || path.join(RUNTIME_DIR, 'desktop-clients-summary.json');
const users = process.env.KHALIDUO_LOAD_USERS || '67';
const environment = {
  ...backendEnv(loadSecrets()), KHALIDUO_LOAD_SCENARIO: 'production', KHALIDUO_LOAD_USERS: users,
  KHALIDUO_LOAD_HISTORY_DAYS: process.env.KHALIDUO_LOAD_HISTORY_DAYS || '1',
  KHALIDUO_LOAD_HISTORY_HOURS: process.env.KHALIDUO_LOAD_HISTORY_HOURS || '8',
  KHALIDUO_LOAD_FIXTURE: fixture,
};
execFileSync(PYTHON, [path.join(E2E_DIR, 'seed/seed_load.py')], {
  cwd: RUNTIME_DIR, env: environment, stdio: 'inherit', windowsHide: true,
});
execFileSync(process.execPath, [path.join(E2E_DIR, 'load/desktop-clients.ts')], {
  cwd: path.join(E2E_DIR, '..'),
  env: { ...process.env, KHALIDUO_LOAD_USERS: users, KHALIDUO_LOAD_FIXTURE: fixture, KHALIDUO_CLIENT_LOAD_REPORT: report },
  stdio: 'inherit', windowsHide: true,
});
