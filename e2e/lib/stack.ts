import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { ownsWorkspaceCommand } from "./port-layout.mjs";
import {
  API_PORT,
  DB_PORT,
  OPENAI_STUB_PORT,
  PROXY_PORT,
  API_URL,
  BACKEND_DIR,
  REPO_DIR,
  DASHBOARD_DIR,
  E2E_DIR,
  PIDS_FILE,
  PYTHON,
  RUNTIME_DIR,
  SECRETS_FILE,
  SEED_FILE,
  WEB_PORT,
  WEB_URL,
  TOXIPROXY_API_PORT,
  TOXIPROXY_PORT,
  assertIsolated,
  backendEnv,
  readJson,
  type Secrets,
} from "./env.ts";

const COMPOSE_FILE = path.join(E2E_DIR, "docker-compose.e2e.yml");
const COMPOSE_PROJECT = "khaliduo-e2e-" + createHash("sha256").update(REPO_DIR).digest("hex").slice(0, 10) + "-" + DB_PORT;
const COMPOSE_ARGS = ["compose", "--project-name", COMPOSE_PROJECT, "-f", COMPOSE_FILE];
const COMPOSE_ENV = { ...process.env, KHALIDUO_E2E_DB_PORT: String(DB_PORT) };
const LOG_DIR = path.join(RUNTIME_DIR, "logs");
type RecordedProcess = number | { pid: number; startedAt: string | null };

export function windowsProcessStartTime(pid: number): string {
  if (!Number.isSafeInteger(pid) || pid <= 0) throw new Error("Invalid recorded PID");
  // Get-Process uses the process handle, not the WMI provider that can stall on
  // Windows CI. The immutable creation time also detects reuse of a stale PID.
  return execFileSync("powershell", ["-NoProfile", "-NonInteractive", "-Command",
    `$ErrorActionPreference='Stop'; $p=Get-Process -Id ${pid} -ErrorAction SilentlyContinue; if ($p) { $p.StartTime.ToUniversalTime().Ticks }; exit 0`],
    { encoding: "utf8", windowsHide: true, timeout: 10_000, stdio: ["ignore", "pipe", "pipe"] }).trim();
}

function log(message: string) {
  console.log(`[e2e] ${message}`);
}

