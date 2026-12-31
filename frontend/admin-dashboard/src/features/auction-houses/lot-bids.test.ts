/** Bids on a quantity, on parts and on the whole of a split task, as the bid form reads and sends them. */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  asksDate,
  asksReason,
  bidFrom,
  bidProblems,
  bidTotal,
  chosenParts,
  fitDraft,
  middlePoints,
  newDraft,
  pricedBy,
  rangeOf,
  refusal,
  unitsRange,
  type Draft,
  type Terms,
} from "./model/auctions.ts";
import { HouseError, type AuctionDetail, type OpenPart } from "./model/types.ts";

const TODAY = "2027-01-10";
const FORM: AuctionDetail["form"] = {
  points_step: 1,
  ask_fewer: false,
  whole_bids: true,
  deadline: "shown",
  text: "shown",
  link: "shown",
  files: "shown",
  max_files: 2,
  max_file_mb: 1,
};
const part = (id: string, change: Partial<OpenPart> = {}): OpenPart => ({
  id,
  n: 1,
  title: id,
  description: null,
  deadline: "2027-01-20",
  min_points: 10,
  max_points: 30,
  ...change,
});
const bulk = (change: Partial<Terms> = {}, form = {}): Terms => ({
  kind: "bulk",
  units: 1000,
  least_units: 50,
  most_units: 400,
  min_points: 0.1,
  max_points: 0.3,
  deadline: "2027-01-20",
  negotiable: true,
  parts: [],
  form: { ...FORM, points_step: 0.01, whole_bids: false, ask_fewer: true, ...form },
  ...change,
});
const split = (change: Partial<Terms> = {}, form = {}): Terms => ({
  kind: "split",
  units: null,
  least_units: null,
  most_units: null,
  min_points: 20,
  max_points: 60,
  deadline: "2027-01-25",
  negotiable: true,
  parts: [part("header"), part("footer", { n: 2 })],
  form: { ...FORM, ...form },
  ...change,
});
type File = { name: string; size: number };
const draft = (terms: Terms, change: Partial<Draft<File>> = {}): Draft<File> => ({
  ...newDraft(terms),
  ...change,
});
const price = (points: number | null, deadline = "2027-01-20") => ({ points, deadline });

test("a quantity: the total is exact and only a quantity is sent", () => {
  const mine = draft(bulk(), { units: 300, unit_points: 0.15 });
  assert.equal(bidTotal(mine, bulk()), 45);
  assert.deepEqual(bidFrom(mine, bulk()), {
    points: null,
    units: 300,
    unit_points: 0.15,
    take_fewer: true,
    parts: null,
    proposed_deadline: null,
    deadline_reason: null,
    proposal: null,
    link: null,
  });
  // The question is only answered when the house asks it.
  assert.equal(bidFrom(mine, bulk({}, { ask_fewer: false })).take_fewer, null);
  assert.equal(bidFrom({ ...mine, take_fewer: false }, bulk()).take_fewer, false);
});

test("a quantity: least, most and the price of one", () => {
  const said = (change: Partial<Draft<File>>, terms = bulk()) =>
    bidProblems(draft(terms, { units: 100, unit_points: 0.2, ...change }), terms, TODAY);
  assert.deepEqual(said({}), {});
  for (const units of [49, 401, 100.5, null])
    assert.match(said({ units }).units?.en ?? "", /from 50 to 400/, String(units));
  for (const unit_points of [0.09, 0.31, null])
    assert.match(
      said({ unit_points }).unit_points?.en ?? "",
      /from 0.10 to 0.30/,
      String(unit_points),
    );
  assert.match(said({ unit_points: 0.155 }).unit_points?.en ?? "", /two decimals/);
  assert.match(
    said({ units: 1000, unit_points: 1001 }, bulk({ most_units: null, max_points: null }))
      .unit_points?.en ?? "",
    /1,000,000/,
  );
  assert.deepEqual(unitsRange({ units: 80, least_units: 50, most_units: 400 }), {
    low: 50,
    high: 80,
  });
  assert.deepEqual(unitsRange({ units: 80, least_units: null, most_units: null }), {
    low: 1,
    high: 80,
  });
});

test("where the numbers start", () => {
  const start = newDraft(bulk());
  assert.deepEqual([start.units, start.unit_points], [225, 0.2]);
  assert.equal(newDraft(bulk({ min_points: null })).unit_points, null);
  assert.equal(middlePoints({ min_points: 10, max_points: null }, 1), 10);
  assert.deepEqual(rangeOf({ min_points: null, max_points: 0.3 }, 0.01), {
    step: 0.01,
    low: 0.01,
    high: 0.3,
  });
  assert.deepEqual(newDraft(split()).parts, {});
});

