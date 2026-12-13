import path from "node:path";
import { execFileSync } from "node:child_process";
import { E2E_DIR, PYTHON, RUNTIME_DIR, backendEnv } from "./env.ts";
import { loadSecrets } from "./stack.ts";

// The browser stack switches the assessment features on; the in-process
// Postgres contract tests set their own flags and expect the defaults (off).
const env: Record<string, string | undefined> = {
  ...backendEnv(loadSecrets()),
  KHALIDUO_PG_REPORT: process.env.KHALIDUO_PG_REPORT,
};
for (const flag of [
  "ASSESSMENTS_ENABLED",
  "CANDIDATES_ENABLED",
  "HCI_COLLECTION_ENABLED",
  "HCI_CONFIDENTIAL_COLLECTION_ENABLED",
]) {
  delete env[flag];
}

execFileSync(PYTHON, [path.join(E2E_DIR, "tools/postgres_contracts.py"), ...process.argv.slice(2)], {
  cwd: RUNTIME_DIR,
  env,
  stdio: "inherit", windowsHide: true,
});
