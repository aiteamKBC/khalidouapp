// Spec 023, M3: exact points. The server's sums are checked with the same cases in backend/tests/test_auction_points.py.
// node --experimental-strip-types --test src/features/auction-houses/points.test.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { keptPercent, keptPoints, shareOf, withBonus } from "./model/points.ts";

type Case = {
  agreed: number;
  bonus: number;
  helpers: number[];
  total: number;
  kept: number;
  parts: number[];
};
const file = new URL("../../../../../backend/tests/data/auction_points.json", import.meta.url);
const cases = JSON.parse(readFileSync(file, "utf8")) as Case[];
const cents = (points: number) => Math.round(points * 100);

test("the shared cases", () => {
  assert.ok(cases.length > 0);
  for (const { agreed, bonus, helpers, total, kept, parts } of cases) {
    const label = `${agreed} + ${bonus}% for ${helpers.join(", ")}`;
    assert.equal(withBonus(agreed, bonus), total, label);
    assert.deepEqual(
      helpers.map((percent) => shareOf(total, percent)),
      parts,
      label,
    );
    assert.equal(keptPoints(total, helpers), kept, label);
  }
});

test("30% of 55 is 16.5, and 38.5 stays", () => {
  assert.equal(shareOf(55, 30), 16.5);
  assert.equal(keptPoints(55, [30]), 38.5);
  assert.equal(keptPercent([30]), 70);
  assert.equal(keptPercent([]), 100);
});

test("without a bonus the total is what was agreed", () => {
  for (const agreed of [0.5, 1, 12.5, 55, 1_000_000]) assert.equal(withBonus(agreed), agreed);
});

test("the parts always add up to the total", () => {
  for (const agreed of [0.01, 0.5, 1, 7.25, 12.5, 19.99, 55, 999.99, 1_000_000]) {
    for (const bonus of [0, 1, 7, 20, 100]) {
      const total = withBonus(agreed, bonus);
      for (const helpers of [[], [1], [33, 33], [15, 28], [45, 45], [1, 2, 3, 5, 7, 11, 13]]) {
        const parts = helpers.map((percent) => shareOf(total, percent));
        const kept = keptPoints(total, helpers);
        assert.equal(
          cents(kept) + parts.reduce((sum, part) => sum + cents(part), 0),
          cents(total),
          `${agreed} + ${bonus}%`,
        );
        assert.ok(kept * 100 >= total * keptPercent(helpers) - 1e-6);
      }
    }
  }
});
