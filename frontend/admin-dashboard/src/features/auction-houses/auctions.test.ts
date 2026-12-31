import { test } from "node:test";
import assert from "node:assert/strict";
import {
  addDays,
  addFiles,
  asksDeadline,
  asksReason,
  bidFrom,
  bidProblems,
  daysBetween,
  draftIsOver,
  isGone,
  isShut,
  newDraft,
  openToBid,
  pointsRange,
  readPoints,
  refusal,
  skewOf,
  soonestFirst,
  standing,
  stepPoints,
  tidyLink,
  withLot,
  type Draft,
  type Terms,
} from "./model/auctions.ts";
import { HouseError, type AuctionDetail, type AuctionLot, type HouseBadge } from "./model/types.ts";

const NOW = Date.parse("2027-01-10T12:00:00Z"),
  TODAY = "2027-01-10";
const house: HouseBadge = { id: "h1", name: { en: "Design", ar: "" }, everyone: false, teams: [] };
const lot = (change: Partial<AuctionLot> = {}): AuctionLot => ({
  task_id: "t1",
  house,
  title: "Poster",
  priority: null,
  labels: [],
  state: "open",
  opens_at: "2027-01-10T00:00:00Z",
  closes_at: "2027-01-10T18:00:00Z",
  closing_soon_hours: 6,
  min_points: 20,
  max_points: 60,
  deadline: "2027-01-20",
  negotiable: true,
  bidder_count: 2,
  my_bid: null,
  can_bid: true,
  kind: "single",
  units: null,
  unit: null,
  least_units: null,
  most_units: null,
  part_count: null,
  routine: null,
  ...change,
});
const FORM: AuctionDetail["form"] = {
  points_step: 1,
  ask_fewer: false,
  whole_bids: false,
  deadline: "shown",
  text: "shown",
  link: "shown",
  files: "shown",
  max_files: 2,
  max_file_mb: 1,
};
const terms = (change: Partial<Terms> = {}, form: Partial<AuctionDetail["form"]> = {}): Terms => ({
  min_points: 20,
  max_points: 60,
  deadline: "2027-01-20",
  negotiable: true,
  kind: "single",
  units: null,
  least_units: null,
  most_units: null,
  parts: [],
  form: { ...FORM, ...form },
  ...change,
});
type File = { name: string; size: number };
const draft = (change: Partial<Draft<File>> = {}): Draft<File> => ({
  kind: "single",
  units: null,
  unit_points: null,
  take_fewer: true,
  whole: false,
  parts: {},
  points: "40",
  deadline: "2027-01-20",
  reason: "",
  proposal: "",
  link: "",
  files: [],
  ...change,
});
const MB = 1024 * 1024;

test("a wrong computer clock is corrected by the server's time", () => {
  assert.equal(skewOf("2027-01-10T12:00:00Z", NOW - 3_600_000), 3_600_000);
  assert.equal(skewOf("nonsense", NOW), 0);
});

test("the closing time decides, not the state", () => {
  assert.equal(isShut(lot(), NOW), false);
  assert.equal(isShut(lot({ closes_at: "2027-01-10T12:00:00Z" }), NOW), true);
  assert.equal(isShut(lot({ state: "closed" }), NOW), true);
});

test("where the reader stands, in every state", () => {
  const bid = (state: "sent" | "withdrawn" | "won" | "lost") => ({
    state,
    points: 40,
    won_points: null,
    sent_at: "2027-01-10T01:00:00Z",
  });
  const past = { closes_at: "2027-01-10T11:00:00Z" };
  assert.equal(standing(lot(), NOW), "bid");
  assert.equal(standing(lot({ my_bid: bid("sent"), can_bid: false }), NOW), "sealed");
  assert.equal(standing(lot({ my_bid: bid("sent"), can_bid: false, ...past }), NOW), "waiting");
  assert.equal(
    standing(lot({ my_bid: bid("sent"), can_bid: false, state: "closed" }), NOW),
    "waiting",
  );
  assert.equal(standing(lot({ my_bid: bid("won"), state: "awarded" }), NOW), "won");
  assert.equal(standing(lot({ my_bid: bid("lost"), state: "awarded" }), NOW), "lost");
  assert.equal(standing(lot({ my_bid: bid("sent"), state: "cancelled" }), NOW), "cancelled");
  assert.equal(standing(lot({ my_bid: bid("withdrawn"), state: "cancelled" }), NOW), "withdrawn");
  assert.equal(standing(lot({ can_bid: false }), NOW), "withdrew_before");
  assert.equal(
    standing({ ...lot({ can_bid: false }), withdrew_before: true }, NOW),
    "withdrew_before",
  );
  assert.equal(standing({ ...lot({ can_bid: false }), withdrew_before: false }, NOW), "banned");
  assert.equal(
    standing({ ...lot({ can_bid: false, ...past }), withdrew_before: false }, NOW),
    "closed",
  );
  assert.equal(standing(lot(past), NOW), "closed");
});