test("parts: each chosen one has its own price, and only those are sent", () => {
  const mine = draft(split(), { parts: { footer: price(12.5), header: price(20) } });
  assert.equal(pricedBy(mine, split()), "parts");
  assert.equal(bidTotal(mine, split()), 32.5);
  assert.deepEqual(
    chosenParts(mine, split()).map((one) => one.id),
    ["header", "footer"],
  );
  const sent = bidFrom(mine, split());
  assert.deepEqual(sent.parts, [
    { part_id: "header", points: 20, proposed_deadline: null },
    { part_id: "footer", points: 12.5, proposed_deadline: null },
  ]);
  assert.deepEqual(
    [sent.points, sent.units, sent.unit_points, sent.take_fewer, sent.proposed_deadline],
    [null, null, null, null, null],
  );
});

test("parts: what is missing is said beside its part", () => {
  const said = (parts: Draft["parts"], terms = split()) =>
    bidProblems(draft(terms, { parts }), terms, TODAY);
  assert.ok(said({}).parts);
  assert.match(
    said({ header: price(9), footer: price(12) })["part:header"]?.en ?? "",
    /from 10 to 30/,
  );
  assert.equal(said({ header: price(9), footer: price(12) })["part:footer"], undefined);
  assert.ok(said({ header: price(null) })["part:header"]);
  assert.ok(said({ header: price(12.5) })["part:header"], "whole numbers only here");
});

test("parts: a moved date is asked about once and sent with its part", () => {
  const moved = draft(split(), { parts: { header: price(20, "2027-01-22"), footer: price(12) } });
  assert.equal(asksReason(moved, split()), true);
  assert.ok(bidProblems(moved, split(), TODAY).reason);
  const sent = bidFrom({ ...moved, reason: "Exams" }, split());
  assert.deepEqual(
    sent.parts?.map((one) => one.proposed_deadline),
    ["2027-01-22", null],
  );
  assert.deepEqual([sent.proposed_deadline, sent.deadline_reason], [null, "Exams"]);
  assert.ok(
    bidProblems(
      draft(split(), { reason: "x", parts: { header: price(20, "2027-01-09") } }),
      split(),
      TODAY,
    )["date:header"],
  );
  assert.equal(asksReason(moved, split({ negotiable: false })), false);
  // A part without a date may still get one, and then there is nothing to match it with.
  const open = split({ parts: [part("header", { deadline: null })] });
  assert.equal(asksDate(open, null), true);
  assert.equal(asksReason(draft(open, { parts: { header: price(20, "2027-01-22") } }), open), true);
  assert.equal(asksReason(draft(open, { parts: { header: price(20, "") } }), open), false);
});

test("the whole of a split task is one price, when the house takes it", () => {
  const mine = draft(split(), { whole: true, points: "50", parts: { header: price(20) } });
  assert.equal(pricedBy(mine, split()), "points");
  assert.deepEqual([bidFrom(mine, split()).points, bidFrom(mine, split()).parts], [50, null]);
  assert.equal(pricedBy(mine, split({}, { whole_bids: false })), "parts");
  assert.match(
    bidProblems({ ...mine, points: "61" }, split(), TODAY).points?.en ?? "",
    /from 20 to 60/,
  );
});

test("a kept draft fits the auction as it is now, or is not used", () => {
  const kept = draft(split(), { whole: true, parts: { header: price(20), gone: price(5) } });
  const fitted = fitDraft(kept, split({}, { whole_bids: false }));
  assert.deepEqual([fitted?.whole, Object.keys(fitted?.parts ?? {})], [false, ["header"]]);
  assert.equal(fitDraft(kept, bulk()), null);
  // Written before there were kinds.
  assert.equal(
    fitDraft(
      {
        points: "40",
        deadline: "",
        reason: "",
        proposal: "",
        link: "",
        files: [],
      } as unknown as Draft,
      split(),
    ),
    null,
  );
});

test("a refusal goes to the box of its own kind or part", () => {
  const at = (code: string, details: Record<string, unknown>, terms: Terms) =>
    refusal(new HouseError(code, "raw", details), terms).field;
  assert.equal(at("UNITS_TOO_MANY", { field: "units", limit: 400 }, bulk()), "units");
  assert.equal(at("BID_TOO_LOW", { field: "unit_points", limit: 0.1 }, bulk()), "unit_points");
  assert.equal(at("POINTS_TOO_LARGE", { field: "unit_points" }, bulk()), "unit_points");
  assert.equal(
    at("BID_TOO_HIGH", { field: "parts", part_id: "footer", limit: 30 }, split()),
    "part:footer",
  );
  assert.equal(at("DEADLINE_PAST", { field: "parts", part_id: "footer" }, split()), "date:footer");
  assert.equal(at("UNKNOWN_PART", { field: "parts", part_id: "header" }, split()), "parts");
  assert.equal(at("BID_KIND", {}, split()), null);
});

test("no refusal of a quantity or a part speaks of what is left or of others", () => {
  for (const code of [
    "UNITS_TOO_FEW",
    "UNITS_TOO_MANY",
    "UNKNOWN_PART",
    "BID_KIND",
    "POINTS_TOO_LARGE",
  ]) {
    const { text } = refusal(new HouseError(code, "raw", { limit: 50 }), bulk());
    assert.doesNotMatch(text.en, /\braw\b|\bleft\b|remaining|someone|winner|other bid/i, code);
    assert.match(text.ar, /[\u0600-\u06ff]/, code);
  }
});
