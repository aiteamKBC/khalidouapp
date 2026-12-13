/** Exercise retention through the real production builder and Node static server. */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawn, spawnSync } from "node:child_process";
import { createServer } from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import { randomBytes } from "node:crypto";
import { API_URL } from "../lib/env.ts";

const root = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);
const report = path.resolve(process.argv[2]);
const python = path.resolve(process.argv[3]);
assert(report.startsWith(path.join(root, "test-reports") + path.sep));
const fixture = path.join(report, "web-asset-build");
assert(!fs.existsSync(fixture), "A fresh build contract directory is required");
const current = path.join(fixture, ".output");
const next = path.join(fixture, ".output.next-contract");
const old = new Map([
  [
    "khaliduo-old-route.js",
    "export { version } from './khaliduo-old-shared.js';",
  ],
  ["khaliduo-old-shared.js", "export const version = 'retained';"],
]);
fs.mkdirSync(path.join(current, "public/assets"), { recursive: true });
for (const [name, content] of old)
  fs.writeFileSync(path.join(current, "public/assets", name), content);
const env = {
  ...process.env,
  NODE_ENV: "production",
  NITRO_PRESET: "node-server",
  VITE_API_BASE_URL: API_URL,
  KHALIDUO_OUTPUT_DIR: next,
  KHALIDUO_BUILD_DIR: path.join(
    root,
    "frontend/admin-dashboard/node_modules",
    ".nitro-asset-contract-" + randomBytes(6).toString("hex"),
  ),
  KHALIDUO_PREVIOUS_WEB_OUTPUT: current,
  KHALIDUO_ASSET_PYTHON: python,
};
const npm =
  process.platform === "win32" ? process.env.ComSpec || "cmd.exe" : "npm";
const args =
  process.platform === "win32"
    ? ["/d", "/s", "/c", "npm.cmd run build"]
    : ["run", "build"];
const built = spawnSync(npm, args, {
  cwd: path.join(root, "frontend/admin-dashboard"),
  env,
  stdio: "inherit",
  windowsHide: true,
});
assert.equal(built.status, 0, "The production web build must succeed");
const manifest = JSON.parse(
  fs.readFileSync(path.join(next, "asset-generations.json"), "utf8"),
);
assert.equal(manifest.generations.length, 2);
for (const name of old.keys()) {
  assert(
    !manifest.generations[0].assets["assets/" + name],
    "Retained files cannot become the new build's original inventory",
  );
  assert(manifest.generations[1].assets["assets/" + name]);
}
const reservation = createServer();
await new Promise<void>((resolve) =>
  reservation.listen(0, "127.0.0.1", resolve),
);
const address = reservation.address();
assert(address && typeof address !== "string");
const port = address.port;
await new Promise<void>((resolve) => reservation.close(() => resolve()));
const server = spawn(process.execPath, [path.join(next, "server/index.mjs")], {
  cwd: fixture,
  env: {
    ...env,
    NITRO_HOST: "127.0.0.1",
    HOST: "127.0.0.1",
    PORT: String(port),
    NITRO_PORT: String(port),
  },
  stdio: ["ignore", "pipe", "pipe"],
  windowsHide: true,
});
let stopped = false;
let serverLog = "";
server.stdout.on("data", (chunk) => {
  serverLog = (serverLog + chunk).slice(-4000);
});
server.stderr.on("data", (chunk) => {
  serverLog = (serverLog + chunk).slice(-4000);
});
const closed = new Promise<void>((resolve) =>
  server.once("exit", () => {
    stopped = true;
    resolve();
  }),
);
let verified = 0;
try {
  for (const [name, contents] of old) {
    let response: Response | undefined;
    for (let attempt = 0; attempt < 100; attempt += 1) {
      if (stopped) throw new Error("Built server exited: " + serverLog);
      try {
        response = await fetch(`http://127.0.0.1:${port}/assets/${name}`, {
          signal: AbortSignal.timeout(1000),
        });
        break;
      } catch {
        await delay(100);
      }
    }
    assert(response, "The built server must start on loopback");
    assert.equal(
      response.status,
      200,
      "Nitro must register the retained public asset during compilation",
    );
    assert.equal(await response.text(), contents);
    verified += 1;
  }
} finally {
  if (!stopped) server.kill();
  await Promise.race([closed, delay(5000)]);
  if (!stopped) {
    server.kill("SIGKILL");
    await Promise.race([closed, delay(5000)]);
  }
  assert(stopped, "The owned web contract server must stop");
}
const result = {
  status: "passed",
  real_production_build: true,
  retained_assets_served_over_http: verified,
  original_inventory_preserved: true,
  server_stopped: stopped,
  production_services_contacted: false,
};
fs.writeFileSync(
  path.join(report, "web-asset-build.json"),
  JSON.stringify(result, null, 2),
);
console.log(JSON.stringify(result));