export function freshRuntimeDir() {
  const resolved = path.resolve(RUNTIME_DIR);
  if (resolved !== path.join(path.resolve(E2E_DIR), ".runtime")) throw new Error("Invalid test runtime directory");
  fs.rmSync(RUNTIME_DIR, { recursive: true, force: true });
  for (const dir of [RUNTIME_DIR, LOG_DIR, path.join(RUNTIME_DIR, "screenshots"), path.join(RUNTIME_DIR, "no-updates")]) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

export function createSecrets(): Secrets {
  const secret = () => crypto.randomBytes(32).toString("hex");
  const secrets = { jwt: secret(), device: secret(), salary: secret() };
  fs.writeFileSync(SECRETS_FILE, JSON.stringify(secrets));
  return secrets;
}

export function loadSecrets(): Secrets {
  return readJson<Secrets>(SECRETS_FILE);
}

export function startDatabase() {
  if (process.env.E2E_DATABASE_PROVIDER === "native" || (process.platform === "win32" && process.env.E2E_DATABASE_PROVIDER !== "docker")) {
    const bin = path.join(E2E_DIR, ".tools", "postgres", "bin");
    const suffix = process.platform === "win32" ? ".exe" : "";
    const run = (name: string, args: string[]) => {
      // On Windows the postmaster inherits pipe handles from pg_ctl. Capturing
      // stdout with execFileSync then waits forever after pg_ctl itself exits.
      const output = fs.openSync(path.join(LOG_DIR, "postgres-tools.log"), "a");
      try { return execFileSync(path.join(bin, name + suffix), args, { windowsHide: true, stdio: ["ignore", output, output] }); }
      finally { fs.closeSync(output); }
    };
    if (!fs.existsSync(path.join(bin, "initdb" + suffix))) throw new Error("Run e2e/tools/setup.py --only postgres first");
    const data = path.join(RUNTIME_DIR, "postgres");
    run("initdb", ["-D", data, "-U", "khaliduo_e2e", "-A", "trust", "-E", "UTF8", "--no-locale"]);
    fs.writeFileSync(path.join(RUNTIME_DIR, "database-provider.json"), JSON.stringify({ provider: "native" }));
    // Thrown away after the run, so it need not survive a power cut. With fsync on, every DROP DATABASE first waits
    // until all files made since the last checkpoint are on the disk: minutes, on a spinning one.
    run("pg_ctl", ["-D", data, "-l", path.join(LOG_DIR, "postgres.log"), "-o", `-h 127.0.0.1 -p ${DB_PORT} -c shared_buffers=16MB -c max_connections=30 -c fsync=off -c log_lock_waits=on -c log_min_duration_statement=5000`, "-w", "start"]);
    // The reduced portable distribution has no createdb/psql client tools.
    execFileSync(PYTHON, ["-c", `import psycopg\nwith psycopg.connect(host='127.0.0.1', port=${DB_PORT}, user='khaliduo_e2e', dbname='postgres', autocommit=True) as conn:\n    conn.execute('CREATE DATABASE khaliduo_e2e')`], { cwd: RUNTIME_DIR, windowsHide: true, stdio: "inherit" });
    log("isolated portable PostgreSQL started on loopback only");
    return;
  }
  try {
    execFileSync("docker", ["info", "--format", "{{.ServerVersion}}"], { stdio: "ignore" });
  } catch {
    throw new Error("Docker is not running. Start Docker Desktop, then rerun the E2E suite.");
  }
  log("starting throwaway Postgres (docker compose, tmpfs)");
  execFileSync("docker", [...COMPOSE_ARGS, "up", "-d", "--wait", "--force-recreate"], {
    env: COMPOSE_ENV,
    stdio: "inherit",
  });
}

export function stopDatabase() {
  const marker = path.join(RUNTIME_DIR, "database-provider.json");
  if (fs.existsSync(marker) && readJson<{provider: string}>(marker).provider === "native") {
    const executable = path.join(E2E_DIR, ".tools", "postgres", "bin", process.platform === "win32" ? "pg_ctl.exe" : "pg_ctl");
    try { execFileSync(executable, ["-D", path.join(RUNTIME_DIR, "postgres"), "status"], { windowsHide: true, stdio: "ignore" }); }
    catch { fs.rmSync(marker); return; }
    execFileSync(executable, ["-D", path.join(RUNTIME_DIR, "postgres"), "-m", "fast", "-w", "stop"], { windowsHide: true, stdio: "pipe" });
    fs.rmSync(marker);
    return;
  }
  try {
    execFileSync("docker", [...COMPOSE_ARGS, "down", "-v", "--remove-orphans"], {
      env: COMPOSE_ENV,
      stdio: "inherit",
    });
  } catch {
    /* already gone */
  }
}

function runPython(args: string[], secrets: Secrets, extraEnv: NodeJS.ProcessEnv = {}) {
  execFileSync(PYTHON, args, {
    // cwd is RUNTIME_DIR, never backend/: pydantic-settings reads ".env" from
    // the working directory, and backend/.env is production.
    cwd: RUNTIME_DIR,
    env: { ...backendEnv(secrets), ...extraEnv },
    stdio: "inherit",
  });
}

export function migrate(secrets: Secrets) {
  log("alembic upgrade head");
  // backend/alembic.ini resolves script_location against the working directory,
  // so run a copy with absolute paths from RUNTIME_DIR.
  const ini = fs
    .readFileSync(path.join(BACKEND_DIR, "alembic.ini"), "utf-8")
    .replace(/^script_location = .*$/m, `script_location = ${path.join(BACKEND_DIR, "alembic")}`)
    .replace(/^prepend_sys_path = .*$/m, `prepend_sys_path = ${BACKEND_DIR}`);
  const iniPath = path.join(RUNTIME_DIR, "alembic.ini");
  fs.writeFileSync(iniPath, ini);
  runPython(["-m", "alembic", "-c", iniPath, "upgrade", "head"], secrets);
}

export function seed(secrets: Secrets) {
  log("seeding test company, admins, teams and employees");
  runPython([path.join(E2E_DIR, "seed", "seed_e2e.py")], secrets, { E2E_SEED_OUT: SEED_FILE });
  // Spec 024: two months of questionnaire answers by extra, invented people.
  if (process.env.E2E_QUESTIONNAIRES !== "0")
    runPython([path.join(E2E_DIR, "seed", "seed_questionnaires.py")], secrets, { E2E_SEED_OUT: SEED_FILE });
}

/** Spec 023: two houses and their work, added to the seed above. Uses the steps of the backend tests. */
export function seedHouses(secrets: Secrets) {
  log("adding auction houses");
  runPython([path.join(E2E_DIR, "seed", "seed_houses.py")], secrets, {
    E2E_SEED_OUT: SEED_FILE,
    PYTHONPATH: [BACKEND_DIR, path.join(BACKEND_DIR, "tests")].join(path.delimiter),
  });
}

function spawnLogged(name: string, command: string, args: string[], options: { cwd: string; env: NodeJS.ProcessEnv }): ChildProcess {
  const out = fs.openSync(path.join(LOG_DIR, `${name}.log`), "a");
  // Detached + unref: the servers outlive the launcher (lib/up.ts) and are
  // stopped explicitly by pid in killRecorded().
  const child = spawn(command, args, { ...options, stdio: ["ignore", out, out], windowsHide: true, detached: true });
  child.unref();
  fs.closeSync(out);
  const pids = fs.existsSync(PIDS_FILE) ? readJson<Record<string, RecordedProcess>>(PIDS_FILE) : {};
  const startedAt = process.platform === "win32" ? windowsProcessStartTime(child.pid!) : null;
  if (process.platform === "win32" && !startedAt) throw new Error(`${name} exited before its process identity was recorded`);
  pids[name] = { pid: child.pid!, startedAt };
  fs.writeFileSync(PIDS_FILE, JSON.stringify(pids));
  return child;
}

export async function waitForUrl(url: string, timeoutMs: number, name: string) {
  const deadline = Date.now() + timeoutMs;
  let lastError = "";
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url);
      if (response.status < 500) return;
      lastError = `HTTP ${response.status}`;
    } catch (error) {
      lastError = String(error);
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`${name} did not come up at ${url} within ${timeoutMs} ms (${lastError}). See e2e/.runtime/logs/${name}.log`);
}

