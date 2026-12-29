// Spec 023, M4: awarding a quantity or parts, and what is left. Invented data only.
// node --experimental-strip-types --test src/features/auction-houses/award.test.ts
import assert from "node:assert/strict";
import test from "node:test";
import {
  blocksOneMore,
  cheapestSet,
  linesFor,
  overRoom,
  partsAward,
  partsBody,
  shareOut,
  unitsAward,
  unitsBody,
  whatChanged,
  wholeBids,
  wouldGet,
} from "./model/award.ts";
import type { Comparison, ManagedBid, ManagedLot, Person } from "./model/types.ts";

const person = (id: string): Person => ({
  id,
  kind: "employee",
  name: id,
  avatar_url: null,
  team_id: null,
  arms: null,
});
const bid = (id: string, change: Partial<ManagedBid>): ManagedBid =>
  ({
    id,
    person: person(id),
    state: "sent",
    points: 0,
    units: null,
    unit_points: null,
    take_fewer: null,
    won_units: null,
    won_points: null,
    parts: null,
    sent_at: "2027-01-01T10:00:00Z",
    still_member: true,
    at_limit: false,
    room: null,
    open_tasks: 0,
    lowest: false,
    ...change,
  }) as ManagedBid;
const lot = (change: Partial<ManagedLot>): ManagedLot => ({
  kind: "bulk",
  units: 1000,
  unit: { en: "photos", ar: "" },
  least_units: 1,
  most_units: null,
  left: 1000,
  dropped_units: 0,
  parts: [],
  pieces: [],
  whole_bids: false,
  min_points: 0.1,
  max_points: 0.3,
  rules: { award_fewer: "asked", relist_lot: null, points_step: 1, assign: true },
  ...change,
});
const data = (
  bids: ManagedBid[],
  change: Partial<ManagedLot> = {},
  rules: Partial<Comparison["rules"]> = {},
): Comparison =>
  ({
    bids,
    lot: lot(change),
    auction: { state: "closed" },
    rules: { reason_for_non_lowest: true, limit_action: "warn", max_open_tasks: null, ...rules },
  }) as unknown as Comparison;
const reasons = { choice: " Colour ", limit: " Quick job " };

/* ---------- a quantity ---------- */

const units = (id: string, count: number, each: number, change: Partial<ManagedBid> = {}) =>
  bid(id, { units: count, unit_points: each, take_fewer: true, ...change });

test("the spec's example: 100, 300 and 200 accepted leave 400", () => {
  const all = data([units("a", 100, 0.12), units("b", 300, 0.15), units("c", 200, 0.18)]);
  const award = unitsAward(all, ["a", "b", "c"]);
  assert.deepEqual(
    [award.left, award.points, award.needs],
    [400, 93, { choice: false, limit: false }],
  );
  assert.deepEqual(unitsBody(award.cuts, award.needs, reasons), {
    picks: [
      { bid_id: "a", units: 100 },
      { bid_id: "b", units: 300 },
      { bid_id: "c", units: 200 },
    ],
    choice_reason: null,
    over_limit_reason: null,
  });
});

test("passing over a cheaper bid asks for a reason, but not one that cannot win", () => {
  const cheap = (change: Partial<ManagedBid>) =>
    unitsAward(data([units("cheap", 100, 0.1, change), units("dear", 100, 0.2)]), ["dear"]);
  assert.deepEqual(
    cheap({}).skipped.map((one) => one.id),
    ["cheap"],
  );
  assert.equal(cheap({}).needs.choice, true);
  assert.equal(cheap({ still_member: false }).needs.choice, false);
  assert.equal(cheap({ state: "withdrawn" }).needs.choice, false);
  const ruleOff = data(
    [units("cheap", 100, 0.1), units("dear", 100, 0.2)],
    {},
    { reason_for_non_lowest: false },
  );
  assert.equal(unitsAward(ruleOff, ["dear"]).needs.choice, false);
});

test("the last bid gets the rest only as the house's rule and the bidder allow", () => {
  assert.equal(wouldGet(units("a", 300, 0.1), 500, "never"), 300);
  assert.equal(wouldGet(units("a", 300, 0.1), 200, "asked"), 200);
  assert.equal(wouldGet(units("a", 300, 0.1, { take_fewer: false }), 200, "asked"), 0);
  assert.equal(wouldGet(units("a", 300, 0.1, { take_fewer: false }), 200, "always"), 200);
  assert.equal(wouldGet(units("a", 300, 0.1), 200, "never"), 0);
  const small = data([units("a", 300, 0.1), units("b", 300, 0.2)], { units: 500 });
  assert.deepEqual(
    unitsAward(small, ["a", "b"]).cuts.map((one) => one.units),
    [300, 200],
  );
});

test("every piece in the same award counts towards the limit", () => {
  const nearly = bid("a", { room: 1 });
  assert.deepEqual(overRoom([nearly], ["a"]), []);
  assert.deepEqual(
    overRoom([nearly], ["a", "a"]).map((one) => one.id),
    ["a"],
  );
  assert.equal(blocksOneMore(nearly, ["a"], { ...data([]).rules, limit_action: "block" }), true);
  assert.equal(blocksOneMore(nearly, ["a"], data([]).rules), false);
  assert.equal(
    blocksOneMore(bid("free", { room: null }), ["free", "free"], {
      ...data([]).rules,
      limit_action: "block",
    }),
    false,
  );
});

/* ---------- parts ---------- */

