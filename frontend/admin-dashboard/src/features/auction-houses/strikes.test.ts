// Spec 023, M6: work taken back, strikes, bans and bids set aside. Invented data only.
// node --experimental-strip-types --test src/features/auction-houses/strikes.test.ts
import assert from "node:assert/strict";
import test from "node:test";
import { showsStrikes } from "./model/access.ts";
import { activitySentence } from "./model/activity.ts";
import { cheapestSet, linesFor, partsAward, unitsAward, whatChanged } from "./model/award.ts";
import { choiceOf, sortBids } from "./model/compare.ts";
import { explain } from "./model/messages.ts";
import { noticeOpens } from "./model/notices.ts";
import {
  checkGive,
  countOf,
  effectOf,
  failBody,
  firstHouse,
  giveBody,
  reasonProblem,
  strikeAfter,
} from "./model/strikes.ts";
import { changesTerms, checkTermsReason, termsClosed } from "./model/task-form.ts";
import {
  HouseError,
  type AdminStatus,
  type Comparison,
  type HouseBadge,
  type ManagedBid,
  type ManagedLot,
  type Person,
  type PersonStrikes,
  type StrikeBoard,
} from "./model/types.ts";

const who = (id: string): Person => ({
  id,
  kind: "employee",
  name: id,
  avatar_url: null,
  team_id: null,
  arms: null,
});
const badge = (id: string): HouseBadge => ({
  id,
  name: { en: id, ar: id },
  everyone: false,
  teams: [],
});
const own = (id: string, houses: (string | null)[]): PersonStrikes => ({
  person: who(id),
  count: houses.length,
  banned_since: null,
  can: { strike: true, lift: false, cancel: false },
  strikes: houses.map((house, i) => ({
    id: `s${i}`,
    house: house ? badge(house) : null,
    task: null,
    reason: null,
    reason_hidden: !house,
    by: null,
    at: "2027-01-01T10:00:00Z",
  })),
});

/* ---------- giving a strike ---------- */

test("a strike bans exactly when it reaches the company's limit, whatever that limit is", () => {
  for (const limit of [1, 2, 3, 20])
    for (let count = 0; count < limit; count += 1)
      assert.deepEqual(
        strikeAfter(count, limit),
        { next: count + 1, bans: count === limit - 1 },
        `${count} of ${limit}`,
      );
});

test("the sentence says the number and warns before a ban", () => {
  assert.match(effectOf("Lina", 0, 3).en, /^This is strike 1 of 3\. Lina can still bid\. At 3 /);
  assert.match(effectOf("Lina", 1, 3).en, /^This is strike 2 of 3\. .*One more bans them/);
  assert.match(effectOf("Lina", 2, 3).en, /^This is strike 3 of 3\. Lina will be banned/);
  assert.match(effectOf("Lina", 0, 1).en, /^This is strike 1 of 1\. Lina will be banned/);
  assert.match(effectOf("Lina", 18, 20).en, /^This is strike 19 of 20\. .*One more/);
  // The limit was lowered after these were given: nobody was banned by that, and the next one bans.
  assert.match(
    effectOf("Lina", 4, 2).en,
    /^This is strike 5, and the limit is 2\. Lina will be banned/,
  );
  assert.match(effectOf("Lina", 2, 3).ar, /سيُحظر/);
});

test("the count comes from the server's last answer, then from the freshest list", () => {
  const board = {
    rules: { ban_at: 3, reason_required: true },
    give_in: [],
    banned: [],
    marked: [own("a", ["h1"])],
  } satisfies StrikeBoard;
  const people = [{ person: who("a"), count: 2, banned: false }];
  assert.equal(countOf("a", { known: { id: "a", count: 0 }, people, board }), 0);
  assert.equal(countOf("a", { known: { id: "b", count: 9 }, people, board }), 2);
  assert.equal(countOf("a", { board }), 1);
  assert.equal(countOf("x", { people, board, returned: 1 }), 1);
  assert.equal(countOf("x", { board, returned: null }), 0);
});

test("a new strike starts from the house of the last one, or from the only house", () => {
  const two = [badge("h1"), badge("h2")];
  assert.equal(firstHouse(two, own("a", ["other", "h2", "h1"])), "h2");
  assert.equal(firstHouse(two, own("a", [null])), null);
  assert.equal(firstHouse([badge("h1")]), "h1");
  assert.equal(firstHouse([]), null);
});

