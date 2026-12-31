import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";
import { adminLoginDestination, adminLoginReturn } from "./admin-navigation.ts";
import { permissions, requiredPermissionForPath } from "./permissions.ts";

test("admin entry defaults to HR", () => {
  for (const value of [undefined, null, "", "/", 123]) {
    assert.equal(adminLoginDestination(value), "/dashboard");
  }
});

test("explicit HR return links preserve their path, query and anchor", () => {
  for (const path of ["/teams/team-123", "/profile", "/timesheets?date=2026-12-08#summary"]) {
    assert.equal(adminLoginDestination(path), path);
  }
});

test("auction house links survive sign-in", () => {
  const path = "/auction-houses/house-1?task=task-1";
  assert.equal(adminLoginDestination(path), path);
});

test("login returns cannot leave the app or loop through authentication/employee routes", () => {
  for (const value of [
    "https://example.org",
    "//example.org",
    "/\\example.org",
    "/dashboard\\evil",
    "\n/dashboard",
    "/login",
    "/login?redirect=/hci",
    "/app/",
    "/employee",
    "/api/v1/auth/me",
    "/unknown",
    "/dashboard/../../login",
    "/dashboard/../../app/",
  ]) {
    assert.equal(adminLoginDestination(value), "/dashboard", value);
  }
});

test("retired workspace and HCI returns open HR without preserving HCI state", () => {
  for (const path of [
    "/workspace",
    "/workspace?next=/hci",
    "/hci",
    "/hci/",
    "/hci/content/version-123?edit=1#keys",
    "/dashboard/../hci",
  ])
    assert.equal(adminLoginDestination(path), "/dashboard", path);
});

test("accounts without dashboard access default to their HR profile", () => {
  for (const path of [undefined, "/", "/workspace", "/hci", "//example.org"])
    assert.equal(adminLoginDestination(path, false), "/profile");
  assert.equal(adminLoginDestination("/teams/team-123", false), "/teams/team-123");
  assert.equal(adminLoginDestination("/dashboard", false), "/dashboard");
});

test("default and retired entry links do not force dashboard access after sign-in", () => {
  for (const path of [undefined, "/", "/workspace", "/hci/content", "//example.org"])
    assert.equal(adminLoginReturn(path), undefined);
  assert.equal(adminLoginReturn("/profile"), "/profile");
  assert.equal(adminLoginReturn("/dashboard"), "/dashboard");
  assert.equal(
    adminLoginReturn("/timesheets?date=2026-12-11#summary"),
    "/timesheets?date=2026-12-11#summary",
  );
});

test("the old projects have no permission, no page and no way back after sign-in", () => {
  for (const key of Object.values(permissions)) assert.doesNotMatch(key, /^(projects|tasks)\./);
  for (const path of ["/projects", "/projects/p1", "/projects?taskId=t1"]) {
    assert.equal(requiredPermissionForPath(path), undefined, path);
    assert.equal(adminLoginDestination(path), "/dashboard", path);
    assert.equal(adminLoginReturn(path), undefined, path);
  }
  assert.equal(requiredPermissionForPath("/teams/t1"), "teams.view");
  assert.equal(requiredPermissionForPath("/notifications"), "notifications.view");
});

test("every entry of the menu has a page", () => {
  const read = (path: string) => new URL(path, import.meta.url);
  const menu = readFileSync(read("../components/layout/AppSidebar.tsx"), "utf8");
  // "people_.queue" is the page /people/queue without the frame of /people.
  const pages = readdirSync(read("../routes/")).map((file) => file.replaceAll("_.", "."));
  const links = [...menu.matchAll(/\bto: "\/([^"]+)"/g)].map((match) => match[1]);
  assert.ok(links.length > 20);
  assert.ok(!links.includes("projects"));
  for (const link of links) {
    const page = `_app.${link.replaceAll("/", ".")}`;
    assert.ok(
      pages.some((file) => file.startsWith(`${page}.`)),
      link,
    );
  }
});