test("a ban is told apart from an earlier withdrawal, and never guessed", () => {
  const refused = lot({ can_bid: false });
  assert.equal(standing(refused, NOW, true), "banned");
  assert.equal(standing(refused, NOW, false), "withdrew_before");
  assert.equal(standing(refused, NOW, null), "closed");
  assert.equal(standing({ ...refused, withdrew_before: true }, NOW, true), "withdrew_before");
  // A bid sent before the ban stays as it was.
  assert.equal(
    standing(
      lot({
        can_bid: false,
        my_bid: { state: "sent", points: 30, won_points: null, sent_at: "2027-01-10T01:00:00Z" },
      }),
      NOW,
      true,
    ),
    "sealed",
  );
  // The server's own word wins over an older answer about the ban.
  assert.equal(standing(lot(), NOW, true), "bid");
  assert.equal(openToBid({ houses: [house], open: [refused], past: [], server_time: "" }, NOW), 0);
});

test("a half-written bid is kept while a ban lasts, for all three kinds", () => {
  for (const kind of ["single", "bulk", "split"] as const) {
    const held = { ...lot({ kind, can_bid: false }), withdrew_before: false };
    assert.equal(draftIsOver(held), false, kind);
    assert.equal(draftIsOver({ ...held, can_bid: true }), false, kind);
    assert.equal(draftIsOver({ ...held, withdrew_before: true }), true, kind);
    assert.equal(draftIsOver({ ...held, state: "closed" }), true, kind);
    assert.equal(
      draftIsOver({
        ...held,
        my_bid: { state: "sent", points: 30, won_points: null, sent_at: "" },
      }),
      true,
      kind,
    );
  }
});

test("a bid refused by a ban says so in both languages, and that nothing written is lost", () => {
  const { field, text } = refusal(new HouseError("BANNED", "server"), terms());
  assert.equal(field, null);
  assert.match(text.en, /kept/);
  assert.match(text.ar, /محفوظ/);
});

test("the count is what can still be bid on, and the list is soonest first", () => {
  const open = [
    lot({ task_id: "late", closes_at: "2027-01-12T00:00:00Z" }),
    lot({ task_id: "soon" }),
    lot({
      task_id: "mine",
      can_bid: false,
      my_bid: { state: "sent", points: 30, won_points: null, sent_at: "2027-01-10T01:00:00Z" },
    }),
    lot({ task_id: "shut", closes_at: "2027-01-10T11:59:00Z" }),
  ];
  assert.equal(openToBid({ houses: [house], open, past: [], server_time: "" }, NOW), 2);
  assert.deepEqual(
    soonestFirst(open).map((one) => one.task_id),
    ["shut", "soon", "mine", "late"],
  );
});

test("a fresh answer changes its own lot only", () => {
  const my_bid = {
    state: "sent" as const,
    points: 30,
    won_points: null,
    sent_at: "2027-01-10T01:00:00Z",
  };
  const fresh = {
    ...lot({ my_bid, can_bid: false, bidder_count: 3 }),
    description: "long",
  } as unknown as AuctionDetail;
  const after = withLot(
    { houses: [house], open: [lot(), lot({ task_id: "t2" })], past: [], server_time: "" },
    fresh,
  );
  assert.deepEqual(
    after.open.map((one) => [one.task_id, one.bidder_count, one.can_bid]),
    [
      ["t1", 3, false],
      ["t2", 2, true],
    ],
  );
  assert.equal("description" in after.open[0]!, false);
});

