import assert from "node:assert/strict";
import test from "node:test";
import { createRefreshAttempt, readRefreshAttempt, refreshTokenHash } from "./auth-refresh-attempt.ts";

test("refresh retry metadata retains one key only for the matching token fingerprint", async () => {
  const fingerprint = await refreshTokenHash("synthetic-refresh-A");
  const attempt = createRefreshAttempt(fingerprint);
  assert.deepEqual(readRefreshAttempt(JSON.stringify(attempt), fingerprint), attempt);
  assert.equal(readRefreshAttempt(JSON.stringify(attempt), await refreshTokenHash("synthetic-refresh-B")), null);
  assert.equal(JSON.stringify(attempt).includes("synthetic-refresh-A"), false);
});

test("refresh retry keys use independent random UUIDs", async () => {
  const fingerprint = await refreshTokenHash("synthetic-refresh-A");
  assert.notEqual(createRefreshAttempt(fingerprint).requestId, createRefreshAttempt(fingerprint).requestId);
});

test("invalid or cleared retry metadata cannot be adopted", () => {
  for (const raw of [null, "{", "null", JSON.stringify({ tokenHash: "a", requestId: "not-a-uuid" })]) {
    assert.equal(readRefreshAttempt(raw, "a"), null);
  }
});
