import assert from "node:assert/strict";
import test from "node:test";
import { ownsWorkspaceCommand, portLayout } from "./port-layout.mjs";

test("test service offsets isolate all loopback ports without changing their roles", () => {
  const original = portLayout();
  const shifted = portLayout("1000");
  assert.equal(shifted.db, 56432);
  assert.equal(shifted.api, 9010);
  assert.equal(shifted.proxy, 9011);
  assert.equal(shifted.web, 6175);
  assert.equal(shifted.toxiproxyApi, 9477);
  assert.equal(shifted.toxiproxy, 9012);
  assert.equal(shifted.dead, 60999);
  for (const role of Object.keys(original).filter((key) => key !== "offset")) {
    assert.equal(shifted[role] - original[role], 1000);
  }
});

for (const invalid of ["-1", "5001", "0.5", "NaN", "", "1;stop"]) {
  test(`invalid test port offset is rejected: ${JSON.stringify(invalid)}`, () => {
    assert.throws(() => portLayout(invalid), /0 to 5000/);
  });
}

test("workspace command ownership refuses nested worktrees and prefix collisions", () => {
  const root = "E:\\Work Project";
  assert.equal(
    ownsWorkspaceCommand(
      'node "E:/Work Project/e2e/lib/proxy-server.ts"',
      root,
    ),
    true,
  );
  assert.equal(
    ownsWorkspaceCommand(
      'python -m uvicorn app.main:app --app-dir "E:\\Work Project\\backend"',
      root,
    ),
    true,
  );
  assert.equal(
    ownsWorkspaceCommand(
      'node "E:/Work Project/frontend/admin-dashboard/node_modules/vite/bin/vite.js"',
      root,
    ),
    true,
  );
  assert.equal(
    ownsWorkspaceCommand(
      'node "E:/Work Project/.local-dev/other/e2e/lib/proxy-server.ts"',
      root,
    ),
    false,
  );
  assert.equal(
    ownsWorkspaceCommand(
      'node "E:/Work Project Other/e2e/lib/proxy-server.ts"',
      root,
    ),
    false,
  );
  assert.equal(
    ownsWorkspaceCommand('node "E:/Work Project/e2e-foreign/server.js"', root),
    false,
  );
  assert.equal(ownsWorkspaceCommand("", root), false);
  assert.equal(
    ownsWorkspaceCommand(
      'node "E:/Work Project/e2e/other-worktree/e2e/lib/proxy-server.ts"',
      root,
    ),
    false,
  );
  assert.equal(
    ownsWorkspaceCommand(
      'node "E:/Work Project/frontend/admin-dashboard/.worktrees/other/e2e/lib/proxy-server.ts"',
      root,
    ),
    false,
  );
  assert.equal(
    ownsWorkspaceCommand(
      'python "E:/Work Project/backend/other-worktree/server.py"',
      root,
    ),
    false,
  );
  assert.equal(
    ownsWorkspaceCommand(
      "python\0-m\0uvicorn\0app.main:app\0--app-dir\0/work/backend\0",
      "/work",
    ),
    true,
  );
  assert.equal(
    ownsWorkspaceCommand("node /backup/work/e2e/lib/proxy-server.ts", "/work"),
    false,
  );
  assert.equal(
    ownsWorkspaceCommand("node /work/e2e/lib/proxy-server.ts", "/work"),
    true,
  );
});