export async function startBackend(secrets: Secrets) {
  log(`starting backend on ${API_URL}`);
  const environment = backendEnv(secrets);
  // Approved synthetic browser collection; the production default remains off.
  environment.HCI_COLLECTION_ENABLED = "true";
  environment.HCI_CONFIDENTIAL_COLLECTION_ENABLED = "true";
  const args = ["-m", "uvicorn", "app.main:app", "--app-dir", BACKEND_DIR, "--host", "127.0.0.1", "--port", String(API_PORT)];
  let executable = PYTHON;
  if (process.platform === "win32") {
    // A Windows venv's python.exe is a redirector, with a separate child
    // interpreter and job lifetime. Launch the interpreter itself so the PID
    // we record owns the API for its entire lifetime, including after up.ts exits.
    const python = JSON.parse(execFileSync(PYTHON, ["-c",
      "import json, sys, sysconfig; print(json.dumps({'executable': sys._base_executable, 'site': sysconfig.get_path('purelib')}))"],
      { cwd: RUNTIME_DIR, env: environment, encoding: "utf8", windowsHide: true, timeout: 10_000 }));
    executable = python.executable;
    args.splice(0, 2, "-S", "-c",
      "import runpy, site, sys; site.addsitedir(sys.argv.pop(1)); sys.argv[0] = 'uvicorn'; runpy.run_module('uvicorn', run_name='__main__')",
      python.site);
  }
  spawnLogged(
    "backend",
    executable,
    args,
    { cwd: RUNTIME_DIR, env: environment },
  );
  await waitForUrl(`${API_URL}/health`, 60_000, "backend");
}

export async function startProxy() {
  log(`starting switchable desktop proxy on :${PROXY_PORT}`);
  spawnLogged(
    "proxy",
    process.execPath,
    [path.join(E2E_DIR, "lib", "proxy-server.ts"), String(PROXY_PORT), String(TOXIPROXY_PORT)],
    { cwd: E2E_DIR, env: { PATH: process.env.PATH, SYSTEMROOT: process.env.SYSTEMROOT } },
  );
  await waitForUrl(`http://127.0.0.1:${PROXY_PORT}/__e2e/status`, 15_000, "proxy");
}