test("points: what can be typed", () => {
  assert.equal(readPoints(" 45 "), 45);
  assert.equal(readPoints("١٢٫٥"), 12.5);
  assert.equal(readPoints("12,5"), 12.5);
  for (const text of ["", "-4", "1e3", "12.", "abc", "1.2.3"])
    assert.equal(readPoints(text), null, text);
});

test("points: limits and step", () => {
  const said = (points: string, change = {}, form = {}) =>
    bidProblems(draft({ points }), terms(change, form), TODAY).points?.en;
  for (const points of ["20", "60", "41"]) assert.equal(said(points), undefined, points);
  for (const points of ["19", "61", "", "0"])
    assert.match(said(points) ?? "", /from 20 to 60/, points);
  assert.match(said("40.5") ?? "", /whole number/);
  assert.equal(said("40.5", {}, { points_step: 0.5 }), undefined);
  assert.match(said("40.25", {}, { points_step: 0.5 }) ?? "", /half points/);
  assert.match(said("5", { max_points: null }) ?? "", /20 points or more/);
  assert.match(said("61", { min_points: null }) ?? "", /up to 60/);
  assert.match(said("0", { min_points: null, max_points: null }) ?? "", /points you ask for/);
});

test("points: the buttons stay on the step and inside the range", () => {
  assert.equal(stepPoints("40", 1, terms()), "41");
  assert.equal(stepPoints("60", 1, terms()), "60");
  assert.equal(stepPoints("20", -1, terms()), "20");
  assert.equal(stepPoints("40.3", 1, terms()), "41");
  assert.equal(stepPoints("40.3", -1, terms()), "40");
  assert.equal(stepPoints("", 1, terms()), "20");
  assert.equal(stepPoints("40", 1, terms({}, { points_step: 0.5 })), "40.5");
  assert.deepEqual(pointsRange(terms({ min_points: 10.5, max_points: 20.5 })), {
    step: 1,
    low: 11,
    high: 20,
  });
  assert.equal(newDraft(terms()).points, "40");
  assert.equal(newDraft(terms({ min_points: null })).points, "");
});

test("another date needs a reason and cannot be in the past", () => {
  const said = (change: Partial<Draft<File>>, form = {}) =>
    bidProblems(draft(change), terms({}, form), TODAY);
  assert.deepEqual(said({}), {});
  assert.ok(said({ deadline: "2027-01-22" }).reason);
  assert.deepEqual(said({ deadline: "2027-01-22", reason: "Exams" }), {});
  assert.ok(said({ deadline: "2027-01-09", reason: "Early" }).deadline);
  assert.deepEqual(said({ deadline: "" }), {});
  assert.ok(said({ deadline: "" }, { deadline: "required" }).deadline);
  // The task's own date may already have passed; leaving it alone proposes nothing.
  assert.deepEqual(
    bidProblems(draft({ deadline: "2027-01-01" }), terms({ deadline: "2027-01-01" }), TODAY),
    {},
  );
});

test("a fixed or hidden deadline is never asked for or sent", () => {
  for (const fixed of [
    terms({ negotiable: false }),
    terms({}, { deadline: "off" }),
    terms({ deadline: null }),
  ]) {
    assert.equal(asksDeadline(fixed), false);
    const moved = draft({ deadline: "2027-02-01", reason: "x" });
    assert.equal(asksReason(moved, fixed), false);
    assert.deepEqual(
      [bidFrom(moved, fixed).proposed_deadline, bidFrom(moved, fixed).deadline_reason],
      [null, null],
    );
  }
});

