// Spec 023, M4: sums for bulk and split tasks. The server's sums are checked with the same cases in
// backend/tests/test_auction_lot_sums.py.
// node --experimental-strip-types --test src/features/auction-houses/lots.test.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  addPoints,
  cheapestParts,
  cutLots,
  lowestByPart,
  measure,
  partsNeedReason,
  passedOver,
  wholeNeedsReason,
  worth,
  type FewerRule,
  type Offer,
} from "./model/lots.ts";

type Points = Record<string, number>;
type Cases = {
  worth: { units: number; price: number; total: number }[];
  measure: {
    name: string;
    units: number;
    rule: FewerRule;
    order: string[];
    offers: Record<string, Offer>;
    given: Points;
  }[];
  passed_over: { prices: Points; chosen: string[]; over: string[] }[];
  parts: {
    name: string;
    parts: string[];
    lines: { part_id: string; points: number }[];
    lowest: Points;
    cheapest: number | null;
  }[];
  whole_needs_reason: {
    points: number;
    wholes: number[];
    cheapest: number | null;
    needs: boolean;
  }[];
  parts_need_reason: {
    name: string;
    chosen: Points;
    parts: string[];
    lowest: Points;
    wholes: number[];
    needs: boolean;
  }[];
  cut: { units: number; size: number; lots: number[] }[];
};
const file = new URL("../../../../../backend/tests/data/auction_lots.json", import.meta.url);
const cases = JSON.parse(readFileSync(file, "utf8")) as Cases;

test("every part of the shared file has cases", () => {
  const sections = [
    "worth",
    "measure",
    "passed_over",
    "parts",
    "whole_needs_reason",
    "parts_need_reason",
    "cut",
  ] as const;
  assert.deepEqual(Object.keys(cases).sort(), [...sections].sort());
  for (const section of sections) assert.ok(cases[section].length > 0, section);
});

test("a quantity is worth its units times their price", () => {
  for (const { units, price, total } of cases.worth)
    assert.equal(worth(units, price), total, `${units} at ${price}`);
});

test("who gets how many", () => {
  for (const { name, units, offers, order, rule, given } of cases.measure) {
    assert.deepEqual(measure(units, offers, order, rule), given, name);
  }
});

test("a bid the screen no longer has is left out", () => {
  const offers = { a: { units: 10, price: 1, take_fewer: false } };
  assert.deepEqual(measure(10, offers, ["gone", "a"], "asked"), { a: 10 });
});

test("cheaper bids passed over", () => {
  for (const { prices, chosen, over } of cases.passed_over) {
    assert.deepEqual(
      passedOver(prices, chosen).sort(),
      over,
      `${chosen.join(", ")} of ${Object.keys(prices).join(", ")}`,
    );
  }
});

test("the lowest bid on each part, and all of them together", () => {
  for (const { name, parts, lines, lowest, cheapest } of cases.parts) {
    const found = lowestByPart(lines);
    assert.deepEqual(found, lowest, name);
    assert.equal(cheapestParts(parts, found), cheapest, name);
  }
});

test("when the whole task needs a reason", () => {
  for (const { points, wholes, cheapest, needs } of cases.whole_needs_reason) {
    assert.equal(
      wholeNeedsReason(points, wholes, cheapest),
      needs,
      `${points} of ${wholes.join(", ")}, parts ${cheapest}`,
    );
  }
});

test("when separate parts need a reason", () => {
  for (const { name, chosen, parts, lowest, wholes, needs } of cases.parts_need_reason) {
    assert.equal(partsNeedReason(chosen, parts, lowest, wholes), needs, name);
  }
});

test("the rest is cut into equal lots, and the last takes what is over", () => {
  for (const { units, size, lots } of cases.cut)
    assert.deepEqual(cutLots(units, size), lots, `${units} by ${size}`);
  // A field still empty on the form.
  assert.deepEqual(cutLots(400, 0), []);
  assert.deepEqual(cutLots(0, 10), []);
});

test("sums stay exact to the cent", () => {
  assert.equal(addPoints([0.1, 0.2]), 0.3);
  assert.equal(addPoints([]), 0);
  assert.equal(addPoints(Array.from({ length: 100 }, () => 0.07)), 7);
});
