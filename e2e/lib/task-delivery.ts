// Enable the opt-in workflow only after ordinary regression/load scenarios.
// startBackend uses backendEnv's existing loopback/disposable-database guard.
import { killRecorded, loadSecrets, startBackend } from "./stack.ts";

process.env.KHALIDUO_E2E_TASK_POINTS = "true";
killRecorded(["backend"]);
await startBackend(loadSecrets());