export async function startOpenAIStub() {
  log(`starting OpenAI stand-in on :${OPENAI_STUB_PORT}`);
  spawnLogged(
    "openai-stub",
    process.execPath,
    [path.join(E2E_DIR, "lib", "openai-stub.ts"), String(OPENAI_STUB_PORT)],
    { cwd: E2E_DIR, env: { PATH: process.env.PATH, SYSTEMROOT: process.env.SYSTEMROOT } },
  );
  await waitForUrl(`http://127.0.0.1:${OPENAI_STUB_PORT}/__e2e/status`, 15_000, "openai-stub");
}

export async function startToxiproxy() {
  const executable = path.join(E2E_DIR, ".tools", process.platform === "win32" ? "toxiproxy-server.exe" : "toxiproxy-server");
  if (!fs.existsSync(executable)) throw new Error("Run e2e/tools/setup.py --only toxiproxy first");
  spawnLogged("toxiproxy", executable, ["-host", "127.0.0.1", "-port", String(TOXIPROXY_API_PORT)], {
    cwd: E2E_DIR, env: { PATH: process.env.PATH, SYSTEMROOT: process.env.SYSTEMROOT },
  });
  await waitForUrl(`http://127.0.0.1:${TOXIPROXY_API_PORT}/version`, 15_000, "toxiproxy");
  const response = await fetch(`http://127.0.0.1:${TOXIPROXY_API_PORT}/proxies`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: "khaliduo-e2e", listen: `127.0.0.1:${TOXIPROXY_PORT}`, upstream: `127.0.0.1:${API_PORT}`, enabled: true }),
  });
  if (!response.ok) throw new Error(`Toxiproxy setup failed: ${response.status}`);
}

export async function startWebsite() {
  log(`starting website on ${WEB_URL}`);
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    // Existing variables win over the dashboard's .env files in Vite.
    VITE_API_BASE_URL: API_URL,
    BROWSER: "none",
  };
  assertIsolated({ VITE_API_BASE_URL: env.VITE_API_BASE_URL });
  if (process.env.E2E_WEB_MODE === "production") {
    const output = path.join(RUNTIME_DIR, "web-output");
    Object.assign(env, {
      NODE_ENV: "production", NITRO_PRESET: "node-server",
      KHALIDUO_OUTPUT_DIR: output,
      KHALIDUO_BUILD_DIR: path.join(DASHBOARD_DIR, "node_modules", ".nitro-e2e-fixture"),
      KHALIDUO_PREVIOUS_WEB_OUTPUT: "",
      HOST: "127.0.0.1", NITRO_HOST: "127.0.0.1",
      PORT: String(WEB_PORT), NITRO_PORT: String(WEB_PORT),
    });
    log("building isolated production web bundle");
    execFileSync(process.execPath, [path.join(DASHBOARD_DIR, "node_modules", "vite", "bin", "vite.js"), "build"], { cwd: DASHBOARD_DIR, env, stdio: "inherit", windowsHide: true, timeout: 180_000 });
    spawnLogged("website", process.execPath, [path.join(output, "server", "index.mjs")], { cwd: RUNTIME_DIR, env });
    await waitForUrl(`${WEB_URL}/login`, 120_000, "website");
    return;
  }
  spawnLogged(
    "website",
    process.execPath,
    [path.join(DASHBOARD_DIR, "node_modules", "vite", "bin", "vite.js"), "dev", "--host", "127.0.0.1", "--port", String(WEB_PORT), "--strictPort"],
    { cwd: DASHBOARD_DIR, env },
  );
  await waitForUrl(`${WEB_URL}/login`, 120_000, "website");
}

/**
 * Stops leftovers of an interrupted run whose pid file is gone: anything
 * listening on a test port whose command line belongs to this repo.
 */