test("what is sent: only what the form asks for", () => {
  assert.deepEqual(bidFrom(draft({ proposal: "  ", link: " behance.net/me " }), terms()), {
    points: 40,
    units: null,
    unit_points: null,
    take_fewer: null,
    parts: null,
    proposed_deadline: null,
    deadline_reason: null,
    proposal: null,
    link: "https://behance.net/me",
  });
  assert.equal(
    bidFrom(draft(), terms({}, { deadline: "required" })).proposed_deadline,
    "2027-01-20",
  );
  assert.deepEqual(
    bidFrom(draft({ deadline: "2027-01-22", reason: " Exams " }), terms()).deadline_reason,
    "Exams",
  );
  const hidden = bidFrom(
    draft({ proposal: "a", link: "b.com" }),
    terms({}, { text: "off", link: "off" }),
  );
  assert.deepEqual([hidden.proposal, hidden.link], [null, null]);
});

test("required fields and links", () => {
  const all = { text: "required", link: "required", files: "required" } as const;
  assert.deepEqual(Object.keys(bidProblems(draft(), terms({}, all), TODAY)), [
    "proposal",
    "link",
    "files",
  ]);
  assert.ok(bidProblems(draft({ link: "ftp://x" }), terms(), TODAY).link);
  assert.ok(bidProblems(draft({ link: "my work" }), terms(), TODAY).link);
  assert.equal(tidyLink("http://a.b/c"), "http://a.b/c");
  assert.equal(tidyLink("word"), "word");
});

test("files stay inside the house's limits, and what was left out is named", () => {
  const some = addFiles<File>(
    [],
    [
      { name: "a", size: 1 },
      { name: "big", size: MB + 1 },
      { name: "none", size: 0 },
    ],
    FORM,
  );
  assert.deepEqual(
    some.files.map((file) => file.name),
    ["a"],
  );
  assert.match(some.left?.en ?? "", /big/);
  assert.match(some.left?.en ?? "", /none/);
  const many = addFiles<File>(
    [{ name: "a", size: 1 }],
    [
      { name: "b", size: 1 },
      { name: "c", size: 1 },
    ],
    FORM,
  );
  assert.deepEqual(
    many.files.map((file) => file.name),
    ["a", "b"],
  );
  assert.match(many.left?.en ?? "", /2 files/);
  assert.equal(addFiles<File>([], [{ name: "a", size: MB }], FORM).left, null);
});

test("a refusal goes back to the field that can fix it", () => {
  const at = (code: string, details = {}) => refusal(new HouseError(code, "raw", details), terms());
  assert.equal(at("BID_TOO_LOW", { limit: 20 }).field, "points");
  assert.match(at("BID_TOO_LOW", { limit: 20 }).text.en, /20/);
  assert.equal(at("DEADLINE_REASON_REQUIRED").field, "reason");
  assert.equal(at("FIELD_REQUIRED", { field: "text" }).field, "proposal");
  assert.equal(at("FIELD_REQUIRED", { field: "constructor" }).field, null);
  assert.equal(at("ATTACHMENT_TOO_LARGE").field, "files");
  assert.match(at("ATTACHMENT_TOO_LARGE").text.en, /1 MB/);
  assert.equal(at("AUCTION_CLOSED").field, null);
  for (const code of ["NETWORK", "NETWORK_ERROR", "NETWORK_TIMEOUT"])
    assert.match(at(code).text.en, /still here/, code);
});

test("no refusal on this side speaks of another bidder", () => {
  for (const code of [
    "BID_TOO_LOW",
    "BID_TOO_HIGH",
    "AUCTION_CLOSED",
    "ALREADY_BID",
    "BID_WITHDRAWN",
    "AUCTION_NOT_FOUND",
  ]) {
    const { text } = refusal(new HouseError(code, "raw"), terms());
    assert.doesNotMatch(text.en, /\braw\b|someone|winner|other bid/i, code);
    assert.match(text.ar, /[\u0600-\u06ff]/, code);
  }
  assert.equal(isGone(new HouseError("AUCTION_NOT_FOUND", "")), true);
  assert.equal(isGone(new HouseError("NETWORK", "")), false);
});

test("days are counted on the calendar", () => {
  assert.equal(addDays("2027-02-28", 1), "2027-03-01");
  assert.equal(addDays("2027-01-01", -1), "2026-12-31");
  assert.equal(daysBetween("2027-03-20", "2027-04-02"), 13);
});