test("the form names everything that is missing, and the reason only when it is asked for", () => {
  const empty = { house: null, person: null, away: false, reason: " " };
  assert.deepEqual(Object.keys(checkGive(empty, true)), ["house", "person", "reason"]);
  assert.deepEqual(Object.keys(checkGive(empty, false)), ["house", "person"]);
  assert.deepEqual(
    Object.keys(checkGive({ house: "h1", person: "a", away: true, reason: "x" }, true)),
    ["house"],
  );
  assert.equal(reasonProblem("x".repeat(2000), true), null);
  assert.ok(reasonProblem("x".repeat(2001), false));
});

test("what is sent carries the number on screen, and no empty reason", () => {
  assert.deepEqual(giveBody({ person: "a", house: "h1", reason: "  Late twice ", seen: 2 }), {
    employee_id: "a",
    house_id: "h1",
    reason: "Late twice",
    seen: 2,
  });
  assert.deepEqual(giveBody({ person: "a", house: "h1", task: "t1", reason: " ", seen: 0 }), {
    employee_id: "a",
    house_id: "h1",
    task_id: "t1",
    reason: null,
    seen: 0,
  });
  assert.deepEqual(
    [failBody(" "), failBody(" No time ")],
    [{ reason: null }, { reason: "No time" }],
  );
});

/* ---------- bids set aside by a ban ---------- */

const bid = (id: string, change: Partial<ManagedBid>): ManagedBid =>
  ({
    id,
    person: who(id),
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
    banned: false,
    set_aside: false,
    ...change,
  }) as ManagedBid;
const aside = { banned: true, set_aside: true };
const PARTS = ["p1", "p2"].map((id) => ({ id, title: id, deadline: null, decided: null }));
const data = (bids: ManagedBid[], lot: Partial<ManagedLot> = {}): Comparison =>
  ({
    bids,
    lot: {
      kind: "split",
      units: null,
      unit: null,
      left: 2,
      parts: PARTS,
      pieces: [],
      rules: { award_fewer: "asked", relist_lot: null, points_step: 1, assign: true },
      ...lot,
    },
    auction: { state: "closed" },
    rules: { reason_for_non_lowest: true, limit_action: "warn", max_open_tasks: null },
  }) as unknown as Comparison;
const parts = (id: string, prices: number[], change: Partial<ManagedBid> = {}) =>
  bid(id, {
    points: prices.reduce((a, b) => a + b, 0),
    parts: prices.map((points, i) => ({
      part_id: `p${i + 1}`,
      points,
      proposed_deadline: null,
      won: false,
    })) as ManagedBid["parts"],
    ...change,
  });

test("a bid set aside cannot be chosen, asks for nothing and comes after the others", () => {
  const cheap = bid("cheap", { points: 10, ...aside }),
    next = bid("next", { points: 30, lowest: true });
  assert.deepEqual(choiceOf(cheap, data([]).rules), {
    refused: "banned",
    needsChoice: false,
    needsLimit: false,
  });
  assert.deepEqual(
    sortBids([cheap, next]).standing.map((one) => one.id),
    ["next", "cheap"],
  );
  // The company lets bids sent before a ban count: banned, but not set aside.
  assert.equal(choiceOf(bid("a", { banned: true, lowest: true }), data([]).rules).refused, null);
});

test("units: a cheaper bid that is set aside is not passed over", () => {
  const units = (id: string, each: number, change = {}) =>
    bid(id, { units: 100, unit_points: each, take_fewer: true, ...change });
  const award = unitsAward(
    data([units("cheap", 0.1, aside), units("dear", 0.2)], {
      kind: "bulk",
      units: 200,
      left: 200,
      parts: [],
    }),
    ["cheap", "dear"],
  );
  assert.deepEqual(
    [award.cuts.map((one) => one.bid.id), award.skipped, award.needs.choice],
    [["dear"], [], false],
  );
});

