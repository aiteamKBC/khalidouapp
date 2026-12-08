import assert from "node:assert/strict";
import test from "node:test";
import { adminLoginDestination } from "./admin-navigation.ts";

test("admin entry defaults to workspace selection", () => {
  for (const value of [undefined, null, "", "/", 123]) {
    assert.equal(adminLoginDestination(value), "/workspace");
  }
});

test("explicit HR and HCI return links preserve their path, query and anchor", () => {
  for (const path of [
    "/hci",
    "/teams/team-123",
    "/profile",
    "/timesheets?date=2026-12-08#summary",
  ]) {
    assert.equal(adminLoginDestination(path), path);
  }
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
    assert.equal(adminLoginDestination(value), "/workspace", value);
  }
});
