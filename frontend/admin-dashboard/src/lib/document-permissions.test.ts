import test from "node:test";
import assert from "node:assert/strict";
import { documentPermissions } from "./document-permissions.ts";

const house = "/auction-houses/00000000-0000-4000-8000-000000000001";
const denied = "camera=(), microphone=(), geolocation=(), payment=()";

test("only the new task document can ask for same-origin microphone access", () => {
  for (const path of [house + "/new", house + "/new/"]) {
    assert.equal(
      documentPermissions(path, true, 200),
      denied.replace("microphone=()", "microphone=(self)"),
    );
    assert.equal(documentPermissions(path, false, 200), denied);
    for (const status of [302, 401, 403, 404, 500]) {
      assert.equal(documentPermissions(path, true, status), denied);
    }
  }
});

test("denial stays in place outside task creation", () => {
  for (const path of [
    "",
    "/",
    "/login",
    "/employee",
    "/dashboard",
    "/auction-houses",
    house,
    "/auction-houses/not-an-id/new",
    house + "/new/secret",
    "/other" + house + "/new",
  ]) {
    assert.equal(documentPermissions(path, true, 200), denied);
  }
});
