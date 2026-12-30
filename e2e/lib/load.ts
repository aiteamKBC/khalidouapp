import path from "node:path";
import fs from "node:fs";
import { execFileSync } from "node:child_process";
import { E2E_DIR, PYTHON, RUNTIME_DIR, backendEnv } from "./env.ts";
import { killRecorded, loadSecrets, startBackend } from "./stack.ts";

const fixture = path.join(RUNTIME_DIR, "load-fixture.json");
const scenario = process.env.KHALIDUO_LOAD_SCENARIO || "baseline";
if (!["baseline", "production"].includes(scenario)) throw new Error("Unknown load scenario; use baseline or production");
const loadEnv = {
  KHALIDUO_LOAD_FIXTURE: fixture,
  KHALIDUO_LOAD_SCENARIO: scenario,
  KHALIDUO_LOAD_USERS: process.env.KHALIDUO_LOAD_USERS || (scenario === "production" ? "67" : "20"),
  KHALIDUO_LOAD_HISTORY_DAYS: process.env.KHALIDUO_LOAD_HISTORY_DAYS || "1",
  KHALIDUO_LOAD_HISTORY_HOURS: process.env.KHALIDUO_LOAD_HISTORY_HOURS || "8",
};
const env = { ...backendEnv(loadSecrets()), ...loadEnv };
execFileSync(PYTHON, [path.join(E2E_DIR, "seed/seed_load.py")], { cwd: RUNTIME_DIR, env, stdio: "inherit", windowsHide: true });
const report = process.env.KHALIDUO_K6_REPORT || path.join(RUNTIME_DIR, "k6-summary.json");
const reportPath = path.parse(report);
const companionReport = (suffix: string) => path.join(reportPath.dir, `${reportPath.name}-${suffix}.json`);
function run(script: string, output: string, phase?: string) {
  execFileSync(path.join(E2E_DIR, ".tools", process.platform === "win32" ? "k6.exe" : "k6"), [
    "run", "--summary-export", output, path.join(E2E_DIR, "load", script),
  ], {
    cwd: E2E_DIR,
    env: { ...process.env, ...loadEnv, KHALIDUO_LOAD_PHASE: phase },
    stdio: "inherit", windowsHide: true,
  });
}
if (scenario === "production") {
  const seeded = JSON.parse(fs.readFileSync(fixture, "utf8"));
  const steadyVus = Math.min(200, Math.max(12, seeded.profile.devices * 2));
  // Record scale without copying fixture tokens into a shareable quality report.
  fs.writeFileSync(companionReport("profile"), JSON.stringify({
    scenario, ...seeded.profile, per_attempt_timeout_seconds: 6,
    duration: process.env.KHALIDUO_LOAD_DURATION || "90s",
    phases: ["simultaneous-reconnect", "open-arrival-mixed"],
    vu_allocation: {
      reconnect: { preallocated: seeded.profile.devices, max: seeded.profile.devices },
      steady: Object.fromEntries(["checkpoints", "metadata", "foreground"].map(name =>
        [name, { preallocated: steadyVus, max: steadyVus }])),
    },
  }, null, 2));
  // Every tracker also reads its tasks with the time spent on each, as in a company with auction houses.
  const houses = process.env.KHALIDUO_E2E_AUCTION_HOUSES;
  const restart = async (on: string | undefined) => {
    process.env.KHALIDUO_E2E_AUCTION_HOUSES = on ?? "false";
    killRecorded(["backend"]);
    await startBackend(loadSecrets());
  };
  await restart("true");
  // Completing the reconnect wave first avoids a synthetic newer-session race
  // between independent VU pools sharing a device. Its failures stop the gate.
  try {
    run("production.js", companionReport("reconnect"), "reconnect");
    run("production.js", report, "steady");
  } finally {
    await restart(houses);
  }
} else {
  run("tracking.js", report);
}