test("parts: cheapest set, lowest bid and the whole task all leave out what is set aside", () => {
  const all = data([
    parts("cheap", [5, 5], aside),
    parts("dear", [10, 12]),
    bid("whole-aside", { points: 8, ...aside }),
    bid("whole", { points: 30 }),
  ]);
  assert.equal(cheapestSet(all).total, 22);
  assert.deepEqual(
    linesFor(all.bids, "p1").map((one) => one.bid.id),
    ["dear", "cheap"],
  );
  assert.equal(partsAward(all, { p1: "dear", p2: "dear" }, null).needs.choice, false);
  const whole = partsAward(all, {}, "whole");
  assert.deepEqual([whole.dearer, whole.instead], ["parts", 22]);
  // The ban is lifted: the same choice now passes over a lower bid.
  const lifted = {
    ...all,
    bids: all.bids.map((one) => ({ ...one, banned: false, set_aside: false })),
  };
  assert.equal(partsAward(lifted, { p1: "dear", p2: "dear" }, null).needs.choice, true);
});

test("after a refusal a new ban, and one that was lifted, are said", () => {
  const free = data([bid("Lina", {})]),
    banned = data([bid("Lina", aside)]);
  assert.match(whatChanged(free, banned)[0]!.en, /Lina is now banned/);
  assert.match(whatChanged(banned, free)[0]!.en, /ban on Lina was lifted/);
});

/* ---------- where things lead, and words ---------- */

test("the strikes page is in the menu only while strikes are used and the account runs a house", () => {
  const status: AdminStatus = {
    enabled: true,
    account_id: "me",
    is_admin: false,
    house_count: 1,
    review_count: 0,
    request_count: 0,
    reviews: false,
    strikes: true,
  };
  assert.equal(showsStrikes(status), true);
  assert.equal(showsStrikes({ ...status, strikes: false }), false);
  assert.equal(showsStrikes({ ...status, house_count: 0 }), false);
  assert.equal(showsStrikes(undefined), false);
});

test("strikes and bans open the strikes page, work that came back opens its task", () => {
  assert.deepEqual(
    ["house_strike", "house_ban", "house_ban_lifted", "house_work_returned"].map(noticeOpens),
    ["strikes", "strikes", "strikes", "task"],
  );
});

test("work taken back names the person and the reason", () => {
  const say = (details: Record<string, unknown>) =>
    activitySentence({
      id: "1",
      action: "work_failed",
      actor: null,
      created_at: "2027-01-01T10:00:00Z",
      details,
    });
  assert.equal(
    say({ employee: "Lina", reason: "No files arrived" }).en,
    "Took the work back from Lina: No files arrived",
  );
  assert.equal(say({}).en, "Took the work back");
});

test("every refusal about strikes is said in both languages", () => {
  for (const code of [
    "BANNED",
    "BIDDER_BANNED",
    "STRIKES_OFF",
    "STRIKES_CHANGED",
    "ALREADY_BANNED",
    "OWN_STRIKE",
    "NOT_BANNED",
    "STRIKE_NOT_FOUND",
    "STRIKE_ENDED",
    "NO_HOLDER",
    "TASK_FINISHED",
  ]) {
    const said = explain(new HouseError(code, "from the server", {}));
    assert.ok(said.en !== "from the server" && /[\u0600-\u06ff]/.test(said.ar), code);
  }
});

test("the deadline or the metrics of held work change with a reason, and nothing else asks", () => {
  assert.equal(changesTerms({ deadline: null }, true), true);
  assert.equal(changesTerms({ title: "New", metrics: [] }, true), true);
  assert.equal(changesTerms({ title: "New", start_date: "2031-01-02" }, true), false);
  assert.equal(changesTerms({ deadline: null }, false), false);
  assert.ok(checkTermsReason("  ") && checkTermsReason("x".repeat(1001)));
  assert.equal(checkTermsReason(" The client moved the date "), undefined);
  for (const code of ["ACCOUNT_NOT_LINKED", "MANAGER_NOT_LINKED", "MANAGERS_NOT_LINKED"]) {
    const said = explain(new HouseError(code, "from the server", {}));
    assert.ok(said.en !== "from the server" && /[\u0600-\u06ff]/.test(said.ar), code);
  }
});

test("someone with a part in the work edits the task but not its terms", () => {
  assert.equal(termsClosed({ edit: true, edit_terms: false }), true);
  assert.equal(termsClosed({ edit: true, edit_terms: true }), false);
  // A finished or hidden task has no edit form at all, so there is nothing to explain.
  assert.equal(termsClosed({ edit: false, edit_terms: false }), false);
  assert.equal(termsClosed(undefined), false);
});
