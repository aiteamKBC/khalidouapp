// Spec 023, M2: ordering bids, the points line, which reasons an award needs, and house notifications. Invented data only.
// node --experimental-strip-types --test src/features/auction-houses/compare.test.ts
import assert from "node:assert/strict";
import test from "node:test";
import {
  HOUR,
  askedFor,
  awardBody,
  checkClosing,
  checkReasons,
  choiceOf,
  extensions,
  later,
  phaseOf,
  safeLink,
  scale,
  shiftOf,
  sortBids,
} from "./model/compare.ts";
import { isHouseNotice, noticeOpens, noticeWords } from "./model/notices.ts";
import type { Comparison, ManagedBid } from "./model/types.ts";

const bid = (id: string, points: number, change: Partial<ManagedBid> = {}): ManagedBid =>
  ({
    id,
    points,
    state: "sent",
    sent_at: "2027-01-01T10:00:00Z",
    still_member: true,
    at_limit: false,
    lowest: false,
    ...change,
  }) as ManagedBid;
const rules = (change: Partial<Comparison["rules"]> = {}): Comparison["rules"] => ({
  reason_for_non_lowest: true,
  limit_action: "warn",
  max_open_tasks: 3,
  ...change,
});
const ids = (bids: ManagedBid[]) => bids.map((one) => one.id);

test("lowest first, then who was first, with withdrawn bids apart", () => {
  const { standing, withdrawn } = sortBids([
    bid("late", 30, { sent_at: "2027-01-01T12:00:00Z" }),
    bid("gone", 10, { state: "withdrawn" }),
    bid("early", 30),
    bid("low", 20),
  ]);
  assert.deepEqual(ids(standing), ["low", "early", "late"]);
  assert.deepEqual(ids(withdrawn), ["gone"]);
});

test("equal bids share one mark and close ones are raised", () => {
  const line = scale([bid("a", 20), bid("b", 20), bid("c", 22), bid("d", 60)], 20, 60);
  assert.deepEqual(
    line.marks.map(({ points, bids, at, lane }) => [points, bids.length, at, lane]),
    [
      [20, 2, 0, 0],
      [22, 1, 5, 1],
      [60, 1, 100, 0],
    ],
  );
  assert.equal(line.lanes, 2);
});

test("the line works without limits, with one bid and with none", () => {
  const open = scale([bid("a", 10), bid("b", 50)], null, null);
  assert.deepEqual([open.low, open.high], [10, 50]);
  assert.equal(scale([bid("a", 10)], null, null).marks[0]!.at, 50);
  assert.deepEqual(scale([], null, null).marks, []);
});

test("the closing time decides, even before the server has written it", () => {
  const auction = { state: "open" as const, closes_at: "2027-01-01T10:00:00Z" };
  const end = Date.parse(auction.closes_at);
  assert.equal(phaseOf(auction, end - 1), "open");
  assert.equal(phaseOf(auction, end), "closed");
  assert.equal(phaseOf({ ...auction, state: "awarded" }, end), "awarded");
});

test("each reason is asked for only when its own rule needs it", () => {
  const asks = (one: ManagedBid, change = {}) => {
    const { refused, needsChoice, needsLimit } = choiceOf(one, rules(change));
    return [refused, needsChoice, needsLimit];
  };
  assert.deepEqual(asks(bid("a", 1, { lowest: true })), [null, false, false]);
  assert.deepEqual(asks(bid("a", 2)), [null, true, false]);
  assert.deepEqual(asks(bid("a", 2), { reason_for_non_lowest: false }), [null, false, false]);
  assert.deepEqual(asks(bid("a", 2, { at_limit: true })), [null, true, true]);
  assert.deepEqual(asks(bid("a", 2, { at_limit: true }), { limit_action: "block" }), [
    "limit",
    false,
    false,
  ]);
  assert.deepEqual(asks(bid("a", 2, { still_member: false })), ["left", false, false]);
  assert.deepEqual(asks(bid("a", 2, { state: "withdrawn" })), ["withdrawn", false, false]);
});