export function killStrayServers() {
  if (process.platform !== "win32") return;
  // Native netstat avoids another WMI call for every port after the recorded
  // processes have already stopped. Query command lines only for actual strays.
  const ports = new Set([API_PORT, OPENAI_STUB_PORT, PROXY_PORT, WEB_PORT, TOXIPROXY_API_PORT, TOXIPROXY_PORT]);
  const listing = execFileSync("netstat", ["-ano", "-p", "tcp"],
    { encoding: "utf8", windowsHide: true, timeout: 10_000 });
  const found = new Set<number>();
  for (const line of listing.split(/\r?\n/)) {
    const fields = line.trim().split(/\s+/);
    if (fields[0] === "TCP" && fields[3] === "LISTENING" && ports.has(Number(fields[1].split(":").at(-1)))) {
      found.add(Number(fields[4]));
    }
  }
  for (const pid of found) {
    if (!Number.isSafeInteger(pid) || pid <= 0) throw new Error("Invalid listening PID");
    const script = `(Get-CimInstance Win32_Process -Filter 'ProcessId = ${pid}').CommandLine`;
    const commandLine = execFileSync("powershell", ["-NoProfile", "-NonInteractive", "-Command", script],
      { encoding: "utf8", windowsHide: true, timeout: 10_000, stdio: ["ignore", "pipe", "pipe"] }).trim();
    if (!ownsWorkspaceCommand(commandLine, REPO_DIR)) throw new Error(`Test port is held by another workspace (PID ${pid}); it was left untouched. Set KHALIDUO_E2E_PORT_OFFSET.`);
    execFileSync("taskkill", ["/PID", String(pid), "/T", "/F"], { stdio: "ignore", windowsHide: true, timeout: 10_000 });
    log(`stopped stray pid ${pid}`);
  }
}

export function killRecorded(only?: string[]) {
  if (!fs.existsSync(PIDS_FILE)) return;
  const pids = readJson<Record<string, RecordedProcess>>(PIDS_FILE);
  const failures: string[] = [];
  for (const [name, recorded] of Object.entries(pids)) {
    if (only && !only.includes(name)) continue;
    const pid = typeof recorded === "number" ? recorded : recorded.pid;
    try {
      if (!Number.isSafeInteger(pid) || pid <= 0) throw new Error("Invalid recorded PID");
      // A crashed run's PID can be reused by an unrelated app. Verify ownership
      // from the OS command line before stopping anything recorded on disk.
      if (process.platform === "win32") {
        const currentStart = windowsProcessStartTime(pid);
        if (!currentStart) continue;
        if (typeof recorded !== "number" && recorded.startedAt) {
          if (currentStart !== recorded.startedAt) { log(`left reused PID ${pid} untouched`); continue; }
        } else {
          // Compatibility with an old interrupted run's numeric PID file.
          const command = execFileSync("powershell", ["-NoProfile", "-NonInteractive", "-Command", `(Get-CimInstance Win32_Process -Filter 'ProcessId = ${pid}').CommandLine`],
            { encoding: "utf8", windowsHide: true, timeout: 10_000, stdio: ["ignore", "pipe", "pipe"] });
          if (!ownsWorkspaceCommand(command, REPO_DIR)) { log(`left unowned PID ${pid} untouched`); continue; }
        }
        execFileSync("taskkill", ["/PID", String(pid), "/T", "/F"], { stdio: "ignore", windowsHide: true, timeout: 10_000 });
      } else {
        let command: string;
        try { command = fs.readFileSync(`/proc/${pid}/cmdline`, "utf8"); }
        catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") continue; throw error; }
        if (!ownsWorkspaceCommand(command, REPO_DIR)) { log(`left unowned PID ${pid} untouched`); continue; }
        process.kill(-pid, "SIGTERM");
      }
      log(`stopped ${name} (pid ${pid})`);
    } catch (error) {
      failures.push(`${name}: ${String(error)}`);
    }
  }
  // Keep the evidence for another cleanup attempt instead of silently retiring
  // a PID record after a timeout or permission failure.
  if (failures.length) throw new Error(`Test process cleanup failed: ${failures.join("; ")}`);
  if (only) {
    for (const name of only) delete pids[name];
    fs.writeFileSync(PIDS_FILE, JSON.stringify(pids));
  } else fs.rmSync(PIDS_FILE, { force: true });
}
