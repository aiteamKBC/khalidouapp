import assert from "node:assert/strict";
import test from "node:test";
import { examDeviceNotice, readExamDevice } from "../src/examDevice.ts";

test("several computers and none chosen: ask HR to confirm the exam device", () => {
  assert.equal(examDeviceNotice({ state: "unchosen", this_device: false }), "unchosen");
});

test("an exam device exists and it is another computer: the quieter note", () => {
  assert.equal(examDeviceNotice({ state: "chosen", this_device: false }), "elsewhere");
  assert.equal(examDeviceNotice({ state: "only", this_device: false }), "elsewhere");
});

test("this computer is the exam device: no notice, Start works as before", () => {
  assert.equal(examDeviceNotice({ state: "chosen", this_device: true }), null);
  assert.equal(examDeviceNotice({ state: "only", this_device: true }), null);
});

test("no exam device, an older server or a malformed field: behave exactly as before", () => {
  assert.equal(examDeviceNotice({ state: "none", this_device: false }), null);
  assert.equal(examDeviceNotice(undefined), null);
  assert.equal(examDeviceNotice(null), null);
  assert.equal(examDeviceNotice({ state: "unchosen" }), null);
  assert.equal(examDeviceNotice({ state: "chosen", this_device: "false" }), null);
  assert.equal(examDeviceNotice({ state: "something_new", this_device: false }), null);
  assert.equal(examDeviceNotice("unchosen"), null);
});

test("readExamDevice keeps only a well-formed field", () => {
  assert.deepEqual(readExamDevice({ state: "only", this_device: true, extra: 1 }), { state: "only", this_device: true });
  assert.equal(readExamDevice({ state: 3, this_device: true }), undefined);
  assert.equal(readExamDevice(undefined), undefined);
});