test("reasons are checked, trimmed and sent only when asked for", () => {
  const both = { choice: true, limit: true };
  assert.deepEqual(Object.keys(checkReasons(both, { choice: " ", limit: "" })), [
    "choice",
    "limit",
  ]);
  assert.deepEqual(checkReasons({ choice: false, limit: false }, { choice: "", limit: "" }), {});
  assert.deepEqual(Object.keys(checkReasons(both, { choice: "x".repeat(1001), limit: "ok" })), [
    "choice",
  ]);
  assert.deepEqual(
    awardBody("b1", { choice: true, limit: false }, { choice: " Faster ", limit: "left over" }),
    { bid_id: "b1", choice_reason: "Faster" },
  );
});

test("the server may ask for a reason this page did not", () => {
  assert.deepEqual(askedFor("CHOICE_REASON_REQUIRED"), { choice: true, limit: false });
  assert.deepEqual(askedFor("LIMIT_REASON_REQUIRED", { also_needs: ["choice_reason"] }), {
    choice: true,
    limit: true,
  });
  assert.deepEqual(askedFor("BID_NOT_AVAILABLE"), { choice: false, limit: false });
});

test("a proposed date is measured in days against the task's own", () => {
  assert.equal(shiftOf("2027-03-02", "2027-02-28"), 2);
  assert.equal(shiftOf("2027-01-08", "2027-01-10"), -2);
  assert.equal(shiftOf(null, "2027-01-10"), null);
});

test("only web addresses become links", () => {
  assert.deepEqual(safeLink("https://www.example.com/a?b=1"), {
    href: "https://www.example.com/a?b=1",
    host: "example.com",
  });
  for (const text of [
    null,
    "",
    "javascript:alert(1)",
    " JavaScript:alert(1)",
    "data:text/html,x",
    "file:///c:/x",
    "example.com",
  ])
    assert.equal(safeLink(text), null, String(text));
});

test("time is added to what is left, or from now on a closed auction", () => {
  const closes = "2027-01-01T10:00:00Z",
    end = Date.parse(closes);
  assert.equal(later(closes, end - HOUR, 6), end + 6 * HOUR);
  assert.equal(later(closes, end + HOUR, 6), end + 7 * HOUR);
  assert.deepEqual(extensions(closes, end - 710 * HOUR), [1, 6]);
  assert.equal(checkClosing(end + HOUR, closes, end - HOUR), null);
  assert.ok(checkClosing(end, closes, end - HOUR));
  assert.ok(checkClosing(Number.NaN, closes, end));
  assert.ok(checkClosing(end + 721 * HOUR, closes, end));
});

test("house notices follow the language and other kinds stay as they were", () => {
  const item = {
    type: "house_awarded",
    title: "Awarded",
    message: "Text",
    titleAr: "ترسية",
    messageAr: "نص",
  };
  assert.deepEqual(noticeWords(item, "ar"), { title: "ترسية", message: "نص", lang: "ar" });
  assert.equal(noticeWords(item, "en").title, "Awarded");
  assert.equal(noticeWords({ ...item, titleAr: undefined }, "ar").title, "Awarded");
  assert.equal(isHouseNotice("task_assigned"), false);
  assert.equal(noticeWords({ ...item, type: "task_assigned" }, "ar").title, "Awarded");
  assert.equal(noticeOpens("house_auction_closed"), "bids");
  assert.equal(noticeOpens("house_bid_sent"), "task");
  assert.equal(noticeOpens("house_review_waiting"), "review");
  for (const kind of [
    "house_share_offered",
    "house_share_answered",
    "house_share_changed",
    "house_ticket",
    "house_work_accepted",
  ])
    assert.equal(noticeOpens(kind), "task");
});
