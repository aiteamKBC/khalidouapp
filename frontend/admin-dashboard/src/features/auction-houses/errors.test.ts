import { test } from "node:test";
import assert from "node:assert/strict";
import { explain, toHouseError } from "./model/errors.ts";
import { HouseError } from "./model/types.ts";

test("a host error keeps its code, message and details", () => {
  const host = Object.assign(new Error("At the limit"), { code: "OPEN_TASK_LIMIT", status: 409, details: { limit: 3 } });
  const mapped = toHouseError(host);
  assert.ok(mapped instanceof HouseError);
  assert.equal(mapped.code, "OPEN_TASK_LIMIT");
  assert.equal(mapped.message, "At the limit");
  assert.deepEqual(mapped.details, { limit: 3 });
  assert.equal(toHouseError(mapped), mapped);
});

test("anything else becomes a plain failure, not a crash", () => {
  for (const odd of [null, undefined, "no", new TypeError("x is undefined"), { code: 20, message: "aborted" }]) {
    assert.equal(toHouseError(odd).code, "UNKNOWN");
    assert.doesNotMatch(explain(odd).en, /undefined|aborted/);
  }
});

test("known codes read naturally in both languages", () => {
  const said = explain(new HouseError("TASK_BLOCKED", "raw"));
  assert.match(said.en, /blocked/);
  assert.match(said.ar, /متوقفة/);
});

test("unknown codes keep the server's sentence in English, and proxies are not quoted", () => {
  const said = explain(new HouseError("SOMETHING_NEW", "This house is closed."));
  assert.equal(said.en, "This house is closed.");
  assert.match(said.ar, /[\u0600-\u06ff]/);
  assert.doesNotMatch(explain(new HouseError("API_ERROR", "API 502: Bad Gateway")).en, /502/);
});
