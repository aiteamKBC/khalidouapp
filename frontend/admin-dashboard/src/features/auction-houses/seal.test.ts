import { test } from "node:test";
import assert from "node:assert/strict";
import { MOST_CRACKS, cracksFor, strikesOf } from "./model/seal.ts";

const sum = (all: number[]) => all.reduce((total, one) => total + one, 0);

test("at the usual limit each strike is one crack", () => {
  assert.deepEqual(cracksFor(0, 3), []);
  assert.deepEqual(cracksFor(1, 3), [1]);
  assert.deepEqual(cracksFor(2, 3), [1, 1]);
});

test("the seal gets worse with every strike and never runs out of cracks, for every limit", () => {
  for (let of = 1; of <= 20; of++) {
    let before = 0;
    for (let count = 1; count < of; count++) {
      const cracks = cracksFor(count, of);
      assert.ok(cracks.length <= MOST_CRACKS, `${count} of ${of}`);
      assert.ok(
        cracks.every((one) => one > 0 && one <= 1),
        `${count} of ${of}`,
      );
      assert.ok(sum(cracks) > before, `${count} of ${of} shows more than one strike less`);
      before = sum(cracks);
    }
  }
  assert.equal(cracksFor(1, 20).length, 1);
  assert.equal(cracksFor(19, 20).length, MOST_CRACKS);
});

test("a limit that was lowered later leaves more strikes than cracks", () => {
  assert.deepEqual(cracksFor(5, 3), [1, 1]);
  assert.deepEqual(cracksFor(4, 1), [1]);
});

test("the count in words follows the limit", () => {
  assert.deepEqual(strikesOf(2, 3), { en: "2 of 3 strikes", ar: "2 من 3 إنذارات" });
  assert.deepEqual(strikesOf(7, 20), { en: "7 of 20 strikes", ar: "7 من 20 إنذارًا" });
  assert.equal(strikesOf(0, 1).en, "0 of 1 strike");
  assert.equal(strikesOf(1, 2).ar, "1 من إنذارين");
  assert.deepEqual(strikesOf(5, 3), { en: "5 strikes", ar: "5 إنذارات" });
});