const priced = (id: string, prices: Record<string, number>, change: Partial<ManagedBid> = {}) =>
  bid(id, {
    parts: Object.entries(prices).map(([part_id, points]) => ({
      part_id,
      points,
      proposed_deadline: null,
      won: false,
    })),
    points: Object.values(prices).reduce((sum, one) => sum + one, 0),
    ...change,
  });
const three = ["header", "pages", "footer"].map((id, i) => ({
  id,
  n: i + 1,
  title: id,
  description: null,
  deadline: null,
  min_points: 1,
  max_points: 99,
  decided: null,
}));
const split = (bids: ManagedBid[], rules: Partial<Comparison["rules"]> = {}) =>
  data(
    bids,
    { kind: "split", units: null, unit: null, parts: three, left: 3, whole_bids: true },
    rules,
  );

test("the cheapest total says which parts have no bid", () => {
  const some = split([
    priced("a", { header: 30, pages: 50 }),
    priced("b", { header: 26.5 }),
    bid("w", { points: 120 }),
  ]);
  const cheapest = cheapestSet(some);
  assert.equal(cheapest.total, 76.5);
  assert.deepEqual(
    cheapest.without.map((part) => part.id),
    ["footer"],
  );
  assert.deepEqual(cheapest.picks, { header: "b", pages: "a" });
  assert.deepEqual(
    linesFor(some.bids, "header").map((line) => line.bid.id),
    ["b", "a"],
  );
  assert.deepEqual(
    wholeBids(some.bids).map((one) => one.id),
    ["w"],
  );
});

test("the cheapest set leaves out who cannot win, or cannot take one more", () => {
  const block = { limit_action: "block" as const };
  assert.deepEqual(
    cheapestSet(
      split([priced("gone", { header: 10 }, { still_member: false }), priced("a", { header: 20 })]),
    ).picks,
    { header: "a" },
  );
  const one = split(
    [priced("a", { header: 10, pages: 10 }, { room: 1 }), priced("b", { pages: 15 })],
    block,
  );
  assert.deepEqual(cheapestSet(one).picks, { header: "a", pages: "b" });
});

test("part by part: what is missing, and when a reason is needed", () => {
  const all = split([
    priced("a", { header: 30, pages: 50, footer: 20 }),
    priced("b", { header: 26 }),
    bid("w", { points: 90 }),
  ]);
  const some = partsAward(all, { header: "b" }, null);
  assert.deepEqual(
    [some.points, some.missing.map((part) => part.id), some.needs.choice],
    [26, ["pages", "footer"], false],
  );
  const dearer = partsAward(all, { header: "a" }, null);
  assert.deepEqual(
    [dearer.needs.choice, (dearer.dearer as { id: string }[]).map((part) => part.id)],
    [true, ["header"]],
  );
  // Every part at its lowest is 96, and one person offered the whole for 90.
  const full = partsAward(all, { header: "b", pages: "a", footer: "a" }, null);
  assert.deepEqual(
    [full.points, full.needs.choice, full.dearer, full.instead],
    [96, true, "whole", 90],
  );
  assert.deepEqual(partsBody({ header: "a" }, dearer.needs, reasons), {
    picks: [{ part_id: "header", bid_id: "a" }],
    choice_reason: "Colour",
    over_limit_reason: null,
  });
});

test("the whole: dearer than the parts together, or than another whole", () => {
  const parts = priced("a", { header: 30, pages: 30, footer: 20 });
  const than = (bids: ManagedBid[]) => {
    const { needs, dearer, instead } = partsAward(split(bids), {}, "w");
    return [needs.choice, dearer, instead];
  };
  assert.deepEqual(than([parts, bid("w", { points: 90 })]), [true, "parts", 80]);
  assert.deepEqual(than([parts, bid("w", { points: 80 })]), [false, null, null]);
  assert.deepEqual(than([bid("w", { points: 90 }), bid("x", { points: 85 })]), [true, "whole", 85]);
  // The parts do not cover the task, so they cannot be compared.
  assert.deepEqual(than([priced("a", { header: 1 }), bid("w", { points: 90 })]), [
    false,
    null,
    null,
  ]);
});

/* ---------- afterwards ---------- */

test("the roll afterwards: one length for each person, the lots in auction and what was closed", () => {
  const piece = (
    who: string | null,
    count: number,
    state: "auction" | "held" | "archived" = "held",
  ) => ({
    task_id: `${who}${count}`,
    part_id: null,
    units: count,
    person: who ? person(who) : null,
    points: null,
    state,
  });
  const after = shareOut(
    lot({
      left: 100,
      pieces: [
        piece("a", 300),
        piece("b", 200),
        piece("a", 100),
        piece(null, 150, "auction"),
        piece(null, 50, "archived"),
      ],
    }),
  );
  assert.deepEqual(
    after.cuts.map((one) => [one.who.id, one.units]),
    [
      ["a", 400],
      ["b", 200],
    ],
  );
  assert.deepEqual([after.inAuction, after.closed], [[150], 150]);
});

test("after a refusal the page says what changed", () => {
  const before = data([units("a", 100, 0.1, { room: 2 }), units("b", 100, 0.2)]);
  assert.deepEqual(whatChanged(before, before), []);
  const now = data(
    [
      units("a", 100, 0.1, { room: 0 }),
      units("b", 100, 0.2, { still_member: false }),
      units("c", 5, 0.3),
    ],
    { left: 600 },
  );
  const said = whatChanged(before, now)
    .map((one) => one.en)
    .join(" ");
  for (const part of [
    /600 left now, not 1000/,
    /a is now at the open-task limit/,
    /b no longer takes part/,
    /c has sent a bid/,
  ])
    assert.match(said, part);
});
