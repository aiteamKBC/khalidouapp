import { test } from "node:test";
import assert from "node:assert/strict";
import { explain, toHouseError } from "./model/errors.ts";
import { explain as dashboard } from "./model/messages.ts";
import { HouseError } from "./model/types.ts";

test("a host error keeps its code, message and details", () => {
  const host = Object.assign(new Error("At the limit"), {
    code: "OPEN_TASK_LIMIT",
    status: 409,
    details: { limit: 3 },
  });
  const mapped = toHouseError(host);
  assert.ok(mapped instanceof HouseError);
  assert.equal(mapped.code, "OPEN_TASK_LIMIT");
  assert.equal(mapped.message, "At the limit");
  assert.deepEqual(mapped.details, { limit: 3 });
  assert.equal(toHouseError(mapped), mapped);
});

test("anything else becomes a plain failure, not a crash", () => {
  for (const odd of [
    null,
    undefined,
    "no",
    new TypeError("x is undefined"),
    { code: 20, message: "aborted" },
  ]) {
    assert.equal(toHouseError(odd).code, "UNKNOWN");
    assert.doesNotMatch(explain(odd).en, /undefined|aborted/);
  }
});

test("a refused request says why in both languages", () => {
  for (const code of ["REQUEST_LIMIT", "BANNED_FROM_ASKING", "OWN_TASK_LIMIT"]) {
    const said = explain(new HouseError(code, "raw words"));
    assert.doesNotMatch(said.en, /raw words/, code);
    assert.match(said.ar, /[\u0600-\u06ff]/, code);
  }
});

test("known codes read naturally in both languages", () => {
  const said = explain(new HouseError("TASK_BLOCKED", "raw"));
  assert.match(said.en, /blocked/);
  assert.match(said.ar, /متوقفة/);
});

const M3 = [
  "SHARE_PERCENT",
  "SHARE_SAME",
  "SHARES_TOO_LARGE",
  "TOO_MANY_HELPERS",
  "NOT_IN_HOUSE",
  "SHARE_NOT_FOUND",
  "OFFER_CHANGED",
  "SHARES_NOT_SETTLED",
  "OWN_WORK",
  "POINTS_POSTED",
  "TICKETS_OPEN",
  "REVIEW_NOT_FOUND",
  "DELIVERY_CHANGED",
  "NOT_LAST_STEP",
  "BONUS_TOO_LARGE",
  "BONUS_REASON_REQUIRED",
  "CREATIVITY_REQUIRED",
  "LAST_STEP",
  "TICKETS_OFF",
  "NOT_YOUR_TICKET",
  "TICKET_CLOSED",
  "OWN_BID",
  "BIDS_READ",
  "TOO_MANY_FILES",
  "ALREADY_HANDED_IN",
  "WORK_RETURNED",
  "NOT_IN_REVIEW",
  "TICKET_NOT_FOUND",
  "NOT_SAVED",
  "INVALID_PAGE",
  "HELPERS_OFF",
  "SHARES_LOCKED",
  "NO_HOLDER",
  "WORK_HANDED_IN",
  "BIDS_SEALED",
];
test("every delivery and share refusal is said in both languages, for employees and in the dashboard", () => {
  for (const code of M3)
    for (const said of [
      explain(new HouseError(code, "raw")),
      dashboard(new HouseError(code, "raw")),
    ]) {
      assert.notEqual(said.en, "raw", code);
      assert.match(said.ar, /[\u0600-\u06ff]/, code);
      assert.doesNotMatch(said.en + said.ar, /NaN|undefined/, code);
    }
});

test("limits in a refusal are the server's own", () => {
  assert.match(explain(new HouseError("SHARES_TOO_LARGE", "raw", { most: 85 })).en, /85%/);
  assert.match(explain(new HouseError("BONUS_TOO_LARGE", "raw", { most: 20 })).ar, /20%/);
  assert.doesNotMatch(explain(new HouseError("BONUS_TOO_LARGE", "raw", { most: 0 })).en, /0%/);
  assert.match(explain(new HouseError("TOO_MANY_HELPERS", "raw", { limit: 1 })).en, /1 helper on/);
  assert.match(
    explain(new HouseError("FIELD_REQUIRED", "raw", { field: "acceptance.documentation" })).en,
    /documentation/,
  );
});

test("unknown codes keep the server's sentence in English, and proxies are not quoted", () => {
  const said = explain(new HouseError("SOMETHING_NEW", "This house is closed."));
  assert.equal(said.en, "This house is closed.");
  assert.match(said.ar, /[\u0600-\u06ff]/);
  assert.doesNotMatch(explain(new HouseError("API_ERROR", "API 502: Bad Gateway")).en, /502/);
});
