// Spec 023: what the rules screen shows, counts as a change, refuses and sends. Invented data only.
import assert from "node:assert/strict";
import test from "node:test";
import {
  current,
  describe,
  edit,
  findProblem,
  isOwn,
  matching,
  toRequest,
  visible,
} from "./model/settings.ts";
import type { Catalogue, Setting, SettingsAt } from "./model/types.ts";

const en = (one: string) => one;
const setting = (key: string, change: Partial<Setting> = {}): Setting =>
  ({
    key,
    group: "award",
    label: { en: key, ar: "" },
    help: null,
    kind: "number",
    options: [],
    unit: null,
    none: null,
    minimum: 0,
    maximum: 10,
    levels: ["company", "house"],
    needs: null,
    ...change,
  }) as Setting;
const LIMIT = setting("limit", { none: { en: "No limit", ar: "" } });
const ACTION = setting("action", {
  kind: "choice",
  needs: "limit",
  options: [{ value: "warn", label: { en: "Warn", ar: "" } }],
});
const at = (own: SettingsAt["own"] = {}): SettingsAt => ({
  level: "house",
  owner_id: "h",
  house: null,
  task: null,
  own,
  differs: {},
  unlinked: [],
  inherited: {
    limit: { value: null, source: "default" },
    action: { value: "warn", source: "company" },
  },
});
const catalogue = { settings: [LIMIT, ACTION], groups: [] } as unknown as Catalogue;

test("the value shown is the typed one, then the saved one, then the inherited one", () => {
  assert.equal(current(LIMIT, at(), {}), null);
  assert.equal(current(LIMIT, at({ limit: 3 }), {}), 3);
  assert.equal(current(LIMIT, at({ limit: 3 }), { limit: 5 }), 5);
  assert.equal(current(LIMIT, at({ limit: 3 }), { limit: undefined }), null);
});

test("returning to the saved state is not a change", () => {
  assert.deepEqual(edit(LIMIT, 5, at({ limit: 3 }), {}), { limit: 5 });
  assert.deepEqual(edit(LIMIT, 3, at({ limit: 3 }), { limit: 5 }), {});
  assert.deepEqual(edit(LIMIT, null, at(), { limit: 5 }), {});
});

test("removing a value and setting one are sent apart", () => {
  const draft = edit(LIMIT, undefined, at({ limit: 3 }), { action: "warn" });
  assert.deepEqual(toRequest(draft), { set: { action: "warn" }, clear: ["limit"] });
  assert.equal(isOwn(LIMIT, at({ limit: 3 }), draft), false);
});

test("a rule that depends on another hides while that one is empty", () => {
  assert.equal(visible(ACTION, catalogue, at(), {}), false);
  assert.equal(visible(ACTION, catalogue, at(), { limit: 2 }), true);
});

test("a number outside its bounds is refused, and an allowed empty one is not", () => {
  assert.equal(findProblem([LIMIT], at(), { limit: 11 }, en)?.key, "limit");
  assert.equal(findProblem([LIMIT], at(), { limit: 2.5 }, en)?.key, "limit");
  assert.equal(findProblem([LIMIT], at(), { limit: 10 }, en), null);
  assert.equal(findProblem([LIMIT], at(), {}, en), null);
});

test("values read as words", () => {
  assert.equal(describe(LIMIT, null, "en", en, en), "No limit");
  assert.equal(describe(ACTION, "warn", "ar", en, en), "Warn");
});

test("search needs every word, in either language", () => {
  const item = setting("x", { label: { en: "Open task limit", ar: "حد المهام" } });
  assert.deepEqual(matching([item], "limit open"), [item]);
  assert.deepEqual(matching([item], "المهام"), [item]);
  assert.deepEqual(matching([item], "limit bids"), []);
  assert.deepEqual(matching([item], "  "), []);
});
