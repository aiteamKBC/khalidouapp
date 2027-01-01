import { emptyDraft } from "./model/task-form.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { draftKey, recover } from "./model/recovery.ts";
import { matchQuestion, cairoMinute } from "./model/workday.ts";
test("recover only the intended user and house, discard damaged and expired drafts", () => {
  assert.notEqual(draftKey("A", "X"), draftKey("B", "X"));
  assert.notEqual(draftKey("A", "X"), draftKey("A", "Y"));
  assert.equal(draftKey("nobody", "X"), "");
  const content = {
    draft: { ...emptyDraft(), title: "Scope" },
    routine: { on: false, name: { en: "", ar: "" } },
    wanted: "publish",
    auctionMode: "either",
    proof: "",
    cadence: "",
    until: "",
    weight: "",
    clock: "",
    creationToken: "123",
  };
  assert.equal(
    recover(JSON.stringify({ at: 120, content: { ...content, routine: null } }), 900),
    undefined,
  );
  const text = JSON.stringify({ at: 120, content });
  assert.deepEqual(recover(text, 900), content);
  assert.equal(recover(text, 86400120), undefined);
  assert.equal(recover("{", 900), undefined);
});
test("common questions require no paid call and do not create tasks", () => {
  assert.equal(matchQuestion("مين متأخر عندي؟"), "late");
  assert.equal(matchQuestion("مين عنده مساحة لشغل جديد؟"), "capacity");
  assert.equal(matchQuestion("ايه اللي محتاج تدخلي النهارده؟"), "today");
  assert.equal(matchQuestion("لخص أداء الأسبوع"), "week");
  assert.equal(matchQuestion("publish something"), undefined);
  assert.equal(cairoMinute(new Date("2027-01-01T22:00:00Z")), "2027-01-02T00:00");
});
