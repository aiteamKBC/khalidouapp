import assert from "node:assert/strict";
import test from "node:test";
import { ownerSharePercent } from "./model/allocations.ts";

test("valid fractional splits remain exact two-decimal percentages", () => {
  assert.equal(ownerSharePercent([{ percent: 90.01 }]), 9.99);
  assert.equal(ownerSharePercent([{ percent: 99.99 }]), 0.01);
  assert.equal(ownerSharePercent([{ percent: "33.33" }, { percent: "33.33" }]), 33.34);
  assert.equal(ownerSharePercent([{ percent: 10.1 }, { percent: 20.2 }]), 69.7);
});
